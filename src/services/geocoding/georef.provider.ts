import Boom from "@hapi/boom"
import { z } from "zod"
import type { GeocodedPlace, GeocodingProvider, PlaceSearch } from "../../interfaces/geocoding.interface"
import { addressSchema, eventCoordinates, localitySchema } from "../../schemas/place.schema"
import { badRequest } from "../../utils/errors"

const entity = z.object({
  id: z.string().regex(/^\d{2,13}$/),
  nombre: localitySchema,
})
const addressRow = z.object({
  calle: entity,
  provincia: entity,
  localidad_censal: entity,
  altura: z.object({ valor: z.number().int().positive().max(999999999) }),
  calle_cruce_1: z.object({ id: z.null() }).nullish(),
  calle_cruce_2: z.object({ id: z.null() }).nullish(),
  nomenclatura: addressSchema,
  ubicacion: z.object({ lat: z.number(), lon: z.number() }),
})
const responseSchema = z.object({ direcciones: z.array(z.unknown()) })
const referencePattern = /^georef:v1:(\d{2}):(\d{2,13}):(\d{2,13}):([1-9]\d{0,8}):([A-Za-z0-9_-]+)$/
const baseUrl = "https://apis.datos.gob.ar/georef/api/v2.1/direcciones"

export class GeorefProvider implements GeocodingProvider {
  readonly name = "georef"
  private minute = -1
  private requests = 0
  private readonly timeoutMs: number
  private readonly requestsPerMinute: number

  constructor(timeoutMs: number, requestsPerMinute: number) {
    this.timeoutMs = timeoutMs
    this.requestsPerMinute = requestsPerMinute
  }

  async search({ address, city, province }: PlaceSearch) {
    return this.lookup({ direccion: address, localidad_censal: city, provincia: province })
  }

  async resolve(placeId: string) {
    const reference = referencePattern.exec(placeId)
    if (!reference) throw badRequest("Invalid Georef placeId")
    const [, province, city, , height, encodedStreet] = reference
    const street = Buffer.from(encodedStreet, "base64url").toString("utf8")
    if (!localitySchema.safeParse(street).success || Buffer.from(street).toString("base64url") !== encodedStreet) {
      throw badRequest("Invalid Georef placeId")
    }
    const places = await this.lookup({
      direccion: `${street} ${height}`,
      localidad_censal: city,
      provincia: province,
      exacto: "true",
    })
    return places.find((place) => place.placeId === placeId)
  }

  private async lookup(params: Record<string, string>): Promise<GeocodedPlace[]> {
    const minute = Math.floor(Date.now() / 60000)
    if (this.minute !== minute) {
      this.minute = minute
      this.requests = 0
    }
    if (this.requests >= this.requestsPerMinute) {
      throw Boom.tooManyRequests("Geocoding request limit reached", { geocoding: { provider: this.name, reason: "credit_or_rate_limit" } })
    }
    this.requests++

    const url = new URL(baseUrl)
    url.search = new URLSearchParams({ ...params, max: "5", campos: "completo" }).toString()
    const signal = AbortSignal.timeout(this.timeoutMs)
    let payload: unknown
    try {
      const response = await fetch(url, { signal, redirect: "error", headers: { Accept: "application/json" } })
      if (!response.ok) {
        const data = { geocoding: { provider: this.name, reason: response.status === 429 ? "credit_or_rate_limit" : "provider_http",
          httpStatus: response.status } }
        if (response.status === 429 || response.status === 503) {
          throw Boom.serverUnavailable("Geocoding provider is temporarily unavailable", data)
        }
        throw Boom.badGateway("Geocoding provider returned an error", data)
      }
      payload = await response.json()
    } catch (error) {
      if (Boom.isBoom(error)) throw error
      if (signal.aborted) throw Boom.gatewayTimeout("Geocoding provider timed out", { geocoding: { provider: this.name, reason: "timeout" } })
      throw Boom.badGateway("Geocoding provider returned an invalid response or could not be reached", { geocoding: { provider: this.name, reason: "network_or_response" } })
    }

    const data = responseSchema.safeParse(payload)
    if (!data.success) throw Boom.badGateway("Geocoding provider returned an invalid response", { geocoding: { provider: this.name, reason: "network_or_response" } })

    const places = new Map<string, GeocodedPlace>()
    for (const item of data.data.direcciones) {
      const parsed = addressRow.safeParse(item)
      if (!parsed.success) continue
      const row = parsed.data
      const coordinates = eventCoordinates.safeParse({
        latitude: row.ubicacion.lat,
        longitude: row.ubicacion.lon,
      })
      if (!coordinates.success) continue

      const street = Buffer.from(row.calle.nombre).toString("base64url")
      const placeId = `georef:v1:${row.provincia.id}:${row.localidad_censal.id}:${row.calle.id}:${row.altura.valor}:${street}`
      if (!referencePattern.test(placeId) || placeId.length > 512) continue
      if (!places.has(placeId)) {
        places.set(placeId, {
          placeId,
          geocodingProvider: this.name,
          location: row.nomenclatura,
          city: row.localidad_censal.nombre,
          province: row.provincia.nombre,
          countryCode: "AR",
          timezone: "America/Argentina/Buenos_Aires",
          precision: "approximate",
          ...coordinates.data,
        })
      }
    }
    return [...places.values()]
  }
}
