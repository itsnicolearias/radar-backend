import { randomUUID } from "node:crypto"
import request from "supertest"
import app from "../app"
import { config } from "../config/config"
import User from "../models/user.model"
import { GeorefProvider } from "../services/geocoding/georef.provider"
import { generateToken } from "../utils/jwt"
import { georefAddress } from "./fixtures/georef"

const query = { address: "Urquiza 400", city: "Rosario", province: "Santa Fe" }
const token = () =>
  `Bearer ${generateToken({
    userId: randomUUID(),
    email: "organizer@example.com",
    firstName: "Test",
  })}`
const search = (params: Record<string, unknown> = query, authorization = token()) =>
  request(app).get("/api/places/search").set("Authorization", authorization).query(params)
const resolve = (placeId: string) =>
  request(app).get("/api/places/resolve").set("Authorization", token()).query({ placeId })
const json = (rows: unknown[]) => Response.json({ direcciones: rows })

beforeEach(() => {
  jest.spyOn(User, "findByPk").mockResolvedValue(User.build())
  jest.replaceProperty(config, "georefEnabled", true)
  jest.replaceProperty(config, "geocodingProvider", "georef")
})
afterEach(() => jest.restoreAllMocks())

it("normalizes Georef candidates and resolves the selected reference by the same street and height", async () => {
  const first = georefAddress()
  const second = georefAddress({ calle: { id: "8208416001290", nombre: "GENERAL URQUIZA" } })
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json([first, second, first, georefAddress({ ubicacion: { lat: null, lon: null } })]))
    .mockResolvedValueOnce(json([second, first]))

  const options = await search()
  expect(options.status).toBe(200)
  expect(options.body.status).toBe("ambiguous")
  expect(options.body.results).toHaveLength(2)
  const [candidate, other] = options.body.results
  expect(candidate).toMatchObject({
    precision: "approximate",
    geocodingProvider: "georef",
    location: "URQUIZA 400, Rosario, Santa Fe",
    city: "Rosario",
    province: "Santa Fe",
    countryCode: "AR",
    timezone: "America/Argentina/Buenos_Aires",
    latitude: -32.932417,
    longitude: -60.688217,
  })
  expect(candidate.placeId).not.toBe(other.placeId)
  expect((await resolve(candidate.placeId)).body).toEqual(candidate)
  const [searchUrl, resolveUrl] = fetch.mock.calls.map(([url]) => new URL(String(url)))
  expect(searchUrl.pathname).toBe("/georef/api/v2.1/direcciones")
  expect(Object.fromEntries(searchUrl.searchParams)).toMatchObject({
    direccion: "Urquiza 400",
    localidad_censal: "Rosario",
    provincia: "Santa Fe",
  })
  expect(Object.fromEntries(resolveUrl.searchParams)).toMatchObject({
    direccion: "URQUIZA 400",
    localidad_censal: "82084160",
    provincia: "82",
    exacto: "true",
  })
})

it("requires confirmation for a single candidate and offers manual input for missing coordinates", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json([georefAddress()]))
    .mockResolvedValueOnce(
      json([
        georefAddress({ ubicacion: { lat: 0, lon: 0 } }),
        georefAddress({ altura: { valor: null } }),
        georefAddress({ ubicacion: { lat: -91, lon: -60 } }),
        georefAddress({ calle_cruce_1: { id: "8208416001290" } }),
      ])
    )
    .mockResolvedValueOnce(json([]))
  const candidate = await search()
  expect(candidate.body.status).toBe("confirmation_required")
  expect((await search()).body).toEqual({ status: "manual_required", results: [] })
  expect((await resolve(candidate.body.results[0].placeId)).status).toBe(404)
  expect(fetch).toHaveBeenCalledTimes(3)
})

it("rejects invalid queries, malformed references and anonymous lookups without calling Georef", async () => {
  const fetch = jest.spyOn(globalThis, "fetch")
  expect((await request(app).get("/api/places/search").query(query)).status).toBe(401)
  for (const params of [
    { ...query, city: "" },
    { ...query, address: ["A", "B"] },
    { ...query, city: undefined },
  ]) {
    expect((await search(params)).status).toBe(400)
  }
  expect((await resolve("other:123")).status).toBe(400)
  expect((await resolve("georef:invalid")).status).toBe(400)
  expect(fetch).not.toHaveBeenCalled()
})

it("isolates disabled Georef and maps upstream errors without exposing their bodies", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("external details", { status: 429 }))
    .mockResolvedValueOnce(new Response("external details", { status: 521 }))
    .mockResolvedValueOnce(Response.json({ unexpected: [] }))
  for (const status of [503, 502, 502]) {
    const response = await search()
    expect(response.status).toBe(status)
    expect(response.body.message).not.toContain("external details")
  }
  config.georefEnabled = false
  expect((await search()).status).toBe(503)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect((await request(app).get("/health")).status).toBe(200)
})

it("bounds provider work with a shared budget and request timeout", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(
    async (_url, options) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = options!.signal!
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
  )
  const clock = jest.spyOn(Date, "now").mockReturnValue(60_000)
  const provider = new GeorefProvider(10, 1)
  await expect(provider.search(query)).rejects.toMatchObject({ output: { statusCode: 504 } })
  await expect(provider.search(query)).rejects.toMatchObject({ output: { statusCode: 429 } })
  clock.mockReturnValue(120_000)
  fetch.mockResolvedValueOnce(json([]))
  await expect(provider.search(query)).resolves.toEqual([])
  expect(fetch).toHaveBeenCalledTimes(2)
})

it("rate limits place lookups for each authenticated account", async () => {
  const authorization = token()
  // Invalid searches consume the HTTP budget without using the provider quota.
  for (let index = 0; index < 30; index++) {
    expect((await search({ ...query, address: "" }, authorization)).status).toBe(400)
  }
  const throttled = await search(query, authorization)
  expect(throttled.status).toBe(429)
  expect(throttled.headers["retry-after"]).toBeDefined()
  expect((await search({ ...query, address: "" })).status).toBe(400)
})
