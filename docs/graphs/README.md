# Spec graphs

Each folder documents one feature as clickable graphs: `index.html` is the overview, and each other page is one journey. Every card names its source as `path:line`. The pages load React Flow from a CDN, so open them over http (`python3 -m http.server` in this folder), not from `file://`.

| folder | what it covers |
| --- | --- |
| `scan/` | a Scan from start to report: start, claim, run on the Runner, keep the results, follow, stop or resume |
| `runner-pairing/` | how a computer gets and loses a Runner token: `elise login`, `elise pair`, remove or unpair |
| `billing/` | buying, the Stripe webhook, changing plan, and the plan limits on Scans and Runners |
| `cli-attack-path/` | how `elise finding` shows a Finding's Attack path as a timeline rail (spec #1060), one page |

## Rebuild a folder

`build.mjs` holds the graph data. The `/to-spec-graph` skill's `publish.mjs` checks it and writes the pages:

```bash
cd docs/graphs/billing
node build.mjs /tmp/billing-graphs
for g in /tmp/billing-graphs/*.json; do
  node ../../../.claude/skills/to-spec-graph/publish.mjs "$g" "./$(basename "$g" .json).html"
done
```

The line numbers in `build.mjs` are from the day the graph was drawn, so check them against the code when you change it.
