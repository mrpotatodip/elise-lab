# How can a second Scan prove that a fix worked?

Research for issue #767. Source: `origin/main` at `037eaf5d`, read on 2026-12-07.

## Where we are

A Coding agent scans a repo with the `elise` CLI. It fixes one Finding. It pushes the fix to a side branch. It scans again. We must know what it can say then.

## The idea

Words:

- **Scan**: one audit of one commit by an AI agent.
- **Finding**: one security problem that a Scan decided.
- **Fingerprint**: the ID that says two records are the same problem.
- **Branch**: a line of code that Elise tracks. Each Branch has its own list of Findings.
- **Coding agent**: the AI program that a person works with on their own code. It drives the CLI.
- **Open problem check**: in the `check` Phase, the Runner looks again at the open Findings of the same Branch. It answers `still_there`, `gone` or `not_reached` for each one.
- **Decision**: a status that a person sets on a Finding, for example `fixed`.
- **Verdict**: the answer to "can this commit ship?": `pass`, `fail` or `cannot_tell`.
- **Prior finding**: a word from the old `lite` Scan. No new Scan gets Prior findings.

The short answer:

- A second Scan cannot prove a fix. It can only report that it did not find the problem.
- No full Scan records "fixed". Only a person's decision does.
- The best statement that Elise has is "Checked, not found". It comes from the Open problem check.
- The Open problem check works only on the same Branch. A new side branch starts empty.
- On the first Scan of a side branch, Elise compares nothing and checks nothing.

## Example

1. `elise scan acme/widgets --yes --wait` scans `main`. It finds Finding `3fa9c1d2`.
2. The Coding agent fixes it on branch `fix/3fa9c1d2` and pushes.
3. In that checkout, `elise scan . --yes --wait` scans the side branch.
4. `elise diff <new scan id>` prints: `Scan <id> has no earlier Scan to compare with.`
5. `elise report <new scan id>` does not mention `3fa9c1d2`. Absence is all there is.

If step 3 scans `main` again, with the fix on `main`, then `elise diff` can list `3fa9c1d2` under `Checked, not found`.

**So:** after a Scan of a side branch, the Coding agent may say "the new Scan of this commit did not report the problem". It must not say "Elise confirmed the fix".

---

## 1. What each command shows for a fixed Finding

Paths are from the repo root. `engine/` is `apps/elise-engine-api/src/`, `runner/` is `apps/elise-runner-cli/`.

| Command | Same Branch as the first Scan | First Scan of a new side branch |
| --- | --- | --- |
| `elise diff <id>` | `Checked, not found` if the check answered `gone`; else `Not rechecked` | "no earlier Scan to compare with", exit 0. In `--json`, every current Finding is in `new` |
| `elise report <id>` | The Finding is absent. No line about it | Same |
| `elise findings --scan <id>` | Absent | Absent |
| `elise findings` (no `--scan`) | Still listed if the Branch is the default one, with no mark | Reads the default branch only, so the old Finding is still listed |
| `elise verdict` | Does not count the old Finding for the new commit | Same |

### `elise diff`

- The previous Scan is the newest earlier succeeded Scan of the **same Branch** and Skill (`engine/modules/repos/queries/repos-queries.ts:504-516`). A test holds this (`engine/modules/repos/__tests__/scan-diff.test.ts:165-181`).
- A missing Finding goes to `fixed` only when this Scan answered `gone`. Otherwise it goes to `notRechecked`, or to `stillOpen` for `still_there` (`repos-queries.ts:606-611`). `regressed` stays empty for full Scans (`repos-queries.ts:600-605`, ADR 0004 line 41).
- The CLI prints `fixed` under the heading "Checked, not found" (`runner/cli/src/results.rs:510-516`). With no previous Scan it stops after one line (`results.rs:502-508`).
- It compares with **one** Scan. If the previous Scan did not report the problem, an older problem is in no list at all (`repos-queries.ts:545-547`, `606`).
- A one-off Scan (tag, commit, detached HEAD, no free Branch slot) is refused: "no history to compare with" (`repos-queries.ts:501-503`).

### `elise report`

- It shows the summary, the Verdict of the Scan's commit and the top Findings (`runner/cli/src/results.rs:196-329`). It does not read the open problem answers.
- Its "new" and "carried over" counts look at earlier Scans of the repo on **any** Branch (`engine/modules/scan-records/queries/held-finding-queries.ts:15-41`). They say nothing about a problem that is gone.
- With no Findings it prints that this is not proof the code is safe (`results.rs:17`, `319-321`).
- Rejected records are not saved (`engine/modules/scan-records/handlers/build-scan-record-svc.ts:67-68`). When a Scan saved no Findings at all, the CLI reads `findings.json`, which can show records as `rejected` (`runner/core/src/cli_results.rs:185-195`).

