// Generates the shop template: a standalone storefront project made from the
// shop template source (templates/shop), with templates/shop/standalone on
// top. See template_project.ts for what it writes.
//
// Usage: bun scripts/templates/create_shop.ts <output directory>
import { runCreate, SHOP } from "./template_project"

runCreate(SHOP)
