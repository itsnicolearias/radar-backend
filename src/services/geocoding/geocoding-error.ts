import Boom from "@hapi/boom"

export interface GeocodingFailure {
  reason: "configuration" | "credit_or_rate_limit" | "quota_unavailable" | "provider_http" | "timeout" | "network_or_response"
  provider?: string
  httpStatus?: number
}

export function geocodingFailure(error: unknown): GeocodingFailure {
  if (Boom.isBoom(error) && error.data?.geocoding) return error.data.geocoding as GeocodingFailure
  const status = Boom.isBoom(error) ? error.output.statusCode : undefined
  if (status === 429) return { reason: "credit_or_rate_limit" }
  if (status === 504) return { reason: "timeout" }
  if (status === 503) return { reason: "configuration" }
  return { reason: "network_or_response" }
}
