import Boom from "@hapi/boom"
import { config } from "../../config/config"
import type { GeocodingProvider, PlaceSearch } from "../../interfaces/geocoding.interface"
import { badRequest, notFound } from "../../utils/errors"
import { GeorefProvider } from "./georef.provider"

const provider: GeocodingProvider = new GeorefProvider(config.georefTimeoutMs, config.georefRequestsPerMinute)

function activeProvider() {
  if (!config.georefEnabled) throw Boom.serverUnavailable("Geocoding is currently unavailable")
  return provider
}

export async function searchPlaces(query: PlaceSearch) {
  const results = await activeProvider().search(query)
  const status = results.length === 0 ? "manual_required" : results.length > 1 ? "ambiguous" : "confirmation_required"
  return { status, results }
}

export async function resolvePlace(placeId: string) {
  const current = activeProvider()
  if (!placeId.startsWith(`${current.name}:`)) throw badRequest("Unsupported placeId provider")
  const place = await current.resolve(placeId)
  if (!place) throw notFound("Place no longer resolves to coordinates")
  return place
}
