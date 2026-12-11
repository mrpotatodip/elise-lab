# Upstream source

This folder is a modified copy of `skills/security-audit` from the public repo [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill), MIT license. The license text is in `LICENSE` next to this file.

- Compared with: upstream commit `b76cf16` (2026-12-09, "Tests: use an empty git config file instead of os.devNull"). The earlier compare point was `c1c8a8c`.
- The exact commit our copy started from is unknown. Nobody recorded it. `b76cf16` is the commit we compared against, not a proven base.
- `skills-lock.json` is not the record for this folder. Its `security-audit` entry covers the copy in `.agents/skills`, and its format has no field for a modified copy.

## Files that are ours

These four differ from upstream `b76cf16`. They leave out upstream's unit review, diff review, delegation, OMP and threat model text, and the sentences about them. Take upstream changes to them by hand, never by overwriting:

- `SKILL.md`
- `HUNTING.md`
- `RECONNAISSANCE.md`
- `VALIDATION-AND-REPORTING.md`

## Files that are not upstream's

`build-coverage-ledger.cjs` is ours (its `assign` command writes the hunter groups, ADR 0006). The Runner app runs it beside `validate-coverage-ledger.cjs` and requires that file's exports, so a change to the ledger schema updates both together (ADR 0006).

`pick-more-blocks.cjs` is ours too. It reads a hunter group's Hunt pack and writes the More to check blocks, and the "More attack classes" blocks of the companion files, that the words of the code select, using `companionParts`, `moreChecks` and `codeWords` of `attack-classes.cjs`. The Runner app runs it for each group before the hunt and adds the result to the hunter's prompt.

`windows-input-shim.cjs` is ours too. The Runner app preloads it when it runs a check on Windows, because Node there has no `O_NOFOLLOW` and the upstream checks refuse every input without it (ADR 0006).

## Files kept as upstream wrote them

`report-schema.json` and `validate-findings.cjs` are ours too since the plain fields (#899): the schema adds `plain`, `fix_at` and a `label` on each `trace` entry of a `confirmed` and a `needs_validation` record, and the validator adds the length limits, the `fix_at` range and the jargon check against `plain-jargon.json`, a list that is ours as well. Take upstream changes to these two by hand, never by overwriting.

The other 13 files are as upstream `b76cf16` wrote them, and differ only by our formatter (`pnpm format`): 11 reference files (`AI-AND-LLM.md`, `ATTACK-CLASSES.md`, `CLIENT-SIDE.md`, `CLOUD-AND-DEPLOYMENT.md`, `DATA-ISOLATION-AND-LIFECYCLE.md`, `DESKTOP-MOBILE-AND-LOCAL-IPC.md`, `MEMORY-SAFETY-AND-BINARY.md`, `PROTOCOLS-RPC-AND-MESSAGING.md`, `RESOURCE-EXHAUSTION-AND-AVAILABILITY.md`, `SUPPLY-CHAIN-AND-RELEASE.md`, `WEB-PROTOCOL-AND-AUTH.md`), `attack-classes.cjs` and `validate-coverage-ledger.cjs`. Overwrite them with upstream's version to take a fix. Do not edit them here.

Upstream's test files, `unit-review/`, `diff-review/`, `delegate/`, `deps/` and its other scripts and companion files are not in this folder: every file here is built into the Runner. `attack-classes.cjs` loads `diff-review/gate.cjs` and `framework-defaults.cjs` inside two functions (`render`, `skillVersion`) that nothing here calls.
