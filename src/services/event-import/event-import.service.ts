import { Temporal } from "@js-temporal/polyfill"
import { isDeepStrictEqual } from "node:util"
import type { EventSourceAdapter, SourceEvent } from "../../interfaces/event-source-adapter.interface"
import type { GeocodedPlace } from "../../interfaces/geocoding.interface"

export const santaFeTimezone = "America/Argentina/Cordoba"

function instant(value?: string): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/i.test(value)) return null
  try {
    const date = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
      ? Temporal.Instant.from(value)
      : Temporal.PlainDateTime.from(value).toZonedDateTime(santaFeTimezone, { disambiguation: "reject" }).toInstant()
    return date.toString()
  } catch {
    return null
  }
}

export function normalizeEvent(event: SourceEvent) {
  const issues = [...(event.notes ?? [])]
  const missingFields = (["title", "description", "category", "venue", "address", "organizer", "price", "start", "end"] as const)
    .filter((field) => !event[field]?.trim())
  const separateSessions = event.timing === "separate_sessions"
  if (separateSessions) issues.push("separate_sessions")
  const spansDays = event.start && event.end && event.start.slice(0, 10) !== event.end.slice(0, 10)
  const unknownMultiday = event.timing === "unconfirmed_multiday" || Boolean(spansDays && !event.timing)
  if (unknownMultiday) issues.push("multiday_schedule_requires_review")
  const hasReviewSchedule = separateSessions || unknownMultiday
  const startsAt = hasReviewSchedule ? null : instant(event.start)
  let endsAt = hasReviewSchedule ? null : instant(event.end)
  if (!startsAt && !hasReviewSchedule) issues.push(event.start ? "start_time_missing_or_invalid" : "start_missing")
  if (!hasReviewSchedule && event.end && !endsAt) issues.push("end_time_missing_or_invalid")
  if (startsAt && endsAt && Temporal.Instant.compare(endsAt, startsAt) < 0) {
    endsAt = null
    issues.push("end_before_start")
  }
  if (event.status && event.status !== "scheduled") issues.push(event.status)
  return { startsAt, endsAt, timezone: santaFeTimezone, missingFields, issues }
}

export type Draft = ReturnType<typeof normalizeEvent> & {
  source: string
  event: SourceEvent
  reviewStatus: "pending"
  geocoding: GeocodedPlace | null
  unavailable: boolean
}

export interface ImportStore {
  find(_source: string, _id: string): Promise<Draft | undefined>
  recent(_source: string, _since: Date, _exclude: string[]): Promise<Draft[]>
  checked(_source: string, _id: string): Promise<void>
  isDuplicate(_draft: Draft): Promise<boolean>
  save(_draft: Draft): Promise<void>
}

export type LookupAddress = (_address: string) => Promise<GeocodedPlace | null>

