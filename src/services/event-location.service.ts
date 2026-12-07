import type { EventLocationAttributes } from "../interfaces/event.interface"
import type { EventLocationWrite } from "../schemas/event-location.schema"
import { resolvePlace } from "./geocoding/geocoding.service"

export async function prepareEventLocation(change: EventLocationWrite): Promise<EventLocationAttributes> {
  if (change.locationSource === "geocoded") {
    const place = await resolvePlace(change.placeId)
    return {
      location: place.location,
      latitude: place.latitude,
      longitude: place.longitude,
      city: place.city,
      province: place.province,
      countryCode: place.countryCode,
      timezone: place.timezone,
      placeId: place.placeId,
      geocodingProvider: place.geocodingProvider,
      locationSource: "geocoded",
    }
  }

  const { location, latitude, longitude, locationSource } = change
  return {
    location,
    latitude,
    longitude,
    locationSource,
    city: locationSource === "manual" ? change.city : null,
    province: locationSource === "manual" ? change.province : null,
    countryCode: locationSource === "manual" ? change.countryCode : null,
    timezone: locationSource === "manual" ? change.timezone : null,
    placeId: null,
    geocodingProvider: null,
  }
}
