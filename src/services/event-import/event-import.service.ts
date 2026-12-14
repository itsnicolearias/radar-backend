import { isDeepStrictEqual } from "node:util"
import type { EventSourceAdapter, SourceEvent } from "../../interfaces/event-source-adapter.interface"
import type { GeocodedPlace } from "../../interfaces/geocoding.interface"
import { normalizeEventText } from "../../utils/normalize-event-text"

import { normalizeSchedule, santaFeTimezone } from "./event-schedule"
import { pickMunicipalPlace, type MunicipalGeocoding } from "./municipal-place"

export function normalizeEvent(event: SourceEvent) {
  const issues = [...(event.notes ?? [])]
  const missingFields = (["title", "description", "category", "venue", "address", "organizer", "price", "start", "end"] as const)
    .filter((field) => !event[field]?.trim())
  const timing = normalizeSchedule(event)
  if (event.status && event.status !== "scheduled") issues.push(event.status)
  return { ...timing, timezone: santaFeTimezone, missingFields, issues: [...issues, ...timing.issues] }
}

export type Draft = ReturnType<typeof normalizeEvent> & {
  source: string
  event: SourceEvent
  reviewStatus: "pending"
  geocoding: GeocodedPlace | null
  unavailable: boolean
  geocodingResult?: MunicipalGeocoding
  publicationReasons?: string[]
  managed?: Record<string, unknown>
  verifiedLocation?: { address?: string; venue?: string }
}

export interface ImportStore {
  find(_source: string, _id: string): Promise<Draft | undefined>
  recent(_source: string, _since: Date, _exclude: string[]): Promise<Draft[]>
  checked(_source: string, _id: string): Promise<void>
  isDuplicate(_draft: Draft): Promise<boolean>
  save(_draft: Draft): Promise<SaveOutcome | void>
  hasVerifiedLocation?(_draft: Draft): Promise<boolean>
}

export interface SaveOutcome {
  created: boolean
  changed: boolean
  published: boolean
  cancelled: boolean
  draft: boolean
  eventId?: string
  reasons: string[]
}

export type LookupAddress = (_event: SourceEvent) => Promise<MunicipalGeocoding>

export function sameOccurrence(left: Draft, right: Draft) {
  if (left.event.originalUrl === right.event.originalUrl) return true
  const sameVenue = (["venue", "address"] as const).some((field) => {
    const value = normalizeEventText(left.event[field])
    return value && value === normalizeEventText(right.event[field])
  })
  if (sameVenue && left.startsAt && left.startsAt === right.startsAt &&
    normalizeEventText(left.event.title) === normalizeEventText(right.event.title)) return true
  const exhibits = [left, right].map(({ event }) => ({
    title: normalizeEventText(event.title?.replace(/\s+\|\s+muestra$/i, "")),
    isExhibit: normalizeEventText(event.category) === "muestra" || /\|\s*muestra$/i.test(event.title ?? ""),
    end: event.end?.slice(0, 10),
  }))
  const leftStreet = normalizeEventText(left.event.address?.split(",", 1)[0])
  const rightStreet = normalizeEventText(right.event.address?.split(",", 1)[0])
  return left.source !== right.source && (sameVenue || Boolean(leftStreet && leftStreet === rightStreet)) &&
    exhibits.every((item) => item.isExhibit) &&
    Boolean(exhibits[0].end && exhibits[0].end === exhibits[1].end && exhibits[0].title === exhibits[1].title)
}

function validIdentity(event: SourceEvent) {
  if (!event.externalId.trim() || event.externalId.length > 512) return false
  try {
    const url = new URL(event.originalUrl)
    return url.protocol === "https:" && !url.username && !url.password
  } catch {
    return false
  }
}

