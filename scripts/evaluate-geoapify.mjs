import { readFile } from "node:fs/promises"

const locations = [
  ["Estación Belgrano", "venue"],
  ["Mercado Progreso", "venue"],
  ["El Molino Fábrica Cultural", "venue"],
  ["Teatro Municipal 1° de Mayo", "venue"],
  ["Puente Colgante", "mixed"],
  ["Parque Federal", "mixed"],
  ["Costanera Este", "mixed"],
  ["Club Atlético Unión", "venue"],
  ["Club Atlético Colón", "venue"],
  ["Estadio Brigadier López", "venue"],
  ["Estadio 15 de Abril", "venue"],
  ["La Redonda Arte y Vida Cotidiana", "venue"],
  ["Centro Cultural Provincial Francisco Paco Urondo", "venue"],
  ["Museo Etnográfico y Colonial Juan de Garay", "venue"],
  ["Plaza 25 de Mayo", "mixed"],
  ["Parque Juan de Garay", "mixed"],
  ["Reserva Ecológica Ciudad Universitaria UNL", "mixed"],
  ["Ciudad Universitaria UNL", "venue"],
  ["Dique II Puerto Santa Fe", "mixed"],
  ["Salta 2951", "address"],
  ["San Martín 2020", "address"],
  ["Bulevar Gálvez 1150", "address"],
]

const api = process.env.RADAR_API_URL ?? "http://localhost:4000"
const token = process.env.RADAR_PLACES_TOKEN
if (!token) {
  console.error("Set RADAR_PLACES_TOKEN for an existing Radar account. The backend needs a free Geoapify key.")
  process.exit(1)
}

const references = process.argv[2] ? JSON.parse(await readFile(process.argv[2], "utf8")) : {}
const radians = (degrees) => (degrees * Math.PI) / 180

function distanceMeters(reference, candidate) {
  const dLat = radians(candidate.latitude - reference.latitude)
  const dLon = radians(candidate.longitude - reference.longitude)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(reference.latitude)) * Math.cos(radians(candidate.latitude)) * Math.sin(dLon / 2) ** 2
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a))))
}

const totals = { queries: locations.length, single: 0, ambiguous: 0, empty: 0, errors: 0 }
console.log(JSON.stringify({ evaluatedAt: new Date().toISOString(), city: "Santa Fe", total: locations.length }))
for (const [address, kind] of locations) {
  const query = new URLSearchParams({ address, city: "Santa Fe", province: "Santa Fe", countryCode: "AR" })
  if (kind !== "mixed") query.set("kind", kind)
  try {
    const response = await fetch(new URL(`/api/places/search?${query}`, api), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    })
    if (!response.ok) {
      totals.errors++
      console.log(JSON.stringify({ address, kind, httpStatus: response.status }))
      if ([401, 429, 503].includes(response.status)) break
    } else {
      const { status, results } = await response.json()
      const places = results.filter((item) => item.geocodingProvider === "geoapify")
      if (places.length !== results.length) throw new Error("Disable the Georef fallback for this evaluation.")
      totals[places.length === 0 ? "empty" : places.length === 1 ? "single" : "ambiguous"]++
      const reference = references[address]
      console.log(
        JSON.stringify({
          address,
          kind,
          status,
          reference: reference ?? null,
          results: places.map((place) => ({
            ...place,
            distanceMeters: reference ? distanceMeters(reference, place) : null,
          })),
        })
      )
    }
  } catch (error) {
    totals.errors++
    console.log(JSON.stringify({ address, kind, error: error.name }))
  }
  await new Promise((resolve) => setTimeout(resolve, 500))
}
console.log(JSON.stringify(totals))
process.exitCode = totals.errors > 0 ? 1 : 0
