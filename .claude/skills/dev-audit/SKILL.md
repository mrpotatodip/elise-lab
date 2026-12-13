---
name: dev-audit
description: "Verify a spec, PR or branch on the test environment: run it locally against test data and prove each acceptance criterion with evidence. `/dev-audit setup` builds this repo's config."
argument-hint: "[spec issue, PR or branch; default: the current branch | setup]"
disable-model-invocation: true
---

Prove the change works on the **test environment** before it goes live: every acceptance criterion gets a verdict backed by **evidence** you observed in the running app, never one inferred from reading the code. The audit reports; fixing what fails is the caller's job.

## 0. Project config

The config is [config.md](config.md) in this folder. Every step below takes its commands from the section of that file named in the step.

Read [setup.md](setup.md) and follow it, then stop, only when one of these holds:

- the argument is `setup`;
- `config.md` is missing;
- `config.md` has no **Guard**;
- its **Repo** line fails the check its header gives.

Done when you hold the config's **Test environment**, **Writes**, **Reaches production**, **Local limits** and **Observe** sections, and **Repo** is this repo.

**Every write goes to the test environment.** Before each write (the **Writes** section lists them), run the **guard** and go on only when it passes. The audit runs the commands the config's other sections name; those in **Reaches production** stay out of it, because they reach production whatever the guard says. A change that the config's **Other targets** covers follows that section.

## 1. Checklist

Read the target: `gh issue view <n>` for the spec and each sub-issue, or `gh pr view <n>`, plus the diff against `origin/main`. Turn every acceptance criterion into one **check**: what to do, what you expect to see, and how you will observe it (a screen in the browser, a response from the local API, a row in the test database). A criterion that local runs cannot reach (see the config's **Local limits**) gets the verdict **untestable** now, with the reason.

When the config has **Rule tests**, note on each check the rule-test area that covers its rule, or **none**.

Done when every acceptance criterion of the spec and every ticket maps to a check or an untestable verdict, and each check names its rule-test area or none.

## 2. Point at the test environment

Run from the checkout under test (the spec's worktree, or the main checkout). Follow **Test environment**: set up the config files, run **Switch**, then the guard. Run **Reset** only after the user agrees.

Done when the guard passes.

## 3. Migrate

Follow the config's **Migrate**, when it has one. Done when its done line holds, or when the config has no **Migrate**.

## 4. Run

The ports in **Run** must come from the checkout under test. A server from another checkout belongs to the user or another session: ask before you stop it. Start the app with the **Start** commands, in the background.

Done when **Up when** holds.

## 5. Test logins

Each check that needs a signed-in person gets a login, found and set up as **Test logins** says.

Done when each check that needs a login has one that signs in.

## 6. Verify

Run every check and record its evidence with the tools in **Observe**: screens, API responses, rows, and the logs and console for errors.

A check is **pass** when what you observed matches the expected result, **fail** when it does not (keep the observed result and the steps that got there), and **untestable** when step 1 said so. Re-run a fail once to tell a real fail from a flaky one.

Run each mapped rule-test file once, as **Rule tests** says, on the checkout under test, and record pass or fail as **rule evidence**. Rule evidence sits beside the app evidence and never replaces it: a check passes only on what you observed in the running app.

A rule test checks a rule on many generated inputs; the audit checks a few real cases end to end. The pair tells a wrong rule from wrong wiring. For a check with a mapped area, take its row:

| Rule test | Audit | Meaning | Next step |
| --- | --- | --- | --- |
| pass | pass | rule right and wired | none |
| pass | fail | the test misses this case, or the wiring is broken | the config's skill for a missed case, red first |
| fail | any | the rule's logic is broken | fix the logic; the test already shows it |
| none | fail | no test covers the rule, or the wiring is broken | the config's skill for an uncovered area when the fail is rule logic; otherwise none |
| any | untestable | the app was not observed; the rule evidence stands alone | check where the **Untestable** entry says |

On a failed check, tell rule logic from wiring: feed the check's input to the rule's own module or endpoint. A wrong answer there is rule logic; a right answer there with a wrong screen is wiring.

Done when every check has a verdict, every pass or fail has evidence, and every mapped rule-test file has a recorded result.

## 7. Report

Stop the servers you started, and close the tabs you opened. Leave the target on the test environment; say so in the report.

Report, in this order:

- **Verdicts**: one line per check: criterion, verdict, evidence (what you saw, a screenshot path or a query result).
- **Rule tests** (each check with a mapped area): its row of the step 6 table and the config's next step.
- **Writes on the test environment**: migrations applied, passwords set, logins and rows created.
- **Untestable**: each with its reason and where it can be checked (production after deploy, a release build, the user by hand).

When a command in the config failed or no longer matched the repo, end the report with the fix for `config.md`.

Done when the report holds each part above and the servers and tabs you opened are closed.
