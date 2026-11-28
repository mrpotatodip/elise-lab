# Demo fixture

The one stored Scan every Demo Repo is copied from. The data here is made up until the real Scan replaces it (ticket #526).
To change the demo, replace the three JSON files and run `pnpm check:apps`. Their shape is `DemoFixtureSchema` (`../schemas`).
An Account that already holds a Demo Repo keeps its copy until an admin removes it and the demo is opened again.

## `demo.json`

- `app`: `slug` (lowercase letters, digits and dashes; the Demo Repo's address is `https://github.com/elise.demo/<slug>`, which no GitHub account can own), and `name`, `url`, `authors`, `license`, `licenseUrl`, which the demo page credits.
- `scan`: `commitSha`, `branch`, `profile`, `model`, `effort`, `maxBudgetUsd`, `startedAt`, `finishedAt`, and `usage` (the shape of a Scan's `usage`, or `null`).
- `candidateFindings`: the Trace's last candidate count.
- `trace`: the entries of `GET /scans/:scanId/trace` without their `id`: `label`, `phase`, `startedAt`, `endedAt`, `count`. Labels only (ADR 0009).
- `foundAt`: for each Finding, by its `fingerprint` in `findings.json`, the time a Replay shows it as a Live finding. It becomes the Finding's `createdAt`. A Finding with no entry appears at `finishedAt`.

## `findings.json`

The agent's own `findings.json`. It is stored as the Scan's file, and its records become the Scan's Findings.

## `files.json`

File name to file text: `REPORT.md` and any other of the Scan's report files except `findings.json`.

All times are ISO 8601 in UTC, between `startedAt` and `finishedAt`.
