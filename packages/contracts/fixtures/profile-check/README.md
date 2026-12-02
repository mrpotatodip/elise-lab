# Profile check fixtures

Ledgers with the result each side must give. Each file holds the Profile asked for, the three files the agent wrote (`files.ledger`, `files.metadata`, `files.findings`, as JSON) and two expectations:

- `engine`: what `checkRunnerProfile` in `apps/elise-engine-api` returns (`met`, `lesser` with its profile, or `unmet`).
- `runner`: whether the Runner's typed reader (`apps/elise-runner-cli/core/src/ledger.rs`) accepts the ledger (`accepted`) or refuses it by naming a unit (`refused`, with `refusedUnit`).

The engine's vitest and the Runner's parity test (`core/tests/ledger_parity.rs`) read every file here, so a rule changed on one side and not the other fails a test. Decision: `docs/adr/0022-verifier-adds-a-check.md`.

The ledgers are made up: no real code, path or name. They test the Profile rules, not the skill's validator, so their unit IDs are not canonical.
