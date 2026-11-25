// Generates the seller template: a standalone seller app project made from
// the seller template source (templates/sell), with templates/sell/standalone
// on top. See template_project.ts for what it writes.
//
// Usage: bun scripts/templates/create_sell.ts <output directory>
import { runCreate, SELL } from "./template_project"

runCreate(SELL)
