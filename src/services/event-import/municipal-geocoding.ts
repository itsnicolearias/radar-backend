import { setTimeout as delay } from "node:timers/promises"
import { config } from "../../config/config"
import type { SourceEvent } from "../../interfaces/event-source-adapter.interface"
import { geocodingFailure } from "../geocoding/geocoding-error"
import { searchPlaces } from "../geocoding/geocoding.service"
import { pickMunicipalPlace, type MunicipalGeocoding } from "./municipal-place"

export function municipalGeocoder() {
  const interval = Math.max(Math.ceil(1000 / config.geocodingRequestsPerSecond),
    config.georefEnabled ? Math.ceil(60_000 / config.georefRequestsPerMinute) : 0)
  let nextLookup = 0
  return async (event: SourceEvent): Promise<MunicipalGeocoding> => {
    const { venue } = event
    const address = event.address?.trim()
      .replace(/^av\.?\s+/i, "Avenida ")
      .replace(/^bv(?:ar)?\.?\s+/i, "Boulevard ")
    if (!address && !venue) return { status: "skipped" }
    const queries = address && venue ? [{ address }, { address, venueName: venue }]
      : [{ address: address || venue!, kind: address ? undefined : "venue" as const }]
    let result: MunicipalGeocoding = { status: "not_found" }
    for (const [index, query] of queries.entries()) {
      const hasAlternative = index < queries.length - 1
      for (let attempt = 0; attempt < (hasAlternative ? 1 : 2); attempt++) {
        const remaining = nextLookup - Date.now()
        if (remaining > 0) await delay(remaining)
        nextLookup = Date.now() + interval
        try {
          const { results } = await searchPlaces({ ...query, city: "Santa Fe", province: "Santa Fe", countryCode: "AR" }, { preserveFailure: true })
          const selection = pickMunicipalPlace(event, results)
          if (selection.status === "success") return selection
          if (selection.status === "ambiguous") result = selection
          break
        } catch (error) {
          const failure = geocodingFailure(error)
          const transient = failure.reason === "timeout" || failure.reason === "network_or_response" ||
            (failure.reason === "provider_http" && (failure.httpStatus ?? 0) >= 500)
          if (!transient) return { status: "error", failure }
          if (result.status !== "ambiguous") result = { status: "error", failure }
          if (hasAlternative || attempt === 1) break
          await delay(500)
        }
      }
    }
    return result
  }
}
