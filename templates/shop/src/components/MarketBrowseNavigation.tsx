import {
  config,
  getDefaultCatalogSource,
  type ProductCatalogSourceMode,
} from "@conduit-markets/core"
import { Link } from "@tanstack/react-router"
import { LayoutGrid, Store, type LucideIcon } from "lucide-react"
import { SegmentedControl, SegmentedControlItem } from "@conduit-markets/ui"

const MARKET_SOURCE_OPTIONS: ProductCatalogSourceMode[] = [
  "combined",
  "following",
  "curated",
]

/**
 * The product source named in a page address, when it is one. "conduit", the
 * earlier name of "curated", still opens the curated list.
 */
export function parseMarketSource(
  raw: unknown
): ProductCatalogSourceMode | undefined {
  const source = raw === "conduit" ? "curated" : raw
  return MARKET_SOURCE_OPTIONS.includes(source as ProductCatalogSourceMode)
    ? (source as ProductCatalogSourceMode)
    : undefined
}

// A function: the store name comes from configuration, which is not
// available while modules are imported.
function getMarketSourceLabel(option: ProductCatalogSourceMode): string {
  const labels: Record<ProductCatalogSourceMode, string> = {
    combined: `Following + ${config.app.name}`,
    following: "Following",
    curated: config.app.name,
  }
  return labels[option]
}

type MarketBrowseSection = "products" | "merchants"

const MARKET_BROWSE_SECTIONS: {
  id: MarketBrowseSection
  to: "/products" | "/merchants"
  label: string
  icon: LucideIcon
}[] = [
  { id: "products", to: "/products", label: "Products", icon: LayoutGrid },
  { id: "merchants", to: "/merchants", label: "Merchants", icon: Store },
]

export function MarketBrowseNavigation({
  active,
  source,
  connected,
  onSelectSource,
}: {
  active: MarketBrowseSection
  source: ProductCatalogSourceMode
  connected: boolean
  onSelectSource: (source: ProductCatalogSourceMode) => void
}) {
  const sectionSearch = source === getDefaultCatalogSource() ? {} : { source }

  return (
    <section className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <SegmentedControl asChild>
        <nav aria-label="Market browse">
          {MARKET_BROWSE_SECTIONS.map(({ id, to, label, icon: Icon }) => (
            <SegmentedControlItem key={id} asChild selected={active === id}>
              <Link
                to={to}
                search={sectionSearch}
                aria-current={active === id ? "page" : undefined}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </Link>
            </SegmentedControlItem>
          ))}
        </nav>
      </SegmentedControl>

      {connected && (
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="shrink-0 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Perspective
          </div>
          <SegmentedControl role="group" aria-label="Market perspective">
            {MARKET_SOURCE_OPTIONS.map((option) => {
              const selected = source === option
              return (
                <SegmentedControlItem
                  key={option}
                  selected={selected}
                  aria-pressed={selected}
                  onClick={() => onSelectSource(option)}
                >
                  {getMarketSourceLabel(option)}
                </SegmentedControlItem>
              )
            })}
          </SegmentedControl>
        </div>
      )}
    </section>
  )
}
