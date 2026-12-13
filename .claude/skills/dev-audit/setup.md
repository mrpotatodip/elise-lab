# Dev audit setup

Build [config.md](config.md) in this folder from [config-template.md](config-template.md), copying its header (the title, the intro paragraph and the **Repo** rule) unchanged: every section filled with this repo's real commands, so `/dev-audit` can run here. The config's **guard** is the command that proves the local tools point at the test environment; every write the audit makes trusts it, and trusts **Reaches production** to name everything the guard cannot stop. Find what the repo shows; ask the user for what only they know.

Setup builds the config and stops. The audit runs on the next `/dev-audit`, so the questions below get the user's full attention.

## 1. Existing file

A [config.md](config.md) that is absent is missing, even when git still holds a copy: build a new one from the template and leave the old one unread.

When it exists, check its **Repo** line as its header says.

- **Another repo's file:** tell the user, and start over from the template.
- **This repo's file:** when the user ran `/dev-audit setup`, ask: update it, or start over. When setup started because the file has no **Guard**, update it. For an update, keep each section that still matches the repo, and go through steps 2 to 4 for the rest.

Done when you know which sections to write.

## 2. Discover

Fill each section from the repo, and note the file each answer came from:

- **Repo**: as the template's placeholder says.
- **Run**, **Migrate**, **Writes**: the scripts in every `package.json` (or `Makefile`, `justfile`, `docker-compose.yml`, `Procfile`), the README, and `CLAUDE.md` / `AGENTS.md`.
- **Test environment**: `.env.example`, `.env.schema` and their siblings, any script that switches the database URL, docker-compose database services.
- **Test logins**: seed scripts, fixtures, the users table in the schema, and how to find a user with a given role or plan.
- **Observe**: the browser tool the project's docs name, the log paths the start scripts write.
- **Reaches production**: scripts named deploy, prod, live or release; every hard-coded production URL; builds that read a real keychain or token.
- **Rule tests**: files that check a rule on generated inputs (`*.oracle.test.ts`, property tests), the doc that lists their areas, and the skills for writing them. Fill the section when the repo has them, pointing to that doc instead of copying its list; otherwise delete it.
- **Other targets** and **Local limits**: each app folder that is not the web app, and each outside service the code calls (payments, email, queues, cloud-only APIs). For each target, find its start command and log, how to tell it is up, and any script that compares or checks its builds.

Done when every section holds an answer or a question for the user.

## 3. Confirm with the user

Ask in one round with AskUserQuestion:

- **Test environment**: which database is for tests, and which guard output means it passes. Ask this even when the repo looks clear.
- **Reaches production**: show the list you found and ask what is missing.
- Every section step 2 left as a question.

The config needs a guard: a command that prints where the local tools point. When the repo has none, stop here, tell the user the audit needs one to keep its writes on test data, and offer to write a small script for it. Setup resumes when the user runs `/dev-audit setup` again once the guard exists.

Done when the user has answered every question and the guard exists.

## 4. Write and stop

Show the user the full draft. Write it to [config.md](config.md) after they agree. Then run the guard once, read-only, and show its output, so the user sees it pass.

Stop here. Tell the user the config is written and to run `/dev-audit` again for the audit.

Done when the file is written, every section is filled or deleted as the template says, the guard ran, and the user has the next command.
