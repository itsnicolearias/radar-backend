import { randomUUID } from "node:crypto"
import request from "supertest"
import app from "../app"
import { config } from "../config/config"
import User from "../models/user.model"
import { GeoapifyProvider } from "../services/geocoding/geoapify.provider"
import { GeorefProvider } from "../services/geocoding/georef.provider"
import { generateToken } from "../utils/jwt"

const query = { address: "Estación Belgrano", city: "Santa Fe", province: "Santa Fe", kind: "venue" as const }
const pin = { latitude: -31.63769, longitude: -60.69011 }
const fixture = {
  place_id: "51b5f5419",
  formatted: "Estación Belgrano, Bulevar Gálvez, Santa Fe, Argentina",
  name: "Estación Belgrano",
  lat: -31.6381,
  lon: -60.6902,
  result_type: "amenity",
  city: "Santa Fe",
  state: "Santa Fe",
  country_code: "ar",
  timezone: { name: "America/Argentina/Buenos_Aires" },
}
const normalized = {
  placeId: "geoapify:51b5f5419",
  geocodingProvider: "geoapify",
  location: fixture.formatted,
  venueName: fixture.name,
  latitude: fixture.lat,
  longitude: fixture.lon,
  city: fixture.city,
  province: fixture.state,
  countryCode: "AR",
  timezone: fixture.timezone.name,
  precision: "approximate" as const,
}

const token = () =>
  `Bearer ${generateToken({
    userId: randomUUID(),
    email: "organizer@example.com",
    firstName: "Test",
  })}`
const provider = (reserveCredit = jest.fn().mockResolvedValue(undefined), timeoutMs = 50) =>
  new GeoapifyProvider({ apiKey: "test-key", baseUrl: "https://api.geoapify.com/v1", reserveCredit, timeoutMs })

beforeEach(() => jest.spyOn(User, "findByPk").mockResolvedValue(User.build()))
afterEach(() => jest.restoreAllMocks())

it("prioritizes Argentina and the chosen city while keeping international named results", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({
      results: [
        { ...fixture, place_id: "mx1", city: "Santa Fe", state: "Ciudad de México", country_code: "mx" },
        { ...fixture, place_id: "ar2", city: "Rosario" },
        { ...fixture, city: "Santa Fe de la Vera Cruz" },
        fixture,
      ],
    })
  )
  const places = await provider().search(query)
  expect(places.map((place) => place.placeId)).toEqual(["geoapify:51b5f5419", "geoapify:ar2", "geoapify:mx1"])
  expect(places[0]).toEqual({ ...normalized, city: "Santa Fe de la Vera Cruz" })
  const url = new URL(String(fetch.mock.calls[0][0]))
  expect(url.pathname).toBe("/v1/geocode/search")
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    bias: "proximity:-60.70,-31.63",
    text: "Estación Belgrano, Santa Fe, Argentina",
    type: "amenity",
  })
  expect(url.searchParams.has("filter")).toBe(false)
})

it("sends a partial place name unchanged with a proximity bias for Santa Fe Capital", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ results: [fixture] }))
  expect(await provider().autocomplete({ ...query, address: "Estac" })).toEqual([normalized])
  const url = new URL(String(fetch.mock.calls[0][0]))
  expect(url.pathname).toBe("/v1/geocode/autocomplete")
  expect(url.searchParams.get("text")).toBe("Estac")
  expect(url.searchParams.get("bias")).toBe("proximity:-60.70,-31.63")
  expect(url.searchParams.has("filter")).toBe(false)
})

it("coalesces concurrent autocomplete and reuses candidates to resolve without additional credits", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ results: [fixture] }))
  const reserve = jest.fn().mockResolvedValue(undefined)
  const client = provider(reserve)
  const international = { ...query, countryCode: "UY" }
  const candidates = await Promise.all([client.autocomplete(international), client.autocomplete(international)])
  expect(candidates).toEqual([[normalized], [normalized]])
  expect(await client.resolve(normalized.placeId)).toEqual(normalized)
  expect(reserve).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledTimes(1)
  const url = new URL(String(fetch.mock.calls[0][0]))
  expect(url.pathname).toBe("/v1/geocode/autocomplete")
  expect(url.searchParams.get("bias")).toBe("countrycode:uy")
})