### `elise findings`

- Without `--scan` it reads the default Branch only (`engine/modules/findings/queries/findings-queries.ts:57`; ADR 0004 line 32).
- A Branch list is the merge of all its succeeded Scans. A Finding that the latest Scan did not see stays open (`repos-queries.ts:45-85`; ADR 0004 lines 32-34).
- The engine marks such a row `unchecked` or `checkedNotFound` (`repos-queries.ts:73-77`). The dashboard shows it (`apps/elise-frontend-web/src/modules/repo/components/repo-detail.tsx:150-158`). The CLI output has neither field (`runner/cli/src/results.rs:48-66`).

### `elise verdict`

- It reads only the Scans of that commit, whatever their Branch, plus the repo's decisions (`engine/modules/verdict/queries/verdict-queries.ts:23-80`).
- A fixed Finding that no Scan of the new commit reported is not counted. `pass` is then possible. `pass` means "nothing over the limit", never "safe" and never "fixed" (ADR 0003 lines 8-9, 20).
- A manual `fixed` is ignored by the Verdict (ADR 0003 line 33).
- `elise verdict owner/name` without `--commit` judges the **default** branch. Only `.` uses the checkout's branch (`runner/cli/src/results.rs:542-564`). The agent must use `.` or `--commit`.
- `elise repo` also shows the default branch's Verdict (`elise repo --help`).
- An untracked side branch has no commit to judge until a Scan of it succeeds (`results.rs:554-562`).

## 2. What carries across Branches

| Item | Scope | Carries to a side branch? |
| --- | --- | --- |
| Decisions (`fixed`, `false_positive`, `accepted_risk`, `duplicate`) | repo + fingerprint | Yes, in what is shown and in the Verdict (except `fixed`) |
| Comments | repo + fingerprint | Yes |
| "carried" mark | repo, any Branch | Yes |
| `decided-problems.json` (told to hunters) | Branch | No |
| `open-problems.json` (open problem check) | Branch | No |
| Previous architecture map | Branch | No |
| `elise diff` history | Branch | No |

Evidence: decisions join on repo and fingerprint (`repos-queries.ts:92-97`, `verdict-queries.ts:71-80`; glossary **Comment**). All three hand-over inputs need a tracked Branch with the same name (`engine/modules/decided-problems/handlers/handover-svc.ts:17-22`, `engine/modules/decided-problems/queries/decided-problems-queries.ts:19-65`, `engine/modules/previous-map/handlers/previous-map-svc.ts:19-21`). They are added when the Runner claims the job (`engine/modules/runners/handlers/job-svc.ts:127-132`). ADR 0004 line 48 lists "start a new Branch from the default Branch's open problems" as not built.

### Must the side branch be added first?

- No. A succeeded Scan of a real branch tracks it, if one of the 25 slots is free (`engine/modules/branches/queries/branches-queries.ts:92-142`; ADR 0004 line 15).
- `elise branches add` before the Scan does not help. The Branch has no Scans, so there is nothing to hand over.
- With `.`, `elise scan` sends the checkout's branch (`runner/cli/src/scan.rs:189-206`). A repo name with no `--branch` scans the default branch.
- A Scan by commit ID gets no hand-over (`decided-problems-queries.ts:50`). It joins a Branch only if the commit is that Branch's latest scanned commit (ADR 0004 line 19), which a new fix commit is not.

### Does the same problem keep its fingerprint?

- On the same Branch, hunters get the open list and are told to reuse the fingerprint (`runner/core/src/scan/hunter_prompt.rs:126-131`).
- Without that list, the fingerprint comes from an identifier that the agent derives from the source. ADR 0004 line 36 says the same problem found by two Scans usually shows twice.
- So on a side branch, a missing fingerprint is weak evidence. The same problem can return as a "new" Finding. The agent must also compare file, title and content of the new Findings.

## 3. Is "not found again" ever recorded as fixed?

**No, not by any Scan that runs today.**

- "A Scan never closes a problem" (ADR 0004 lines 33, 36; glossary **Branch**).
- The `gone` answer is stored on the Scan and shown. It never closes, reopens or decides, and the Verdict does not read it (ADR 0004 line 35, ADR 0006 line 123; glossary **Checked, not found**, which says to avoid the words "fixed" and "resolved").
- The only old exception: `lite` Scans wrote `fixed_by_code` in the History. The History is frozen (ADR 0002; glossary **History**).
- The only way to `fixed` now is a decision: the dashboard, or `elise triage <finding> --status fixed` (`runner/cli/src/triage.rs:16`, `144-166`).

### What the check of earlier problems does in a Runner full Scan

