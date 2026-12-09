export interface PlaceSearch {
  address: string
  city: string
  province: string
  countryCode?: string
  venueName?: string
  kind?: "address" | "venue"
}

export interface PlaceCoordinates {
  latitude: number
  longitude: number
}

export interface GeocodedPlace {
  placeId: string
  geocodingProvider: string
  location: string
  venueName?: string
  city: string
  province: string
  countryCode: string
  timezone: string
  latitude: number
  longitude: number
  match?: { resultType?: string; confidence?: number; buildingConfidence?: number; street?: string; houseNumber?: string; matchType?: string }
  precision: "approximate" | "exact"
}

export interface GeocodingProvider {
  readonly name: string
  search(_query: PlaceSearch): Promise<GeocodedPlace[]>
  autocomplete?(_query: PlaceSearch): Promise<GeocodedPlace[]>
  reverse?(_coordinates: PlaceCoordinates): Promise<GeocodedPlace | undefined>
  resolve(_placeId: string): Promise<GeocodedPlace | undefined>
}
