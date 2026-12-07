export interface PlaceSearch {
  address: string
  city: string
  province: string
}

export interface GeocodedPlace {
  placeId: string
  geocodingProvider: string
  location: string
  city: string
  province: string
  countryCode: string
  timezone: string
  latitude: number
  longitude: number
  precision: "approximate" | "exact"
}

export interface GeocodingProvider {
  readonly name: string
  search(_query: PlaceSearch): Promise<GeocodedPlace[]>
  resolve(_placeId: string): Promise<GeocodedPlace | undefined>
}