export async function importEvents(
  adapters: EventSourceAdapter[],
  store?: ImportStore,
  lookupAddress?: LookupAddress,
  repair = false,
) {
  const reports = []
  const previews: Draft[] = []
  const draftReasons: { source: string; externalId: string; eventId?: string; reasons: string[] }[] = []
  for (const adapter of adapters) {
    const report = {
      source: adapter.id, found: 0, new: 0, duplicates: 0, updated: 0, rejected: 0,
      reviewed: 0, unchanged: 0, geocoded: 0, geocodingAmbiguous: 0, geocodingNotFound: 0, geocodingErrors: 0,
      published: 0, drafts: 0, cancelled: 0, sourceErrors: 0, lastSuccessAt:null as Date|null, warnings: [] as string[],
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
    report.sourceErrors += batch.warnings.filter((item) => /^(?:source|detail)_failed:/.test(item)).length
    const seen = new Set<string>()

    function countOutcome(draft: Draft, current: Draft | undefined, outcome?: SaveOutcome) {
      if (outcome?.created || (!outcome && !current)) report.new++
      else if (outcome ? outcome.changed : !isDeepStrictEqual(draft, current)) report.updated++
      else report.unchanged++
      if (outcome?.published) report.published++
      if (outcome?.cancelled) report.cancelled++
      if (outcome?.draft) {
        report.drafts++
        draftReasons.push({ source: draft.source, externalId: draft.event.externalId, eventId: outcome.eventId, reasons: outcome.reasons })
      }
    }

    async function processEvent(raw: SourceEvent, current?: Draft) {
      const event = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined)) as unknown as SourceEvent
      if (!validIdentity(event) || !event.title?.trim()) {
        report.rejected++
        report.warnings.push(`invalid_identity_or_title: ${event.originalUrl}`)
        return
      }
      const knownLocation = current?.verifiedLocation ?? current?.event
      const sameVenue = current && knownLocation &&
        (!event.address || event.address === knownLocation.address) && (!event.venue || event.venue === knownLocation.venue)
      const cached = sameVenue && current.geocoding
        ? pickMunicipalPlace({ ...knownLocation, ...event }, [current.geocoding])
        : undefined
      const draft: Draft = {
        ...normalizeEvent(event), source: adapter.id, event, reviewStatus: "pending",
        geocoding: cached?.status === "success" ? cached.place : null,
        unavailable: repair && Boolean(current?.unavailable),
      }
      if (!current && (previews.some((other) => sameOccurrence(draft, other)) || await store?.isDuplicate(draft))) {
        report.duplicates++
        return
      }
      if (draft.unavailable) draft.issues.push("source_unavailable")
      if (!draft.unavailable && event.status !== "cancelled" && !draft.geocoding && (event.address || event.venue)) {
        const verified = await store?.hasVerifiedLocation?.(draft)
        if (!verified) {
          const result = lookupAddress ? await lookupAddress(event) : current?.geocodingResult ?? { status: "skipped" as const }
          draft.geocodingResult = result
          switch (result.status) {
            case "success": draft.geocoding = result.place; report.geocoded++; break
            case "ambiguous": draft.issues.push("geocoding_ambiguous"); report.geocodingAmbiguous++; break
            case "not_found": draft.issues.push("geocoding_not_found"); report.geocodingNotFound++; break
            case "error":
              draft.issues.push("geocoding_error")
              report.geocodingErrors++
              report.warnings.push(`geocoding_error: ${event.externalId}: ${JSON.stringify(result.failure)}`)
              break
            case "skipped": draft.issues.push("geocoding_skipped"); break
          }
        }
      }
      const outcome = await store?.save(draft)
      if (!store) {
        previews.push(draft)
        report.drafts++
      }
      countOutcome(draft, current, outcome || undefined)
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
          report.sourceErrors++
          report.warnings.push(`detail_failed: ${draft.event.originalUrl}: ${(error as Error).message}`)
          await store.checked(adapter.id, draft.event.externalId)
          continue
        }
        report.reviewed++
        if (latest === "unavailable") {
          if (!draft.unavailable) {
            const updated = { ...draft, unavailable: true, issues: [...draft.issues, "source_unavailable"] }
            const outcome = await store.save(updated)
            countOutcome(updated, draft, outcome || undefined)
          } else await store.checked(adapter.id, draft.event.externalId)
        } else {
          await processEvent({ ...latest, externalId: draft.event.externalId }, draft)
        }
      }
    }
  }
  const totals = {
    found: 0, new: 0, duplicates: 0, updated: 0, unchanged: 0, rejected: 0,
    geocoded: 0, geocodingAmbiguous: 0, geocodingNotFound: 0, geocodingErrors: 0,
    published: 0, drafts: 0, cancelled: 0, sourceErrors: 0,
  }
  for (const report of reports) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += report[key]
  }
  return { totals, sources: reports, previews, draftReasons }
}
