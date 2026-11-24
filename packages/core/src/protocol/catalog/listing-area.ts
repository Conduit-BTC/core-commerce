import { SHIPPING_COUNTRIES } from "../shipping/countries"
import { US_LISTING_AREA_STATES } from "./us-listing-area-states"

export type PlaceRow = [
  id: number,
  name: string,
  county: string,
  region: string,
  latitude: number,
  longitude: number,
  population: number,
]

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"

export function isAcceptedListingAreaCountry(code: string): boolean {
  return SHIPPING_COUNTRIES.some((country) => country.code === code)
}

export function isAcceptedUSListingAreaState(code: string): boolean {
  return US_LISTING_AREA_STATES.some((state) => state.code === code)
}

export function formatListingPlace(
  row: PlaceRow,
  countryName: string,
  separator = " · "
): string {
  return [row[1], row[2], row[3], countryName].filter(Boolean).join(separator)
}

export function geohashForListingArea(
  latitude: number,
  longitude: number
): string {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new Error("Place coordinates are invalid")
  }
  const lat = [-90, 90]
  const lon = [-180, 180]
  let bits = 0
  let value = 0
  let result = ""
  while (result.length < 4) {
    const range = bits % 2 === 0 ? lon : lat
    const midpoint = (range[0] + range[1]) / 2
    const coordinate = bits % 2 === 0 ? longitude : latitude
    value = (value << 1) | (coordinate >= midpoint ? 1 : 0)
    if (coordinate >= midpoint) range[0] = midpoint
    else range[1] = midpoint
    bits += 1
    if (bits % 5 === 0) {
      result += BASE32[value]
      value = 0
    }
  }
  return result
}
