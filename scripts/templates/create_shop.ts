// Generates the shop template: a standalone storefront project made from the
// buyer app (apps/market), with templates/shop on top. See
// template_project.ts for what it writes.
//
// Usage: bun scripts/templates/create_shop.ts <output directory>
import { runCreate, SHOP } from "./template_project"

runCreate(SHOP)
