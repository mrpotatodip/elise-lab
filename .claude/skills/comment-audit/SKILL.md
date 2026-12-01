---
name: comment-audit
description: Sort every code comment in one path (Tautology, Stale, Excuse, Decision), delete them, file an issue for each hack, move each decision into an ADR, make sure lint and the ratchet keep the path clean, and estimate the lines shed. Takes a folder or file, or `--report` to change nothing and only report.
disable-model-invocation: true
---

# Comment audit

Take one path, sort every comment in it, act on each, and lock the lower count in. The rule is `docs/standards/general.md` section 1: write no comments, except the ones 1.2 lists.

## Input

- A folder or file, such as `apps/elise-engine-api/src/modules/archives`. With none, ask for it.
- `--report` (or the user says "don't change anything", "just report"): run steps 1, 2 and 6 only. Edit no file, file no issue, write no ADR.

Act on one module at a time, so the diff stays reviewable. A report may cover a whole app.

## 1. Collect

List every comment in the path: `//` lines, `/* */` blocks, `///` and `//!` in Rust. Group adjacent `//` lines into one block. Find them line by line (`^\s*//`), not with the TypeScript scanner alone: on its own it loses track inside template literals and misses whole blocks. Check your count against the file's baseline in `scripts/ratchets.json`.

Skip what 1.2 allows: `// SAFETY:`, the `// -----` section labels in `constants/` and `types/` (a short title, not an explanation), the comments another rule asks for, and directives a tool reads. For each remaining comment, read the code around it.

Done when every comment in the path is on the list or named as allowed by a rule in 1.2.

## 2. Sort

Put each comment in exactly one class:

| Class | The comment | Action |
|---|---|---|
| Tautology | repeats what the code already shows: the name, the signature, the next line | delete |
| Stale | names code, a ticket, a limit or a behaviour that is no longer there | delete |
| Excuse | lets a hacky implementation stand, so it gets copied: `TODO`, `HACK`, `for now`, `workaround`, `as before`, `for one release`, `provisional`, `an older X still...`, a method kept only to satisfy a type | delete, and file an issue for the hack |
| Decision | records an important decision the code, the name and the types cannot show: why a lock, why one statement, why a refusal reads the same, why a limit has its value | move to an ADR, then delete |

When two classes fit, take the lower row of the table: a stale comment that holds a reason is a Decision; an Excuse whose reason is real is an Excuse plus a Decision.

Test a Stale claim before you call it Stale: grep for the code, flag or ticket it names.

Not every Decision deserves an ADR. A rule one function owns ("Number() is safe below 2^53") goes into a test, a type or a name if it matters, and is deleted if not. An ADR gets what spans files or modules. Say which way each Decision goes.

Done when no comment is unsorted and each Decision names the sentence that goes to the ADR, or the test or name that replaces it.

## 3. Act

Skip with `--report`.

- **Delete** every Tautology, Stale, Excuse and Decision comment from the code. Use the Edit tool, one comment at a time.
- **Excuse:** write one issue per hack, not per comment. Title it with the behaviour to fix. The body names the file and function, and says what a clean version does. The repo is public: no secret, token or customer data. Show the list of issues, then file them with `gh issue create` once the user agrees. Labels: `docs/agents/triage-labels.md`.
- **Decision:** add the reason to the ADR for that area, or write a new ADR in `docs/adr/` using the next number. Follow `mattpocock-domain-modeling` for the form, and use the terms in `GLOSSARY-MAP.md`. One reason per paragraph, in plain words.

A comment that a rule in `docs/standards` asks for stays. If it no longer fits its rule, delete it.

Done when the path holds only comments that 1.2 allows, and each deleted Decision is in an ADR or replaced.

## 4. Lint: ban new comments

Skip with `--report`, but say in the report what is missing.

The ban is `anti-slop/no-unlisted-comments` (`apps/elise-engine-api/tools/oxlint/anti-slop/rules/no-unlisted-comments.ts`). It allows only `// SAFETY:`, tool directives and blocks wrapped in `// -----`.

1. Check that the path's project turns the rule on as `error` in its `oxlint.config.ts`, with no override that turns it off for the path.
2. A project without the rule: add the anti-slop plugin and the rule to its config. Do not copy the rule file.
3. The rule lets any wrapped block through, so lint alone does not stop a new explanation. The ratchet in step 5 does.

## 5. Ratchet: lock the lower count in

Not every comment goes in one PR, so the count may only fall.

Skip with `--report`, but say in the report what is missing.

1. Check that `scripts/check-ratchets.mjs` covers the path. Today it counts wrapped blocks per file under the engine and dashboard `src`, and skips `constants/`, `types/` and `__tests__/`; it counts blocks, not lines. If the path falls in a gap, extend the script in this PR and seed its baseline with today's counts.
2. `node scripts/check-ratchets.mjs --update`, so the lower counts go into `scripts/ratchets.json`.
3. `pnpm check:apps` for the changed projects.
4. Read the `git diff` once: only comment lines, the ratchet script and the ratchet file should change in code files. If code moved, undo it.

## 6. Report

One short message. Put the full per-comment table (file:line, class, lines, issue, text) in a file in the scratchpad and link it.

- comments by class: blocks and lines, wrappers included
- the lines shed: by this diff, and if every comment in the path went (as a share of the path's lines; tests apart)
- the issues: filed, as links, or with `--report` proposed, one line each
- the ADRs: changed or added, as links, or with `--report` the ADR each Decision would go to
- lint and ratchet: what covers the path, and any gap
- the comments left, and which rule allows each