export function identityText(value?: string | null) {
  return (value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

export function sameOccurrence(left: Draft, right: Draft) {
  if (left.event.originalUrl === right.event.originalUrl) return true
  const sameVenue = (["venue", "address"] as const).some((field) => {
    const value = identityText(left.event[field])
    return value && value === identityText(right.event[field])
  })
  if (sameVenue && left.startsAt && left.startsAt === right.startsAt &&
    identityText(left.event.title) === identityText(right.event.title)) return true
  const exhibits = [left, right].map(({ event }) => ({
    title: identityText(event.title?.replace(/\s+\|\s+muestra$/i, "")),
    isExhibit: identityText(event.category) === "muestra" || /\|\s*muestra$/i.test(event.title ?? ""),
    end: event.end?.slice(0, 10),
  }))
  const leftStreet = identityText(left.event.address?.split(",", 1)[0])
  const rightStreet = identityText(right.event.address?.split(",", 1)[0])
  return left.source !== right.source && (sameVenue || Boolean(leftStreet && leftStreet === rightStreet)) &&
    exhibits.every((item) => item.isExhibit) &&
    Boolean(exhibits[0].end && exhibits[0].end === exhibits[1].end && exhibits[0].title === exhibits[1].title)
}

function validIdentity(event: SourceEvent) {
  if (!event.externalId.trim() || event.externalId.length > 512) return false
  try {
    return new URL(event.originalUrl).protocol === "https:"
  } catch {
    return false
  }
}

export async function importEvents(
  adapters: EventSourceAdapter[],
  store?: ImportStore,
  lookupAddress?: LookupAddress,
) {
  const reports = []
  const previews: Draft[] = []
  for (const adapter of adapters) {
    const report = {
      source: adapter.id, found: 0, new: 0, duplicates: 0, updated: 0, rejected: 0,
      reviewed: 0, warnings: [] as string[],
    }
    reports.push(report)
    let batch: Awaited<ReturnType<EventSourceAdapter["list"]>>
    try {
      batch = await adapter.list()
    } catch (error) {
      batch = { events: [], warnings: [`source_failed: ${(error as Error).message}`] }
    }
    report.rejected = batch.rejected ?? 0
    report.found = batch.events.length + report.rejected
    report.warnings.push(...batch.warnings)
    const seen = new Set<string>()

    async function processEvent(raw: SourceEvent, current?: Draft) {
      const event = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined)) as unknown as SourceEvent
      if (!validIdentity(event) || (!current && !event.title?.trim())) {
        report.rejected++
        report.warnings.push(`invalid_identity_or_title: ${event.originalUrl}`)
        return
      }
      const sameSnapshot = current && isDeepStrictEqual(event, current.event) && !current.unavailable
      if (sameSnapshot && (current.geocoding || !lookupAddress || !event.address)) {
        report.duplicates++
        await store?.checked(adapter.id, event.externalId)
        return
      }
      const draft: Draft = {
        ...normalizeEvent(event), source: adapter.id, event, reviewStatus: "pending",
        geocoding: current?.event.address === event.address ? current?.geocoding ?? null : null,
        unavailable: false,
      }
      if (!current && (previews.some((other) => sameOccurrence(draft, other)) || await store?.isDuplicate(draft))) {
        report.duplicates++
        return
      }
      if (!draft.geocoding && event.address) {
        try {
          draft.geocoding = await lookupAddress?.(event.address) ?? null
          if (!draft.geocoding) draft.issues.push(lookupAddress ? "geocoding_confirmation_required" : "geocoding_skipped")
        } catch {
          draft.issues.push("geocoding_unavailable")
        }
      }
      if (current && isDeepStrictEqual(draft, current)) {
        report.duplicates++
        await store?.checked(adapter.id, event.externalId)
        return
      }
      if (store) await store.save(draft)
      else previews.push(draft)
      if (current) report.updated++
      else report.new++
    }

    for (const event of batch.events) {
      if (seen.has(event.externalId)) {
        report.duplicates++
        continue
      }
      seen.add(event.externalId)
      await processEvent(event, await store?.find(adapter.id, event.externalId))
    }

    if (store && adapter.revisit) {
      const cutoff = new Date(Date.now() - 30 * 86_400_000)
      for (const draft of await store.recent(adapter.id, cutoff, [...seen])) {
        let latest
        try {
          latest = await adapter.revisit(draft.event)
        } catch (error) {
          report.warnings.push(`detail_failed: ${draft.event.originalUrl}: ${(error as Error).message}`)
          await store.checked(adapter.id, draft.event.externalId)
          continue
        }
        report.reviewed++
        if (latest === "unavailable") {
          if (!draft.unavailable) {
            await store.save({ ...draft, unavailable: true, issues: [...draft.issues, "source_unavailable"] })
            report.updated++
          } else await store.checked(adapter.id, draft.event.externalId)
        } else {
          await processEvent({ ...latest, externalId: draft.event.externalId }, draft)
        }
      }
    }
  }
  const totals = { found: 0, new: 0, duplicates: 0, updated: 0, rejected: 0 }
  for (const report of reports) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += report[key]
  }
  return { totals, sources: reports, previews }
}
