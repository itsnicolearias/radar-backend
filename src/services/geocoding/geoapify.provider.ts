import Boom from "@hapi/boom"
import { z } from "zod"
import type {
  GeocodedPlace,
  GeocodingProvider,
  PlaceCoordinates,
  PlaceSearch,
} from "../../interfaces/geocoding.interface"
import { addressSchema, eventCoordinates, localitySchema, timezoneSchema } from "../../schemas/place.schema"
import { badRequest } from "../../utils/errors"

const resultRows = z.object({ results: z.array(z.unknown()) })
const detailRows = z.object({ features: z.array(z.object({ properties: z.unknown() })) })
const placeIdPattern = /^[a-zA-Z0-9_-]{2,503}$/
const confidence = z.number().min(0).max(1).optional()
const row = z.object({
  place_id: z.string().regex(placeIdPattern),
  formatted: addressSchema,
  lat: z.number(),
  lon: z.number(),
  city: localitySchema.nullish(),
  town: localitySchema.nullish(),
  village: localitySchema.nullish(),
  municipality: localitySchema.nullish(),
  state: localitySchema.nullish(),
  state_district: localitySchema.nullish(),
  county: localitySchema.nullish(),
  country_code: z.string().regex(/^[a-z]{2}$/i),
  timezone: z.object({ name: timezoneSchema }),
  result_type: z.string().optional(),
  name: localitySchema.nullish(),
  street: z.string().optional(),
  housenumber: z.string().optional(),
  rank: z.object({
    confidence, confidence_building_level: confidence, match_type: z.string().optional(),
  }).optional(),
})

const normalizeText = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()

function normalizePlace(value: unknown): GeocodedPlace | undefined {
  const parsed = row.safeParse(value)
  if (!parsed.success) return
  const result = parsed.data
  const coordinates = eventCoordinates.safeParse({ latitude: result.lat, longitude: result.lon })
  const city = result.city ?? result.town ?? result.village ?? result.municipality
  const province = result.state ?? result.state_district ?? result.county
  if (!coordinates.success || !city || !province) return
  return {
    ...coordinates.data,
    placeId: `geoapify:${result.place_id}`,
    geocodingProvider: "geoapify",
    location: result.formatted,
    venueName: ["building", "street"].includes(result.result_type ?? "") ? undefined : (result.name ?? undefined),
    city,
    province,
    countryCode: result.country_code.toUpperCase(),
    timezone: result.timezone.name,
    precision: result.result_type === "building" && (result.rank?.confidence_building_level ?? 0) >= 0.95 ? "exact" : "approximate",
    ...(result.rank || result.street ? { match: {
      resultType: result.result_type, confidence: result.rank?.confidence,
      buildingConfidence: result.rank?.confidence_building_level, matchType: result.rank?.match_type,
      street: result.street, houseNumber: result.housenumber,
    } } : {}),
  }
}

function santaFeCity(value: string) {
  return ["santa fe", "santa fe de la vera cruz"].includes(normalizeText(value).trim())
}

function searchParams(query: PlaceSearch, method: "search" | "autocomplete") {
  const { address, venueName, city, province, countryCode = "AR", kind } = query
  const local = countryCode === "AR" && santaFeCity(city) && normalizeText(province).trim() === "santa fe"
  const terms = [venueName, address]
  if (!local) terms.push(city, province)
  else if (method === "search") terms.push("Santa Fe, Argentina")
  return {
    text: terms.filter(Boolean).join(", "),
    bias: local ? "proximity:-60.70,-31.63" : `countrycode:${countryCode.toLowerCase()}`,
    limit: "5",
    format: "json",
    ...(kind === "venue" ? { type: "amenity" } : {}),
  }
}

interface GeoapifyOptions {
  apiKey: string
  baseUrl: string
  timeoutMs: number
  reserveCredit: () => Promise<void>
}

interface CacheEntry {
  expiresAt: number
  places: readonly GeocodedPlace[]
}

const TTL_MS = 5 * 60_000
const MAX_ENTRIES = 1000

export class GeoapifyProvider implements GeocodingProvider {
  readonly name = "geoapify"
  private readonly options: GeoapifyOptions
  private readonly cache = new Map<string, CacheEntry>()
  private readonly pending = new Map<string, Promise<readonly GeocodedPlace[]>>()
  private blockedUntil = 0

  constructor(options: GeoapifyOptions) {
    this.options = options
  }

  async search(query: PlaceSearch) {
    return this.find("search", query)
  }

  async autocomplete(query: PlaceSearch) {
    return this.find("autocomplete", query)
  }

  async reverse({ latitude, longitude }: PlaceCoordinates) {
    const results = await this.lookup("geocode/reverse", {
      lat: String(latitude),
      lon: String(longitude),
      limit: "1",
      format: "json",
    })
    return results[0]
  }

  async resolve(placeId: string) {
    const id = placeId.slice(this.name.length + 1)
    if (!placeId.startsWith(`${this.name}:`) || !placeIdPattern.test(id)) throw badRequest("Invalid Geoapify placeId")
    const results = await this.lookup("place-details", { id, features: "details" })
    return results.find((place) => place.placeId === placeId)
  }

