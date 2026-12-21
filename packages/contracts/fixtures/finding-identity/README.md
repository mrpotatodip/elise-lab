# Finding identity fixtures

One rule both sides apply (ADR 0040): two Findings are one when the class, the file and the function match; outside a function the squashed quoted text matches too. `classes` is the closed list of classes. Each case gives the agent's `answer` (the file is the sink's file, `src/a.ts`, whose text is `fileText`), the identity the Runner `sent` (null when it refuses the answer), the match `key` the engine builds from what was sent, and the `code` text the engine keeps beside it.

The Runner's test (`core/src/scan/identity.rs`, against `identity_of`) and the engine's tests (`apps/elise-engine-api/src/modules/scan-records/__tests__/finding-identity-fixtures.test.ts`, against `fullFindingRowOf` and `FINDING_CLASS_VALUES`) read every case.
