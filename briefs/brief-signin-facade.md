# Sign-in facade with mkstack's hook names (owner ruling option (a))

Work in `/home/exedev/github/conduit/core-commerce-analysis/core-commerce`
on the branch `signin-facade` (checked out, cut from `sell-template` at
`189fb1d0`). You never commit, push, stash, reset or switch branches; never
start dev servers or relays; never spawn agents; never run `api:update`
(list root names you add; I run it); never download or run packages that
are not installed (mkstack's code is NOT available here; do not fetch it).
`docs/architecture/` is mine: do not edit it.

## Ruling (owner, 2026-11-24)

"Sign-in: option (a): a thin facade with mkstack's hook names over the
single stored session. No list of logins, no account switcher, nothing new
stored." Context in `docs/architecture/decisions-log.md` (rows on sign-in)
and `handoff.md` ("Open questions").

mkstack's shape (from earlier reading of its app code; it uses
`@nostrify/react/login`): `useCurrentUser()` returns `{ user, metadata }`
where `user` is `{ pubkey, signer }` or `undefined`; `useLoginActions()`
returns `{ nsec(nsec), bunker(uri), extension(), logout() }`. The point is
that a coding assistant that knows mkstack finds the same names here.

## Build

1. Read `packages/core/src/react/AuthContext.tsx` (the provider and
   `useAuth`), `ConduitSessionContext.tsx`, the signers in
   `platform-web/signers/`, and how both apps sign in today (grep
   `useAuth(` in `apps/`).
2. Add `packages/core/src/react/login.ts` (or similar) with
   `useCurrentUser()` and `useLoginActions()`, implemented **only** by
   calling what `useAuth` / the session context already expose. No new
   state, no new storage, no new effects, no change to `AuthContext.tsx`
   behaviour. Map each mkstack action to the existing sign-in method
   (extension = NIP-07, bunker = NIP-46 remote signer, nsec = local key, if
   the provider supports each; if one is not supported today, leave it out
   and say so rather than building it). `metadata` comes from the existing
   profile hook for the current pubkey, if one exists; otherwise omit it
   and say so. The `signer` must be whatever the session already uses to
   sign (an object with the methods it already has; do not invent a
   NIP-07-shaped wrapper unless trivial and exact).
3. Export them where the other React hooks are exported (the root or the
   `react` entry point, follow what exists). Document each with a short
   comment saying it is a facade over `useAuth`.
4. Use them in **no** app screen unless a one-line swap is exact (the apps
   are not to change behaviour); this is for template authors.
5. Both templates' `AGENTS.md` (`templates/shop`, `templates/sell`): a
   short "Sign-in" section: the two hooks (what they return, an example),
   that `useAuth` remains for everything else, that there is one signed-in
   account at a time and nothing else is stored, and the rule that sign-in
   secrets (nsec, bunker URIs) are never logged or written anywhere.
6. Tests: a unit/scenario test that the facade returns what `useAuth`
   returns (pubkey, signed-out undefined) and that each action calls the
   matching existing method (use the repo's existing React/provider test
   setup if there is one; otherwise test the mapping functions directly).

## Checks (repo root)

```
/home/exedev/core-commerce-tools/gate.sh fast
bun run template:check
bunx eslint <touched files>; bunx prettier --check <touched files>
```

Gate green except the expected `api` difference from the names you add;
boundaries not above 310.

## Report

The hooks' signatures and how each maps to the existing provider; what was
left out and why; root names added; files and line counts; tests; gate and
template:check tails; anything unsure.