it("resolves an uncached ID using only the details feature and handles missing references", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ features: [{ properties: fixture }] }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
  const client = provider()
  expect(await client.resolve(normalized.placeId)).toEqual(normalized)
  expect(await client.resolve("geoapify:missing")).toBeUndefined()
  const url = new URL(String(fetch.mock.calls[0][0]))
  expect(url.pathname).toBe("/v2/place-details")
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ id: fixture.place_id, features: "details" })
})

it("normalizes reverse suggestions and keeps the API pin independent of the nearest place", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ results: [fixture] }))
  expect(await provider().reverse(pin)).toEqual(normalized)
  const url = new URL(String(fetch.mock.calls[0][0]))
  expect(url.pathname).toBe("/v1/geocode/reverse")
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ lat: String(pin.latitude), lon: String(pin.longitude) })
  jest.replaceProperty(config, "geocodingProvider", "geoapify")
  jest.spyOn(GeoapifyProvider.prototype, "reverse").mockResolvedValue(normalized)
  const response = await request(app).get("/api/places/reverse").set("Authorization", token()).query(pin)
  expect(response.status).toBe(200)
  expect(response.body).toEqual({ ...pin, suggestion: normalized })
  const invalid = await request(app)
    .get("/api/places/reverse")
    .set("Authorization", token())
    .query({ latitude: 0, longitude: 0 })
  expect(invalid.status).toBe(400)
})

it("validates autocomplete, and only falls back to Georef when explicitly enabled for an address", async () => {
  jest.replaceProperty(config, "geocodingProvider", "geoapify")
  jest.replaceProperty(config, "georefEnabled", true)
  const autocomplete = jest.spyOn(GeoapifyProvider.prototype, "autocomplete").mockResolvedValue([normalized])
  const search = jest.spyOn(GeoapifyProvider.prototype, "search").mockResolvedValue([])
  const georef = jest.spyOn(GeorefProvider.prototype, "search").mockResolvedValue([])
  const places = request(app)
  const short = await places
    .get("/api/places/autocomplete")
    .set("Authorization", token())
    .query({ ...query, address: "Es" })
  expect(short.status).toBe(400)
  expect(autocomplete).not.toHaveBeenCalled()
  const response = await places.get("/api/places/autocomplete").set("Authorization", token()).query(query)
  expect(response.body).toEqual({ status: "confirmation_required", results: [normalized] })
  for (const params of [query, { ...query, countryCode: "UY", kind: "address" }]) {
    await places.get("/api/places/search").set("Authorization", token()).query(params)
  }
  expect(georef).not.toHaveBeenCalled()
  await places
    .get("/api/places/search")
    .set("Authorization", token())
    .query({ ...query, kind: "address" })
  expect(search).toHaveBeenCalledTimes(3)
  expect(georef).toHaveBeenCalledTimes(1)
})

it("does not retry provider errors or expose URLs with the key, and backs off after a 429", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error("https://api.geoapify.com/v1?apiKey=test-key"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
  const client = provider()
  await expect(client.search(query)).rejects.toMatchObject({
    message: "Geoapify returned an invalid response or could not be reached",
    output: { statusCode: 502 },
  })
  await expect(client.search(query)).rejects.toMatchObject({
    output: { statusCode: 503 },
    data: { geocoding: { reason: "provider_http", provider: "geoapify", httpStatus: 503 } },
  })
  await expect(client.search(query)).rejects.toMatchObject({ output: { statusCode: 429 } })
  await expect(client.autocomplete(query)).rejects.toMatchObject({ output: { statusCode: 429 } })
  expect(fetch).toHaveBeenCalledTimes(3)
})

it("respects a refused credit reservation and aborts an upstream request on timeout", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(
    async (_url, options) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = options!.signal!
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
  )
  const denied = jest.fn().mockRejectedValue(new Error("budget denied"))
  await expect(provider(denied).search(query)).rejects.toThrow("budget denied")
  expect(fetch).not.toHaveBeenCalled()
  await expect(provider(undefined, 10).search(query)).rejects.toMatchObject({ output: { statusCode: 504 } })
  expect(fetch).toHaveBeenCalledTimes(1)
})