The old Prior finding step is gone. The engine sends a Runner job with empty priors (`engine/modules/runners/lib/runner-sandbox.ts:52`). The Open problem check replaced its role, for display only:

1. The engine hands over at most 50 unresolved problems of the Branch, worst first (`decided-problems-queries.ts:19-40`, `engine/modules/decided-problems/constants/index.ts:7`). A problem with any decision, `fixed` included, is not in the list (`engine/modules/repos/utils/repo-utils.ts:19-28`).
2. If hunters report one again, it is a candidate and its checker's result is the answer: rejected gives `gone`, anything else `still_there` (`runner/core/src/scan/open_checks.rs:23-29`, `68`).
3. For each other listed problem, one agent run reads the code and answers (`open_checks.rs:77-144`, called at `runner/core/src/scan/check.rs:341-344`). "gone needs you to have read the code" is an instruction in the prompt. Code does not verify it.
4. Only fingerprint and answer are written. The reason is not kept (`open_checks.rs:64-73`). The answers file is not one the CLI can download (`engine/constants/scan-constants.ts:16-27`).
5. No answer means `not_reached` (`open_checks.rs:69`). Problems whose check gave up are named in the Report with "Do not read them as fixed" (`runner/core/src/scan/report.rs:450-456`).

So `gone` means "an AI run did not see it", or "a checker rejected it". It does not mean "the change fixed it". A rejection can happen for a reason that has nothing to do with the fix.

The code of this check is in Runner releases from `elise-runner-v0.13.0`.

## 4. What the Coding agent may truthfully say

Before it speaks, it checks: the Scan succeeded, it is not Partial (`scan.partial`, exit code 9), and `scan.commit` is the pushed commit.

| What it sees | It may say | It must not say |
| --- | --- | --- |
| `diff.fixed` holds the fingerprint | "A second Scan of this Branch looked for the problem again and did not find it. Elise still lists it as open until you decide." | "Verified fixed", "resolved", "closed" |
| `diff.notRechecked` holds it | "The second Scan did not report it, and did not check it." | "It is gone" |
| `diff.stillOpen` holds it | "The second Scan still finds it." | |
| No previous Scan (side branch) | "The first Scan of this branch did not report a matching problem. Elise did not compare it with the earlier Scan and did not look for it." | "Not found again by a check", "fixed" |
| Verdict `pass` | "This commit has no Findings over the limit." | "Safe", "the fix passed" |
| Partial or scoped Scan | "This Scan did not cover everything." | Anything about absence |

In every case it can also say what it changed in the code, and show its own tests. That is its evidence, not Elise's.

It should not run `elise triage --status fixed` by itself:

- A decision belongs to the person (glossary **decision**, **Fix prompt**).
- The decision is for the whole repo. It removes the Finding from the default branch's open counts, even while the fix is only on a side branch.
- Later Scans then do not get it in the open list, so nobody looks for it again.
- A later Scan that sees it again does not reopen it (glossary **Branch**). The Verdict of a commit still counts it.

## 5. Gaps that block saying "fixed"

1. **A side branch starts empty.** No comparison, no open problem check. This is the main gap for the flow in the question.
2. **No Scan records "fixed".** This is a deliberate rule, not a bug. To change it is a product decision.
3. **Absence is not proof.** One Scan can miss a problem (ADR 0003 line 14). Fingerprints can differ between Scans.
4. **`gone` is thin evidence.** One AI answer, no stored reason, no code check.
5. **The CLI hides the state.** Only `elise diff` shows "Checked, not found". `elise findings` shows the fixed problem with no mark.
6. **No per-Finding question.** No command asks "is `<fingerprint>` still in commit X?". The agent must join `diff` output by fingerprint.
7. **The check has limits.** At most 50 problems, none with a decision, only the previous Scan in `diff`.
8. **`elise triage` reads the default branch only** (`runner/cli/src/triage.rs:102-112`), so a Finding that exists only on a side branch gives `finding_not_found`.

### A way to get "Checked, not found" today

Use one Branch name for both Scans. Either fix and rescan the Branch of the first Scan, or scan the side branch once **before** the fix and again after. The second way costs one more Scan, and the first side-branch Scan must itself report the problem. Neither way gives "fixed".

## Not verified

- No Scan was run. Everything here is from code, ADRs, the glossary, tests and `--help` text of the installed `elise 0.14.0`. The tests were read, not run.
- The deployed Worker was not probed. This describes `origin/main`, not a proved live state.
- How often two real Scans give the same fingerprint, or answer `gone` correctly, is not known. It needs measured Scans.
- The **Coding agent** glossary term was an uncommitted edit in the main checkout when this was written. It is not in `origin/main`.
- Cloud Scans were not examined (Scans run on a Runner). Upload apps were not examined in detail; they have one hidden Branch, so the side-branch case does not apply to them.
