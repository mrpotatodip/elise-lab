# Cross-check citation fixtures

One rule both sides apply: a verdict other than `unverified` with no citation is stored as `unverified` (ADR 0038). Each case holds the `verdict` the agent gave, whether it `cites` a file in a Repo of the Project (the cited file is one that exists), and the verdict that is `stored`.

The engine's route test (`apps/elise-engine-api/src/modules/cross-check/__tests__/cross-check-routes.test.ts`) and the Runner's test (`core/src/scan/cross_check.rs`) read every case. Only the Runner checks that a cited path stays inside the Repo and that the file exists: its own tests cover that.