  private async find(method: "search" | "autocomplete", query: PlaceSearch) {
    const path = `geocode/${method}`
    const places = await this.lookup(path, searchParams(query, method))
    const country = query.countryCode ?? "AR"
    const city = normalizeText(query.city)
    const province = normalizeText(query.province)
    const local = country === "AR" && santaFeCity(city) && province.trim() === "santa fe"
    const score = (place: GeocodedPlace) =>
      Number(place.countryCode === country) * 4 +
      Number(local ? santaFeCity(place.city) : normalizeText(place.city) === city) * 2 +
      Number(normalizeText(place.province) === province)
    const fitsKind = query.kind === "address" ? places.filter((place) => !place.venueName) : places
    return [...fitsKind].sort((a, b) => score(b) - score(a))
  }

  private url(path: string, params: Record<string, string>) {
    try {
      const base = new URL(this.options.baseUrl)
      if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
        throw new Error("Invalid base URL")
      }
      base.pathname = base.pathname.replace(/\/$/, "") + "/"
      const url = path === "place-details" ? new URL("../v2/place-details", base) : new URL(path, base)
      url.search = new URLSearchParams(params).toString()
      return url
    } catch {
      throw Boom.serverUnavailable("Geoapify configuration is invalid", { geocoding: { provider: this.name, reason: "configuration" } })
    }
  }

  private lookup(path: string, params: Record<string, string>) {
    if (!this.options.apiKey) throw Boom.serverUnavailable("Geoapify API key is missing", { geocoding: { provider: this.name, reason: "configuration" } })
    const url = this.url(path, params)
    const key = url.href
    const cached = this.cache.get(key)
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.places)
    this.cache.delete(key)
    const inFlight = this.pending.get(key)
    if (inFlight) return inFlight
    const result = this.request(url, path === "place-details")
      .then((places) => {
        this.remember(key, places)
        if (path !== "place-details" && path !== "geocode/reverse") {
          for (const place of places) {
            const id = place.placeId.slice(this.name.length + 1)
            const details = this.url("place-details", { id, features: "details" })
            this.remember(details.href, [place])
          }
        }
        return places
      })
      .finally(() => this.pending.delete(key))
    this.pending.set(key, result)
    return result
  }

  private remember(key: string, places: readonly GeocodedPlace[]) {
    this.cache.delete(key)
    this.cache.set(key, { places, expiresAt: Date.now() + TTL_MS })
    if (this.cache.size > MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value!)
  }

  private async request(url: URL, details: boolean) {
    if (Date.now() < this.blockedUntil) throw Boom.tooManyRequests("Geoapify request limit reached", { geocoding: { provider: this.name, reason: "credit_or_rate_limit", httpStatus: 429 } })
    await this.options.reserveCredit()
    const signal = AbortSignal.timeout(this.options.timeoutMs)
    const upstream = new URL(url)
    upstream.searchParams.set("apiKey", this.options.apiKey)
    let payload: unknown
    try {
      const response = await fetch(upstream, { signal, redirect: "error", headers: { Accept: "application/json" } })
      if (response.status === 429) {
        const retryAfter = response.headers.get("retry-after")
        const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 30
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + Math.min(300, Math.max(1, seconds)) * 1000)
        throw Boom.tooManyRequests("Geoapify request limit reached", { geocoding: { provider: this.name, reason: "credit_or_rate_limit", httpStatus: 429 } })
      }
      if (details && response.status === 404) return []
      if (!response.ok) {
        const data = { geocoding: { provider: this.name, reason: "provider_http", httpStatus: response.status } }
        if (response.status === 503) throw Boom.serverUnavailable("Geoapify is temporarily unavailable", data)
        throw Boom.badGateway("Geoapify returned an error", data)
      }
      payload = await response.json()
    } catch (error) {
      if (Boom.isBoom(error)) throw error
      if (signal.aborted) throw Boom.gatewayTimeout("Geoapify timed out", { geocoding: { provider: this.name, reason: "timeout" } })
      throw Boom.badGateway("Geoapify returned an invalid response or could not be reached", { geocoding: { provider: this.name, reason: "network_or_response" } })
    }

    const parsed = details ? detailRows.safeParse(payload) : resultRows.safeParse(payload)
    if (!parsed.success) throw Boom.badGateway("Geoapify returned an invalid response", { geocoding: { provider: this.name, reason: "network_or_response" } })
    const items =
      "features" in parsed.data ? parsed.data.features.map((feature) => feature.properties) : parsed.data.results
    const places = new Map<string, GeocodedPlace>()
    for (const item of items) {
      if (
        item &&
        typeof item === "object" &&
        "result_type" in item &&
        !details &&
        !["amenity", "building", "street", "unknown"].includes(String(item.result_type))
      )
        continue
      const place = normalizePlace(item)
      if (place && !places.has(place.placeId)) places.set(place.placeId, place)
    }
    return [...places.values()]
  }
}
