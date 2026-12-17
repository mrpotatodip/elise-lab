---
name: to-spec-graph
description: "Turn a feature, module or spec (for example login) into an interactive React Flow waterfall that documents how it works, read top to bottom in the order a request travels."
disable-model-invocation: true
---

Argument: the feature, module or spec to document. Output: one self-contained `<graphs>/<slug>.html`, or a folder `<graphs>/<slug>/` of them when the feature [splits](#when-to-split). `<graphs>` is `graphs/` inside the repo's docs folder (`docs/graphs/` when there is no docs folder). [`publish.mjs`](publish.mjs) builds each page from [`viewer.html`](viewer.html). The skill works in any repo and language; the page needs internet to load React Flow from a CDN.

## Process

1. **Trace.** Read the spec and the code that implements it (screens, handlers, API routes, stores, config) until every reachable path is walked, failures included. Done when each path ends in a success, an error step, or a hand-off to another feature.
2. **Model.** Write the graph as data: `{ title, summary, nodes, edges }`, shaped as in [Graph data](#graph-data). Done when every card carries its **provenance**: a `source` of `path:line` or a spec section.
3. **Size check.** Count the model against the [limits](#when-to-split). Over any limit: split by journey, one graph per journey plus one overview graph, and run steps 4–6 on each. Done when every graph is within the limits.
4. **Fog check.** For each endpoint card, confirm a caller edge, a handler edge and an `error` step. For each step number, confirm exactly one owner. Done when no card is orphaned and no failure path is silent.
5. **Publish.** Write each graph as `{ title, summary, nodes, edges }` JSON in a temp folder, then run `node <this skill folder>/publish.mjs <data.json> <out.html>`. The script checks the data against steps 3–4 and the limits, and prints the problems when it finds any. Done when it prints the counts.
6. **Verify** in a real browser (serve the folder over http, since a CDN page may not load from `file://`). Done when the page shows zero console errors, the number of `.react-flow__node-card` elements equals `nodes.length`, and clicking the "i" button on a card opens its popover (clicking the card itself only highlights its connections).

Report each file path with its count of cards, edges and steps, and the reason for any split.

## When to split

One graph answers one question a reader can hold in view. Split when the model passes **any** limit:

| measure | limit |
| --- | --- |
| cards | 12 |
| edges | 20 |
| steps | 40 |
| columns used | 5 |

Past the limits, a reader follows edges instead of steps. A login flow of 25 cards, 44 edges and 88 steps is the reference for too big.

**How to split.** Cut by **journey**: one path a person walks, such as sign in with a code, reset a password, restore a session, sign out. A shared card (the API client, a store) appears in every graph that uses it, with only that journey's steps.

- Write one **overview** graph first: one card per journey (summary, no steps, `href` to its graph), plus the screens and services the journeys share. It stays under the limits too.
- Put the graphs in one folder, `<graphs>/<slug>/`: `index.html` for the overview and `<journey>.html` for each journey. A `href` is the journey file name, since they share the folder.
- Number steps from 1 inside each graph.
- A journey that still passes a limit splits again by the same rule.
- A model within the limits stays one graph.

## Graph data

```
node: { id, kind, label, summary, source, status?, method?, path?, steps?, badges?, href?, details? }
step: { n, text, error?, details?, source? }
edge: { id, from, to, label?, style? }
```

A node is a **card**: one screen, component, endpoint, service or data store, shown as a box with its numbered steps inside.

**Waterfall layout.** The viewer places each card; give it no coordinates. `kind` picks the column (screens, components, services, state, endpoints, outside, left to right). A card's lowest step number picks its row, so the page reads top to bottom in request order. A card with no steps sits beside its nearest neighbour.

| field | rule |
| --- | --- |
| `kind` | `page`, `component`, `endpoint`, `service`, `data` or `external` |
| `label` / `summary` | 2–4 words / one sentence a new teammate understands |
| `status` | `new`, `changed` or `unchanged`; use it when documenting a change, else omit |
| `method`, `path` | endpoints only: `GET` + `/api/products` |
| `steps` | what the card does, in plain words (STE, active voice). `n` follows the order a request travels through the whole feature, so numbers are unique across the graph and the lowest `n` on a card sets its row. `error: true` marks a failure step |
| `badges` | short facts, for example `2 endpoints` |
| `href` | overview cards only: file name of the journey graph, for example `reset.html` |
| `details` | markdown for the popover: rules, validations, error codes, copy text |
| edge `style` | `call` (default, solid): A uses B. `link` (dashed): A is implemented or handled by B |
| edge animation | none to write. Selecting a card makes its solid arrows flow in the direction of the call; dashed (`link`) arrows stay still, and nothing moves when no card is selected or when the system asks for reduced motion |
| edge `label` | the condition or the data passed |

- One card per responsibility. Split a card when its summary needs "and".
- Branching lives in edge labels and in `error` steps: a wrong password is an `error` step on the card that checks it.
- Ids are short kebab-case (`gift-form`), since edges refer to them.
