# elise-bench

A maintainer's local benchmark of Scans (spec #973). It is not part of the `elise` binary and never runs in CI.

This repo is public. Keep the Scan files, the problems file and the saved sets outside it: they hold security details.

Run both commands from `apps/elise-runner-cli`.

## compare

```bash
cargo run -p elise-runner-bench -- compare --problems ~/bench/problems.json ~/bench/a ~/bench/b ~/bench/c
```

It reads files and calls no model. Each Scan folder holds:

| File | From |
| --- | --- |
| `scan.json` | `elise scan show <id> --json > scan.json` |
| `findings.json` | `elise files get <id> findings.json --out .` (not needed for a failed Scan) |
| `skill-version` | written by hand, for example the commit that `elise --version` names |

The folder's name is the Scan's name. A Finding is named `<folder>:<fingerprint>`.

The problems file is written by hand, because Findings have no identity yet. Each entry is one problem and lists the Findings that are it. `known` marks a known problem; one that no Scan found has an empty list. A Finding in no entry counts as its own, and the report lists it. List a `rejected` record in its problem too: a status is compared over all records, so confirmed in one Scan and rejected in another counts as a change.

```json
{
  "problems": [
    { "id": "K1", "known": true, "findings": ["a:fp-1", "b:fp-9"] },
    { "id": "P2", "findings": ["c:fp-4"] }
  ]
}
```

## replay

```bash
cargo run -p elise-runner-bench -- replay ~/bench/set --model <model> --rounds 5 --max-usd 24
```

It runs the Runner's own checker on each saved candidate, once a round, at `high` effort, with your own Claude. It searches for nothing new, merges nothing and sends nothing to Elise. Each round starts from a fresh copy of the set, so no answer is reused. It also keeps no status from an earlier Scan: reuse is always off here. It prints the number of Agent runs and the spend limit, and starts only on `y`.

The saved set is a copy of parts of a Scan's work folder. `elise scan show <id>` prints its path while it is there. A succeeded Scan deletes it, so copy it after the hunt and before the end.

```
set/
  repo/                        the source at the scanned commit
  repo.sha
  out/coverage-ledger.json
  out/hunt-candidates.json
  out/architecture.md          optional
  prior-findings.json          optional
```
