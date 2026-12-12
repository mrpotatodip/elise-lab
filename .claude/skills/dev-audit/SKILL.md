---
name: dev-audit
description: "Verify a spec, PR or branch on the test environment: run it locally against test data and prove each acceptance criterion with evidence. `/dev-audit setup` builds this repo's config."
argument-hint: "[spec issue, PR or branch; default: the current branch | setup]"
disable-model-invocation: true
---

Prove the change works on the **test environment** before it goes live: every acceptance criterion gets a verdict backed by **evidence** you observed in the running app, never one inferred from reading the code. The audit reports; fixing what fails is the caller's job.

## 0. Project config

The config is [config.md](config.md) in this folder. Every step below takes its commands from the section of that file named in the step.

Read [setup.md](setup.md) and follow it, then stop, when any of these holds:

- the argument is `setup`;
- `config.md` is missing;
- `config.md` has no **Guard**;
- its **Repo** line fails the check its header gives.

Otherwise do not read `setup.md`.

Done when you hold the config's **Test environment**, **Writes** and **Reaches production** sections, and **Repo** is this repo.

**Every write goes to the test environment.** Before each write (the **Writes** section lists them), run the **guard** and go on only when it passes. The audit runs the commands the config's other sections name; those in **Reaches production** stay out of it, because they reach production whatever the guard says. A change that **Other targets** covers follows that section.

## 1. Checklist

Read the target: `gh issue view <n>` for the spec and each sub-issue, or `gh pr view <n>`, plus the diff against `origin/main`. Turn every acceptance criterion into one **check**: what to do, what you expect to see, and how you will observe it (a screen in the browser, a response from the local API, a row in the test database). A criterion that local runs cannot reach (see **Local limits**) gets the verdict **untestable** now, with the reason.

Done when every acceptance criterion of the spec and every ticket maps to a check or an untestable verdict.

## 2. Point at the test environment

Run from the checkout under test (the spec's worktree, or the main checkout). Follow **Test environment**: set up the config files, run **Switch**, then the guard. Run **Reset** only after the user agrees.

Done when the guard passes.

## 3. Migrate

Follow **Migrate**. Done when its own done line holds.

## 4. Run

The ports in **Run** must come from the checkout under test. A server from another checkout belongs to the user or another session: ask before you stop it. Start the app with the **Start** commands, in the background.

Done when **Up when** holds.

## 5. Test logins

Each check that needs a signed-in person gets a login, found and set up as **Test logins** says.

Done when each check that needs a login has one that signs in.

## 6. Verify

Run every check and record its evidence with the tools in **Observe**: screens, API responses, rows, and the logs and console for errors.

A check is **pass** when what you observed matches the expected result, **fail** when it does not (keep the observed result and the steps that got there), and **untestable** when step 1 said so. Re-run a fail once to tell a real fail from a flaky one.

Done when every check has a verdict and every pass or fail has evidence.

## 7. Report

Stop the servers you started, and close the tabs you opened. Leave the target on the test environment; say so in the report.

Report, in this order:

- **Verdicts**: one line per check: criterion, verdict, evidence (what you saw, a screenshot path or a query result).
- **Writes on the test environment**: migrations applied, passwords set, logins and rows created.
- **Untestable**: each with its reason and where it can be checked (production after deploy, a release build, the user by hand).

When a command in the config failed or no longer matched the repo, end the report with the fix for `config.md`.
