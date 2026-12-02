/**
 * Config phase C4: the component kit (packages/ui) names nothing of Conduit's.
 * The values that differ between stores (onboarding link, wallet links,
 * checkout loading lines, theme key and names, media-server links) come from
 * the app's brand (<BrandProvider>, `brand` in shop.config.ts /
 * sell.config.ts); Conduit's are in its overlay (conduit/), with Conduit's
 * legal pages (conduit/common). Without a brand the kit is neutral.
 */
import { describe, expect, it } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { createElement, type ReactElement } from "react"
import { renderToString } from "react-dom/server"
import {
  BrandProvider,
  NEUTRAL_UI_BRAND,
  type UiBrand,
} from "../../ui/src/brand"
import { CheckoutPaymentProgress } from "../../ui/src/components/CheckoutPaymentProgress"
import { InvoicePayment } from "../../ui/src/components/InvoicePayment"
import { NoSignerSetupGuide } from "../../ui/src/components/SignerSwitch"
import { ThemeToggleButton } from "../../ui/src/components/ThemeToggleButton"
import {
  createThemeBootstrapScript,
  type ThemeStorageKeys,
} from "../../ui/src/theme/definitions"
import {
  readThemePreference,
  type ThemeStorage,
} from "../../ui/src/theme/runtime"
import { brand as conduitSellBrand } from "../../../conduit/sell/sell.config"
import { brand as templateSellBrand } from "../../../templates/sell/sell.config"
import { makeSignedBolt11Fixture } from "../../../tests/support/signed-bolt11-fixture"

const repo = join(import.meta.dir, "../../..")
const kit = join(repo, "packages/ui/src")

function kitFiles(dir: string = kit): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? kitFiles(join(dir, entry.name))
      : /\.(ts|tsx|css|json|svg|txt)$/.test(entry.name)
        ? [join(dir, entry.name)]
        : []
  )
}

// Code names that may contain "conduit": package names and identifiers.
const CODE_NAMES = [
  /@conduit-markets\/[a-z]+/g,
  /\b[Cc]onduit[A-Z]\w*/g,
  /\b\w*[a-z0-9]Conduit\w*/g,
  /\b\w*(?:CONDUIT_|_CONDUIT)\w*/g,
]

// Conduit's brand values that used to be written into the kit.
const MOVED_BRAND_VALUES = [
  "nstart.me",
  "Night Market",
  "Day Market",
  "account.nostr.build",
  "HODLing the door",
]

/** The kit's lines that name Conduit (host, wording, storage key) or one of its brand values. */
function brandMentions(): string[] {
  const hits: string[] = []
  for (const file of kitFiles()) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        let rest = line
        for (const pattern of CODE_NAMES) rest = rest.replace(pattern, "")
        if (
          /conduit/i.test(rest) ||
          MOVED_BRAND_VALUES.some((value) => line.includes(value))
        )
          hits.push(`${relative(repo, file)}:${index + 1}: ${line.trim()}`)
      })
  }
  return hits
}

function render(element: ReactElement, brand?: UiBrand): string {
  return renderToString(
    brand ? createElement(BrandProvider, { brand, children: element }) : element
  )
}

function renderInvoice(brand?: UiBrand): string {
  return render(
    createElement(InvoicePayment, {
      invoice: makeSignedBolt11Fixture({
        hrp: "lnbc1000n",
        createdAt: Math.floor(Date.now() / 1_000),
      }),
      expectedAmountSats: 100,
      preference: { currency: "BITCOIN", bitcoinUnit: "sats" },
      quote: null,
      guestSession: false,
      onBeforeInvoiceUse: () => true,
    }),
    brand
  )
}

// Conduit's values as they were written into the kit before C4.
const conduitBrandBefore: UiBrand = {
  onboardingUrl: "https://nstart.me",
  externalWalletLinks: ["cash-app"],
  checkoutLoadingLines: [
    "HODLing the door…",
    "Teaching ostriches to relay race…",
    "Tiny money. Big adventure.",
    "Somewhere, a banker just sighed.",
    "Proof of patience…",
    "Taking the secret warp pipe…",
    "Checking behind the waterfall…",
    "Rolling for initiative…",
    "Calibrating the flux capacitor…",
    "Resisting the urge to start another side quest…",
    "Politely asking the progress bar to progress…",
    "Doing computer things. Very important computer things.",
    "Consulting the council of rubber ducks…",
    "Giving the hamster a tiny espresso…",
    "Loading a better loading message…",
    "Teaching lightning some manners…",
    "Giving the internet’s plumbing a pep talk…",
    "Putting the fun in funds…",
  ],
  theme: {
    storageKey: "conduit:theme-preference",
    previousStorageKeys: [],
    darkLabel: "Night Market",
    lightLabel: "Day Market",
  },
  mediaFallbackLinks: {
    name: "nostr.build",
    homeUrl: "https://nostr.build/",
    serviceUrl: "https://blossom.nostr.build/",
    plansUrl: "https://account.nostr.build/plans",
    termsUrl: "https://account.nostr.build/tos",
    privacyUrl: "https://account.nostr.build/privacy",
  },
}

