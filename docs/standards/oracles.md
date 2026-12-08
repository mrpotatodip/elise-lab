# Oracles

Tests written with `@tanstack/oracles` (a model of the rule plus laws, checked against the real code on generated inputs). Reviewers read this file when the diff touches an `*.oracle.test.ts`, an `oracles-*` skill pointer or the `@tanstack/oracles` version. The engine and the dashboard depend on the package.

## Oracles: Where they live

**1.1 `[House]` One file per area, named `<area>.oracle.test.ts`, in that module's `__tests__/`.** Today: Verdict blocking, Finding identity, Scan ledger, Profile check, Repo identity, Scan start and Fix check in the engine; Verdict blockers in the dashboard. List new ones here when you add them.

**1.2 `[House]` Use the package's skill for the step.** Trial a new oracle in the repo, in a worktree under `.claude/worktrees/`, not in a scratch folder.

- Explore, to find where an oracle would help and start one: `/oracles-explore`.
- Design, to write or change an oracle: `/oracles-design`.
- Review of oracle work: `/oracles-review`.
- Evaluate a review, when its findings arrive: `/oracles-evaluate-review`.
- Setup, for a package upgrade or an app that adopts oracles: `/oracles-setup`.

Each is a short pointer in `.claude/skills` and `.agents/skills` that reads the skill from the app's installed package. The repo check fails when a pointer is in only one of the two folders, or an app that depends on the package has no skill of that name installed.

**1.3 `[House]` Where a package skill disagrees with this repo, the repo wins.**

- **Versions.** No skill's `@latest` install applies: work with the pinned version. When upgrading is the task, upgrade `@tanstack/oracles` and nothing the skill installs beside it, unless the new release requires it.
- **A new app.** `/oracles-setup` stops in an app that doesn't list the package. Add `@tanstack/oracles` at the version the other apps pin, run the skill, and skip its install step.
- **Lint.** Setup expects ESLint; this repo lints with oxlint. Don't add ESLint or its plugin without an owner decision.
- **Instructions and pointers.** Don't add setup's instruction block to `CLAUDE.md` or rewrite the pointers. `/oracles-explore` says the block applies even when nobody added it: where the block and this file differ, this file wins. On an upgrade, copy each skill's `name` and `description` into both copies of its pointer and leave the body.
- **Running.** Oracle files stay plain vitest files that `pnpm check:apps` runs. The gap check is the extra run in section 3, not the only way to run them.
- **Comments.** Don't write the opening law block or the prose beside each part that `/oracles-design` asks for: General 1.1 holds. Each law's sentence, authority and limits go in its `law` option, and a review doesn't ask for the comment.
- **Gaps.** Rule 3.3 decides which gaps may stay. A harmless gap listed in the PR is not a finding in a review.
- **Probes.** A probe the skill asks for is an exception to General 2.6: write it in a temporary folder and never commit it.

## Oracles: Writing one

**2.1 `[House]` Red first, with output.** Change the oracle, run it against the unfixed code and keep the failing output. A fix with no failing run behind it doesn't count. Report that output in the PR.

**2.2 `[House]` An oracle models a product rule.** Don't change a rule to make an oracle pass without an owner decision; file the question instead.

**2.3 `[House]` State the limits in each law's `law` option:** what the oracle reads, and what it deliberately ignores. A reader should know which answers are unchecked.

## Oracles: Gaps

**3.1 `[House]` Run `pnpm --filter elise-engine-api oracles:gaps <src/a.ts,src/b.ts>` for every area you touch.** It breaks the listed source files on purpose and prints the baseline line, the number of gap lines and the done line. The full log goes to the folder `oracle-gaps` names. Pass `--out <dir>` to choose it. It is slow, so it is not in the pre-commit hook or CI: 10 to 25 minutes on a whole module, past the 10-minute limit of a foreground Bash call. List only the source files you changed, start it with `run_in_background: true`, and wait for its completion notice. Its first line is its pid: stop your run with `kill <pid>`, never `pkill -f oracle-gaps`, which also stops another agent's run.

**3.2 `[House]` Read the baseline line first.** `baseline all <n> oracle files pass` means the numbers are sound. `baseline <k> of <n> failed` means the failing files were left out of the count: fix them, or say so in the PR with the file names. Known: `src/__tests__/verified-by-proof.test.ts` passes under `vitest run` but fails inside the `oracle-gaps` baseline ("accepting an invite sent to its address, as a new Login over an unverified one": `Conflict: A login with this email already exists`), so `oracle-gaps` leaves it out of every count. Its cause is not found; a fix belongs in that test.

**3.3 `[House]` Close every gap that breaks a promise of the rule.** A harmless gap (an answer no caller reads) may stay. List the remaining gaps by cause in the PR, with the total from the done line. A PR that reports gaps without a total is incomplete.
