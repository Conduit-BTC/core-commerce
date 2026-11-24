# Real-payment run (2026-11-24)

- `../order-run/real-run.sh <label>` (repo root) starts the local relay and both
  apps with relay isolation on (Vite mock mode, every Nostr read and write to
  ws://127.0.0.1:7777) and real Lightning (`VITE_LIGHTNING_NETWORK=mainnet`).
- The owner reaches them from their own browser through an SSH tunnel:
  `ssh -N -L 5301:127.0.0.1:5301 -L 5302:127.0.0.1:5302 -L 7777:127.0.0.1:7777 <vm>.exe.xyz`
  (the loopback relay URL is what keeps the apps off public relays).
- Wallet connection strings are entered by the owner in their browser only.
- `unwrap.ts <events.jsonl> <keys-file>` decrypts the relay's gift wraps with the
  throwaway test keys (lines "role nsec npub"; the keys file lives in scratch,
  never in the repo).
- `unreached.ts` (repo root) lists source files no app or package entry
  reaches (runtime imports only; check type-only importers by hand).
