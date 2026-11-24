# Isolated read browser tests

Install dependencies and the disposable Chromium distribution once:

```sh
bun install
bunx playwright install chromium
```

Run the same scenarios unattended or in a visible test browser:

```sh
bun run test:browser
bun run test:browser:headed
```

For interactive debugging, run `bun run test:browser:headed --debug`.
The Playwright configuration starts a dedicated Vite test app on
`http://127.0.0.1:4318` and stops its server when the run ends. An existing server
on that port causes a failure rather than reuse. Each test receives a fresh
non-persistent browser context. No installed extension, normal Chrome profile,
wallet, account login, or production session is used.

Page HTTP requests may reach only the dedicated loopback origin. All browser
WebSocket connections are intercepted and closed, and service workers are blocked.
The Vite app ignores dotenv files and does not expose ordinary `VITE_*` environment
variables.
These are page-traffic controls, not a machine-wide network firewall.

This is a local integration test app, not the complete Shop/Merchant route UI.
It does not cover live relay transport, payment flows or provider settlement.

On failure, Playwright retains synthetic screenshots and traces under the ignored
`test-results/browser/` directory. Open a trace with
`bunx playwright show-trace <path-to-trace.zip>`. Never point this configuration at
production, load real identities or seed funded browser storage into it.

Local harness typecheck: `bun node_modules/@typescript/native/bin/tsc -p tests/browser/tsconfig.json`.
The `.pw.ts` suffix keeps Playwright cases out of Bun's ordinary unit-test discovery.

Public feed scenarios use the `public-feeds.html` test page. They invoke the shared production read
owners (and profile React Query hooks) with disposable signed fixtures and real
WebSocket transport intercepted entirely in process. No server connection is
made. Each case attaches content-free destination counts. The exact Vite loopback
socket is closed and counted separately from relay destinations; query tokens
are not retained in diagnostic URLs, and traces are disabled for these cases.

Product cases cover browse/refresh/increased-limit reads, ranked hydration,
family/deletion support, profile/follow/search reads, partial/total outages and
rate limiting with 105 advertised sources. Unscoped payment/exact controls
still contact their advertised sources, establishing that feed policy is not a
global relay cap. These are API/hook journeys, not
full production-route or live-network qualification.
