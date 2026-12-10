import type { EventLocationAttributes } from "../interfaces/event.interface"
import type { EventLocationWrite } from "../schemas/event-location.schema"
import { conflict, validationError } from "../utils/errors"
import { resolvePlace } from "./geocoding/geocoding.service"

export async function prepareEventLocation(change: EventLocationWrite): Promise<EventLocationAttributes> {
  if (change.locationSource === "geocoded") {
    if (change.placeId.startsWith("geoapify:") && !change.confirmedCoordinates) {
      throw validationError("Confirm the coordinates returned by the place selector")
    }
    const place = await resolvePlace(change.placeId)
    const confirmed = change.confirmedCoordinates
    if (
      confirmed &&
      (confirmed.latitude.toFixed(7) !== place.latitude.toFixed(7) ||
        confirmed.longitude.toFixed(7) !== place.longitude.toFixed(7))
    ) {
      throw conflict("The place coordinates changed. Resolve the place and confirm again")
    }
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
    countryCode: locationSource === "manual" ? change.countryCode ?? null : null,
    timezone: locationSource === "manual" ? change.timezone : null,
    placeId: null,
    geocodingProvider: null,
  }
}
