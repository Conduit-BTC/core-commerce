The first release of the commerce demo: a shop and its seller app, made from the core-commerce templates on `@conduit-markets/core` 0.1.0, for designing and testing the buyer and seller experience on your own machine.

## Modes
- **Test mode** (`bun run dev`; shop http://localhost:3000, seller app http://localhost:3001). No money moves, and a test payment can never finish: the seller confirms an order as paid by hand. Fill the store with `bun run demo:seed`.
- **Live mode** (`bun run dev:live`; shop http://localhost:5173, seller app http://localhost:5174). Real Lightning payments of a few sats, with a red LIVE badge in both apps. Fill the store with `bun run demo:seed:live`: a 21-sat sticker, a 5-cent pin and 2 sats shipping. You enter your Lightning address and wallet connection only in the apps' own screens.
- **In both modes**, every order, listing and profile stays on a relay on your machine and never goes to a public relay. Each mode has its own relay, store and browser data.

## What's included
- `bun run setup` installs both apps and creates throwaway demo keys for this machine.
- `bun run check` typechecks and builds both apps.
- `bun run demo:reset` starts over; it refuses to run while a demo relay is still running.
- `CHECKOUT-PATHS.md` lists every checkout and payment path, how to reach each one, and which mode can show it.
- `AGENTS.md` and `CLAUDE.md` are the rules for AI assistants. An assistant may change layout, step order, wording, forms, and error and empty states on the cart, checkout and order screens. It must not change core, how orders and payments are built or sent, prices, shipping, payment status or the protocol.
- Live editing under Bun keeps working after config edits and rename-style saves (Claude Code's edits, `git switch`, `git stash`).
- The dev terminal hides wallet connection strings and secret keys.

## Requirements
macOS, Linux or WSL; Bun 1.3.5 or newer; git. See the README to get started, including a ready-made prompt for Claude Code.

## Known limits
- In test mode, an invoice from the seller is fake: the shop can't pay or report it. Use live mode for the payment screens.
- The seller app confirms payments automatically only for invoices created with its own connected receiving wallet. Pay-now orders are confirmed by hand.
- On a relay on your machine, a public zap's receipt never arrives. Those orders finish through the wallet's payment proof or the buyer's report, then the seller confirms.
