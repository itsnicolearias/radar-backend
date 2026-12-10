import Boom from "@hapi/boom"
import { config } from "../../config/config"
import type {
  GeocodedPlace,
  GeocodingProvider,
  PlaceCoordinates,
  PlaceSearch,
} from "../../interfaces/geocoding.interface"
import { badRequest, notFound } from "../../utils/errors"
import { GeoapifyProvider } from "./geoapify.provider"
import { reserveGeoapifyCredit } from "./geocoding-budget"
import { GeorefProvider } from "./georef.provider"

const geoapify: GeocodingProvider = new GeoapifyProvider({
  apiKey: config.geoapifyApiKey,
  baseUrl: config.geoapifyBaseUrl,
  timeoutMs: config.geocodingTimeoutMs,
  reserveCredit: reserveGeoapifyCredit,
})
const georef: GeocodingProvider = new GeorefProvider(config.georefTimeoutMs, config.georefRequestsPerMinute)

function providerByName(name: string) {
  if (name === geoapify.name) return geoapify
  if (name !== georef.name) throw badRequest("Unsupported placeId provider")
  if (!config.georefEnabled) throw Boom.serverUnavailable("Georef is currently unavailable")
  return georef
}

function activeProvider() {
  if (config.geocodingProvider !== geoapify.name && config.geocodingProvider !== georef.name) {
    throw Boom.serverUnavailable("Geocoding configuration is invalid")
  }
  return providerByName(config.geocodingProvider)
}

function searchResponse(results: GeocodedPlace[]) {
  const status = results.length === 0 ? "manual_required" : results.length > 1 ? "ambiguous" : "confirmation_required"
  return { status, results }
}

export async function searchPlaces(query: PlaceSearch, { preserveFailure = false } = {}) {
  const provider = activeProvider()
  const supportsGeoref = (!query.countryCode || query.countryCode === "AR") && query.kind !== "venue"
  if (provider === georef) return searchResponse(supportsGeoref ? await georef.search(query) : [])

  try {
    const results = await provider.search(query)
    if (results.length || !config.georefEnabled || !supportsGeoref) return searchResponse(results)
  } catch (error) {
    if (
      !config.georefEnabled ||
      !supportsGeoref ||
      !Boom.isBoom(error) ||
      ![429, 502, 503, 504].includes(error.output.statusCode)
    )
      throw error
    const fallback = await georef.search(query)
    if (preserveFailure && !fallback.length) throw error
    return searchResponse(fallback)
  }
  return searchResponse(await georef.search(query))
}

export async function autocompletePlaces(query: PlaceSearch) {
  const provider = activeProvider()
  if (!provider.autocomplete) throw Boom.serverUnavailable("Autocomplete is currently unavailable")
  return searchResponse(await provider.autocomplete(query))
}

export async function reversePlace(coordinates: PlaceCoordinates) {
  const provider = activeProvider()
  if (!provider.reverse) throw Boom.serverUnavailable("Reverse geocoding is currently unavailable")
  const suggestion = await provider.reverse(coordinates)
  return { ...coordinates, suggestion: suggestion ?? null }
}

export async function resolvePlace(placeId: string) {
  const provider = providerByName(placeId.split(":", 1)[0])
  const place = await provider.resolve(placeId)
  if (!place) throw notFound("Place no longer resolves to coordinates")
  return place
}
