import { isDeepStrictEqual } from "node:util"
import type { EventAttributes } from "../../interfaces/event.interface"
import type Event from "../../models/event.model"
import type { Draft } from "./event-import.service"
import { santaFeTimezone } from "./event-schedule"

const position = ["location", "latitude", "longitude"] as const

function originalLocation(draft: Draft) {
  return (draft.event.address ?? draft.event.venue)?.slice(0, 150)
}

export function observedFields(draft: Draft, category?: string): Partial<EventAttributes> {
  const { event, geocoding } = draft
  return {
    title: event.title?.slice(0, 100),
    description: event.description,
    location: (geocoding?.location ?? originalLocation(draft))?.slice(0, 150),
    venueName: (event.venue ?? geocoding?.venueName)?.slice(0, 150),
    sourceUrl: event.originalUrl,
    category: category?.slice(0, 255),
    organizerName: event.organizer?.slice(0, 150),
    price: /^(?:gratuito|gratuita|entrada libre y gratuita)$/i.test(event.price ?? "") &&
      !draft.issues.includes("conflicting_price") ? 0 : undefined,
    startDate: draft.startsAt ? new Date(draft.startsAt) : undefined,
    endDate: draft.endsAt ? new Date(draft.endsAt) : undefined,
    scheduleType: draft.scheduleType,
    schedule: draft.schedule,
    ...(geocoding && {
      latitude: geocoding.latitude, longitude: geocoding.longitude,
      city: geocoding.city, province: geocoding.province, countryCode: geocoding.countryCode,
      timezone: santaFeTimezone, placeId: geocoding.placeId,
      geocodingProvider: geocoding.geocodingProvider, locationSource: "geocoded" as const,
    }),
  }
}

export function sourceMoved(draft: Draft, previous?: Draft) {
  if (!previous) return false
  const verified = previous.verifiedLocation ?? previous.event
  return Boolean((draft.event.address && verified.address && draft.event.address !== verified.address) ||
    (draft.event.venue && verified.venue && draft.event.venue !== verified.venue) ||
    (draft.event.address && !verified.address && !draft.geocoding))
}

function compare(value: unknown) {
  return value instanceof Date ? value.toISOString() : value
}

function matchesField(field: keyof EventAttributes, left: unknown, right: unknown) {
  if ((field === "latitude" || field === "longitude") && typeof left === "number" && typeof right === "number") {
    return Math.abs(left - right) <= 0.0000001
  }
  return isDeepStrictEqual(compare(left), compare(right))
}

export function mergeFields(event: Event, draft: Draft, category: string | undefined, previous?: Draft, created = false, imageUrl?: string) {
  const candidate = { ...observedFields(draft, category), imageUrl }
  // Legacy imports copied the original address and coordinates at creation.
  const managed: Record<string, unknown> = { ...(previous?.managed ?? (previous && {
    ...observedFields(previous, previous.event.category), location: originalLocation(previous),
  })) }
  if (created) {
    managed.title = event.title
    managed.startDate = compare(event.startDate)
    managed.sourceUrl = event.sourceUrl
  }
  const locked = new Set(event.importManualFields ?? [])
  if (event.locationSource === "manual") position.forEach((field) => locked.add(field))
  const patch: Partial<EventAttributes> = {}
  const updatable = (field: keyof EventAttributes) =>
    !locked.has(field) && (event[field] == null || matchesField(field, event[field], managed[field]))

  const priceText = draft.event.price?.trim() ?? ""
  const paidLabel = /^(?:pag[oa]|arancelad[oa])$|\b(?:arancelad[oa]s?|entrada paga|acceso pago|con costo|con cargo)\b/i.test(priceText)
  const amount = priceText.match(/(?:\$|\bARS\b)\s*([0-9.,]+)/i)?.[1]
  const contradictsFree = draft.issues.includes("conflicting_price") || paidLabel || Boolean(amount && /[1-9]/.test(amount))
  if (!draft.unavailable && contradictsFree && event.price === 0 && updatable("price")) {
    patch.price = null
  }

  const locationVerified = draft.geocoding && position.every(updatable)
  if (candidate.schedule && event.schedule && draft.scheduleType === "unknown") {
    candidate.schedule = {
      ...candidate.schedule,
      startDay: candidate.schedule.startDay ?? event.schedule.startDay,
      endDay: candidate.schedule.endDay ?? event.schedule.endDay,
      sourceText: candidate.schedule.sourceText ?? event.schedule.sourceText,
    }
  }
  const dateLocked = locked.has("startDate") || locked.has("endDate")
  for (const [field, value] of Object.entries(candidate) as [keyof EventAttributes, unknown][]) {
    if (value == null || !updatable(field)) continue
    if (field === "location" && event.latitude != null && !locationVerified) continue
    if (field === "venueName" && event.latitude != null && !locationVerified && sourceMoved(draft, previous)) continue
    if (["latitude", "longitude", "city", "province", "countryCode", "timezone", "placeId", "geocodingProvider", "locationSource"].includes(field) && !locationVerified) continue
    if (field === "price" && value === 0 && event.price !== null && event.price !== 0) continue
    if (["schedule", "scheduleType"].includes(field) &&
        (dateLocked || (draft.scheduleType === "unknown" && event.scheduleType && event.scheduleType !== "unknown"))) continue
    if (!matchesField(field, event[field], value)) Object.assign(patch, { [field]: value })
  }
  const start = patch.startDate ?? event.startDate
  const end = patch.endDate ?? event.endDate
  if (start && end && start >= end) {
    delete patch.startDate
    delete patch.endDate
    delete patch.schedule
    delete patch.scheduleType
  }
  for (const [field, value] of Object.entries(patch)) managed[field] = compare(value)
  return { patch, managed }
}