describe("the component kit", () => {
  it("names no Conduit host, wording, storage key or brand value in its source", () => {
    expect(brandMentions()).toEqual([])
  })

  it("renders neutral without a brand", () => {
    expect(render(createElement(NoSignerSetupGuide))).toBe("")
    const invoice = renderInvoice()
    expect(invoice).toContain("Open Lightning wallet")
    expect(invoice).not.toContain("Cash App")
    const progress = render(
      createElement(CheckoutPaymentProgress, { pausing: false })
    )
    expect(progress).toContain("Preparing your payment…")
    const toggle = render(createElement(ThemeToggleButton))
    expect(toggle).toContain("Appearance: System. Switch to Light")
    for (const html of [invoice, progress, toggle])
      expect(html).not.toMatch(/conduit/i)
  })

  it("shows a brand's values", () => {
    const guide = render(createElement(NoSignerSetupGuide), conduitBrandBefore)
    expect(guide).toContain('href="https://nstart.me"')
    expect(guide).toContain(">nstart.me</a>")
    expect(renderInvoice(conduitBrandBefore)).toContain("Pay with Cash App")
    const progress = render(
      createElement(CheckoutPaymentProgress, { pausing: false }),
      conduitBrandBefore
    )
    expect(
      conduitBrandBefore.checkoutLoadingLines.some((line) =>
        progress.includes(line)
      )
    ).toBe(true)
    expect(progress).not.toContain("Preparing your payment…")
    expect(
      render(createElement(ThemeToggleButton), conduitBrandBefore)
    ).toContain("Appearance: System. Switch to Day Market")
  })
})

describe("the brands the apps supply", () => {
  it("Conduit's overlay reproduces the values the kit had, the same in both apps", () => {
    expect(conduitSellBrand).toEqual(conduitBrandBefore)
    // conduit/shop/shop.config.ts imports a module only the made app has
    // (see tests/store-identity.test.ts), so its brand is compared as text.
    const brandBlock = (path: string) =>
      /^export const brand: UiBrand = \{\n[\s\S]*?^\}$/m.exec(
        readFileSync(join(repo, path), "utf8")
      )?.[0]
    expect(brandBlock("conduit/shop/shop.config.ts")).toBeDefined()
    expect(brandBlock("conduit/shop/shop.config.ts")).toBe(
      brandBlock("conduit/sell/sell.config.ts")
    )
  })

  it("the templates' brand is neutral", async () => {
    const { brand: templateShopBrand } =
      await import("../../../templates/shop/shop.config")
    for (const brand of [templateShopBrand, templateSellBrand]) {
      expect(brand).toEqual({
        ...NEUTRAL_UI_BRAND,
        theme: {
          ...NEUTRAL_UI_BRAND.theme,
          previousStorageKeys: ["conduit:theme-preference"],
        },
      })
    }
  })
})

/** localStorage stand-in that records writes. */
function memoryStorage(initial: Record<string, string>) {
  const values = new Map(Object.entries(initial))
  const storage: ThemeStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  }
  return { storage, values }
}

const templateKeys: ThemeStorageKeys = {
  storageKey: "theme-preference",
  previousStorageKeys: ["conduit:theme-preference"],
}

/** The theme the bootstrap script sets for this storage, before the page paints. */
function bootstrapTheme(
  keys: ThemeStorageKeys,
  stored: Record<string, string>
): string | null {
  let theme: string | null = null
  const window = {
    localStorage: memoryStorage(stored).storage,
    matchMedia: () => ({ matches: true }),
  }
  const document = {
    documentElement: {
      setAttribute: (_name: string, value: string) => void (theme = value),
      style: {},
    },
  }
  new Function("window", "document", createThemeBootstrapScript(keys))(
    window,
    document
  )
  return theme
}

describe("the theme key migration", () => {
  it("reads the previous key once and saves the choice under the brand's key", () => {
    const { storage, values } = memoryStorage({
      "conduit:theme-preference": "day-market",
    })
    expect(readThemePreference(storage, templateKeys)).toBe("day-market")
    expect(values.get("theme-preference")).toBe("day-market")
    // The brand's key decides from then on.
    values.set("theme-preference", "night-market")
    expect(readThemePreference(storage, templateKeys)).toBe("night-market")
  })

  it("prefers the brand's key and ignores an unusable previous value", () => {
    expect(
      readThemePreference(
        memoryStorage({
          "theme-preference": "system",
          "conduit:theme-preference": "day-market",
        }).storage,
        templateKeys
      )
    ).toBe("system")
    const { storage, values } = memoryStorage({
      "conduit:theme-preference": "sepia",
    })
    expect(readThemePreference(storage, templateKeys)).toBe("system")
    expect(values.has("theme-preference")).toBe(false)
  })

  it("is what the bootstrap script reads before the page paints", () => {
    expect(
      bootstrapTheme(templateKeys, {
        "conduit:theme-preference": "day-market",
      })
    ).toBe("day-market")
    expect(
      bootstrapTheme(templateKeys, {
        "theme-preference": "night-market",
        "conduit:theme-preference": "day-market",
      })
    ).toBe("night-market")
    // Conduit's apps keep their key: nothing to migrate.
    expect(
      bootstrapTheme(conduitBrandBefore.theme, {
        "conduit:theme-preference": "day-market",
      })
    ).toBe("day-market")
  })
})
