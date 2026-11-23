---
name: shortest-path-refactor-first
description: "core-commerce restructure — finish the refactor by the shortest path, no extra test-writing, shrink the code"
metadata:
  node_type: memory
  type: feedback
  originSessionId: f00d5dc8-5d9e-4143-84c8-93a84df6262a
  modified: 2026-11-23T22:00:32.044Z
---

For the core-commerce restructure, move and split the code first and test afterwards. Do not write new characterisation tests before each step, do not import test suites or fixtures from elsewhere, and do not add anything that grows the codebase.

**Why:** On 2026-11-22, after I recommended spending 3–5 days borrowing tests from the other refactor (`conduit-refactor`), the user said: "i need the shortest path to get this complete refactor done, and we should reduce the code base not increase it. so that means holding off on doing unecessary extra tests. just the code refactored and then test later."

**How to apply:** Each step is gated only by the checks that already exist (typecheck, the existing unit and browser tests, cycle/boundary/API-snapshot checks, builds), plus a manual order run at checkpoints. Keep steps as pure moves and splits so those checks stay meaningful. Defer bug fixes and new behaviour that are not needed for the refactor unless they repair something I broke. Nothing is to be borrowed from `conduit-refactor`. My interpretation, not stated by the user: tests already written stay; a bug found on the way is listed, not fixed, unless trivial. See [[core-commerce-repo-goal]].

Follow-up the same day. The user wants it done in one week ("the 2 weeks is too long"). Their answers to my three asks: "1. yes to trimmed scope. 2. permission to make reversible calls 3. No don't run in parallel then. you log the bugs. You make the call and only stop me for critical checks." So: one agent track at a time (no parallel agents, to limit usage); I decide anything reversible myself and log it; bugs are logged, not fixed; stop the user only for critical checks (money-path behaviour, anything irreversible). Trimmed scope for the week: core fully split; logic out of `ui` and app `lib`; checkout and orders screens thinned (smaller screens deferred); minimal schema reset; only the settings a template needs; curated exports and a built core consumed inside the repo (registry publishing deferred); the shop template with AGENTS.md only (sell template deferred); earlier approved behaviour fixes deferred until after. Order runs on a local relay at two checkpoints: after the core split and after app logic moves into core.

Models and effort (discussed 2026-11-22; the user asked "what level of fable should we use? medium/high/xhigh and what level of opus?" and kept the session on Fable 5.2). My recommendation, which the user did not object to but has not explicitly ordered: main session and review on Fable at high; Fable at xhigh for storage, order/payment/stock code, `commerce.ts`, checkout and orders screens, and the sign-in reshape; Opus 5.5 at high for mechanical moves and clean splits as sub-tasks, medium for docs and import-path updates, always reviewed by the main session. Effort levels for sub-tasks need the user's explicit instruction in the session before being set.

Explicit instruction, 2026-11-23 (first message of the VM session, main session on Fable 5.2 at high), verbatim: "Use Opus 5.5 at high for mechanical steps as sub-tasks and review them yourself. Switch to xhigh for the storage, payment, checkout and sign-in steps." This settles the sub-task question above: mechanical moves and splits go to Opus 5.5 sub-agents at high effort, one at a time, and the main session reviews each before committing. My interpretation of "switch to xhigh": the main session cannot change its own effort level, so storage, payment, checkout and sign-in work is run as Fable sub-tasks at xhigh (or by the main session after the user raises its effort), still reviewed by the main session. See [[vm-workspace]].

Superseded later on 2026-11-23: Fable credits ran low, so the user moved the main session to Opus 5.5 at high and said to continue "and use opus or other models but not fable". The user then said Fable has 1% usage left until Thursday 2026-11-26 at 10pm. So, until at least then: never use Fable for anything (main session or sub-tasks); pass `model: "opus"` explicitly on every Agent call; sub-tasks run on Opus, at high for mechanical work and xhigh for money, payment, order and inbox paths.
