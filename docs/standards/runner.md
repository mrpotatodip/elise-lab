# Runner

**Covers:** the Rust code in `apps/elise-runner-cli` (`core`, `cli`, `src-tauri`).

**Doesn't cover:** the Runner's page in `apps/elise-runner-cli/src/` (General), or the Skill's own scripts.

**Reference module:** `core/src/ledger.rs`.

| # | Section |
|---|---|
| 1 | [Runner: What the agent writes](#1-runner-what-the-agent-writes) |
| 2 | [Runner: Tests](#2-runner-tests) |
| 3 | [Runner: Crate boundaries](#3-runner-crate-boundaries) |

---

## 1. Runner: What the agent writes

**1.1 `[House]` Parse a model-written file into types where it enters.** A file the agent writes and the Runner acts on is read into structs and enums that refuse unknown fields and wrong shapes, before it is merged or passed on. A refusal names the item and the problem.

**1.2 `[House]` The app decides, a prompt only asks.** A rule a Scan depends on is held in code: the Runner clears, refuses or reassigns. A prompt sentence may state the rule too, and is never its only guard (`docs/adr/0022-verifier-adds-a-check.md`).

**1.3 `[House]` Paid work survives a bad file.** When one item is refused, the rest is kept and the refused one is retried or deferred with a reason while money lasts.

## 2. Runner: Tests

**2.1 `[House]` Test a reader with the wrong shapes a model writes.** The stub agent writes what it is told, so a change to a reader or a prompt comes with a case for the bad input it guards against, taken from a real Scan where there is one.

**2.2 `[House]` A rule the engine and the Runner both read has one set of fixtures** in `packages/contracts/fixtures/`, and both sides test against all of them.

## 3. Runner: Crate boundaries

**3.1 `[House]` Behaviour lives in `core`.** `cli` and `src-tauri` parse input, call the core and show its events. A Scan behaves the same from either.
