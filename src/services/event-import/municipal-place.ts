import type { SourceEvent } from "../../interfaces/event-source-adapter.interface"
import type { GeocodedPlace } from "../../interfaces/geocoding.interface"
import { normalizeEventText } from "../../utils/normalize-event-text"
import type { GeocodingFailure } from "../geocoding/geocoding-error"

export type MunicipalGeocoding =
  | { status: "success"; place: GeocodedPlace }
  | { status: "ambiguous" | "not_found" | "skipped" }
  | { status: "error"; failure: GeocodingFailure }

function street(value?: string) {
  return normalizeEventText(value?.split(",", 1)[0]).replace(/^(?:bv(?:ar)?|bulevar) /, "boulevard ").replace(/^av /, "avenida ")
}

export function pickMunicipalPlace(event: SourceEvent, results: GeocodedPlace[]): MunicipalGeocoding {
  const candidates = results.filter((place) => place.countryCode === "AR" &&
    ["santa fe", "santa fe de la vera cruz"].includes(normalizeEventText(place.city)) && normalizeEventText(place.province) === "santa fe")
  if (!candidates.length) return { status: "not_found" }
  const expected = street(event.address)
  const expectedVenue = normalizeEventText(event.venue)
  const ranked = candidates.map((place) => {
    const confidence = place.match?.confidence ?? 0
    const addressMatches = Boolean(/\d/.test(expected) && (
      expected === street(place.location) ||
      expected === street([place.match?.street, place.match?.houseNumber].filter(Boolean).join(" "))
    ))
    const venueMatches = Boolean(expectedVenue && expectedVenue === normalizeEventText(place.venueName))
    const score = (addressMatches ? 3 : 0) + (venueMatches ? 2 : 0) + confidence
    const precise = addressMatches || (venueMatches && confidence >= 0.85 &&
      (!expected || normalizeEventText(place.location).includes(expected)) && place.match?.resultType === "amenity")
    return { place, score: precise ? score : 0 }
  }).sort((a, b) => b.score - a.score)
  const [best, runnerUp] = ranked
  if (!best.score || (runnerUp && best.score - runnerUp.score < 0.2)) return { status: "ambiguous" }
  return { status: "success", place: best.place }
}
