import { getData } from "country-list"

export type CountryOption = {
  code: string
  name: string
}

const COUNTRY_NAME_OVERRIDES: Record<string, string> = {
  AE: "United Arab Emirates",
  BO: "Bolivia",
  BS: "Bahamas",
  CD: "DR Congo",
  CG: "Congo",
  DO: "Dominican Republic",
  FK: "Falkland Islands",
  FM: "Micronesia",
  FO: "Faroe Islands",
  GB: "United Kingdom",
  GM: "Gambia",
  IR: "Iran",
  KP: "North Korea",
  KR: "South Korea",
  LA: "Laos",
  MD: "Moldova",
  NL: "Netherlands",
  NE: "Niger",
  PH: "Philippines",
  RU: "Russia",
  SD: "Sudan",
  SY: "Syria",
  TW: "Taiwan",
  US: "United States",
  VA: "Vatican City",
  VE: "Venezuela",
}

/**
 * Countries no store ships to: no destination list offers them and checkout
 * refuses them. A store's `shipping.blockedCountries` setting may add to this
 * list, never remove from it. Fixed since #115 ("harden product pricing and
 * shipping zones"); the code records no reason per country.
 */
export const LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES = [
  "AF",
  "BY",
  "CU",
  "ER",
  "HT",
  "IR",
  "KP",
  "RU",
  "SD",
  "SS",
  "SY",
  "TM",
  "UA",
  "YE",
] as const

const LOCKED_BLOCKED_SHIPPING_COUNTRY_CODE_SET = new Set<string>(
  LOCKED_BLOCKED_SHIPPING_COUNTRY_CODES
)

const ALL_COUNTRIES: CountryOption[] = getData()
  .map((country) => ({
    code: country.code,
    name: COUNTRY_NAME_OVERRIDES[country.code] ?? country.name,
  }))
  .sort((a, b) => a.name.localeCompare(b.name))

/** Whether `code` is an ISO 3166-1 alpha-2 country code (uppercase). */
export function isCountryCode(code: string): boolean {
  return ALL_COUNTRIES.some((country) => country.code === code)
}

/**
 * Every country except the locked ones. Documents from other apps (shipping
 * settings, shopper presets) are read against this list, so a store's own
 * extra blocked countries never make another app's data unreadable.
 */
export const SHIPPING_COUNTRIES: CountryOption[] = ALL_COUNTRIES.filter(
  (country) => !LOCKED_BLOCKED_SHIPPING_COUNTRY_CODE_SET.has(country.code)
)

/**
 * The destinations a store offers: `SHIPPING_COUNTRIES` without the store's
 * blocked countries (`config.shipping.blockedCountries`).
 */
export function shippingCountriesExcept(
  blockedCountries: readonly string[]
): CountryOption[] {
  if (blockedCountries.length === 0) return SHIPPING_COUNTRIES
  const blocked = new Set(blockedCountries)
  return SHIPPING_COUNTRIES.filter((country) => !blocked.has(country.code))
}
