# Decisions log

Reversible calls made without asking the owner, newest last. The owner
reviews this afterwards.

| Date       | Decision                                                                                                                 | Why                                                                           | How to undo                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| 2026-11-22 | Seven existing lint errors in core were marked with ignore comments, not fixed                                           | One real fix would change behaviour                                           | Remove the comments and fix                       |
| 2026-11-22 | Old import subpaths kept as aliases in core's `package.json`                                                             | Nothing outside core had to change during moves                               | Delete the aliases when the exports are curated   |
| 2026-11-22 | The wallet's raw success value is still stored in the buyer's local record even when it is not a valid payment secret    | Existing logic uses it to know the order is paid                              | Store a flag instead, with the "paid" tightening  |
| 2026-11-22 | The stock panel's wording was corrected; its behaviour was not changed                                                   | Behaviour belongs to the order-of-steps setting                               | n/a                                               |
| 2026-11-22 | Automatic inbox setup lists both app relays                                                                              | Both are flagged as inbox relays in config                                    | One-line filter in `defaultPrivateInboxRelayUrls` |
| 2026-11-22 | Automatic inbox setup builds its own one-event review instead of using the Network settings reviewer                     | The reviewer would force a second signature for a relay list nobody asked for | Add a small reviewer to the account-network code  |
| 2026-11-22 | First-party apps keep their existing relay set; `VITE_DEFAULT_RELAY_URL` overrides the default relay                     | The owner said to keep the two app relays, zap relays and the Clave relay     | n/a                                               |
| 2026-11-22 | The relay-map console banner was kept                                                                                    | Removing it is a behaviour change                                             | Delete it                                         |
| 2026-11-22 | The function that records an event as verified is exported from one kernel file, guarded by a test and a blocked subpath | The worker pool now lives in another folder                                   | n/a                                               |
