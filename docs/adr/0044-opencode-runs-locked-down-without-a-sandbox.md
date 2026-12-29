---
status: accepted
---

# opencode runs locked down, with no sandbox of the Runner's own

A Scan reads code nobody trusts, and opencode's own security policy says that it does not sandbox the agent and that its permission system is not built for security isolation. We decided that a Scan on opencode is locked down in the same way a Scan on Claude Code is, and that the Runner adds no sandbox for either. Terms: Agent, Runner, Scan in `apps/elise-engine-api/GLOSSARY.md`.

The lock-down has five parts:

- **Permissions.** Everything is denied, then reading, listing and searching files are allowed, and only for a run that has file access. A run without file access gets no tools at all.
- **Clean clone.** Before the first run the Runner removes every symlink and every file opencode takes instructions or settings from, at any depth and whatever the letter case: `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `.opencode`, `.claude`, `.agents`, `opencode.json` and `opencode.jsonc`. Turning project settings off in opencode is not enough on its own, so the files go.
- **Private run.** Each run uses its own private server (`--standalone`), its own home, settings, data and state folders, and an archived session. The Runner clears the environment and passes on only the path, the proxy and certificate variables. Sharing, plugins and automatic updates are off. The prompt goes in on standard input, not as an argument, so its size is not limited by the operating system's argument limit. The person's sessions, settings and shared server are not touched.
- **Nothing left behind.** The run's folders live in the Runner's temp folder, not in the work folder, and are deleted when the run ends. A run starts in its own process group and the whole group is ended when the run ends, times out or is stopped, the private server with it, before the folders are deleted. A later run removes the folders of a Runner that was killed, only when the process that made them is gone or they are over a day old. One cache folder in the temp folder is kept between runs and Scans: it holds only what opencode downloads for its own search tool, never a login, and the Runner never deletes it.
- **Tested versions and no outside policy.** opencode versions 1 and 2 write permissions differently, and opencode updates itself (one computer went from 1.18 to 2.7 between two commands). The Runner accepts only the tested range, 2.7.x. It checks that range and the options it needs before the first run of each Scan, and the version again before every run, so a Scan stops when opencode changes under it. It also refuses the Scan when the computer has a policy for opencode set outside the Runner (a system folder, a managed profile or a Windows policy key), because such a policy is applied on top of the Runner's permissions. A check that fails or gets no answer refuses the Scan. The Runner never updates opencode.

Cross-checks and replays run on Claude Code only. With opencode chosen they refuse instead of running on Claude Code.

## The login

A private data folder holds no login. Before a run the Runner reads the person's own opencode login file, copies only the entry of the run's provider into the private data folder, readable by the person alone, and deletes it with the folder. The person's file is only read. A login that opencode keeps only in its own database is not found, and the Scan stops as signed out; handing that over is not solved yet.

The private folders are outside the work folder and the clone, and the clone has no symlinks.

## The gate (ticket #1265), on opencode 2.7.0

- The arguments, environment and permissions above work end to end with a stand-in model; the run prints one JSON event per line (`step_start`, `tool_use`, `text`, `step_finish` with cost and tokens, `retry`, `error`). Events carry no model or provider name.
- An error event names its kind: `provider.auth`, `provider.rate-limit`, `provider.internal`, `provider.invalid-request`, `provider.quota`, `provider.free-limit` or `provider.no-route`. An unknown model or effort name is `provider.no-route`. Rate-limit and overload answers are retried by opencode eleven times before the error shows. As with Claude Code, a usage limit stops the Scan at once and a brief rate limit is waited out.
- Project settings can be switched off, but an instruction file in a nested folder is still attached when the model reads that folder. This is why the clone is cleaned at any depth.
- `--standalone` starts a private server on the local machine, so the Runner makes sure no process of a run outlives it.
- Without a login of its own, opencode serves free models of its own provider anonymously.
- opencode downloads its search tool into its cache folder on first use.
- Prompts of about 65 KB are normal, so the prompt does not go in as one argument.

## What this leaves

The permissions are the one layer. Claude Code's are the same kind of layer, and the Runner had no other for either Agent. That is why the version is pinned, the clone is cleaned and the first ticket of the work, a gate, tested the permissions on 2.7.0 before any of this was built.

## Considered options

- A sandbox of the Runner's own for the program: rejected by the owner on 2026-12-30. It was ticket #1266 and is dropped.
- Accept any opencode version: rejected, a changed permission format can open a gap with no sign.
- Share the person's own opencode server and settings: rejected, it would load their plugins, connected apps and rules into a Scan and leave sessions in their history.

## Consequences

- opencode is offered as a beta since Runner 0.29.0 (owner, 2026-12-30): a model named `opencode:provider/model` runs the Scan on opencode. The name is kept with the prefix, so a resumed Scan runs on opencode again. The gate is not finished: one model company was tried, no full Scan had finished on a real model, and Windows was not tested.
- The model list, `high` effort names, prices and the data terms rule come with #1268, and with them the cost and the Budget cap. Until then any model opencode offers can be named, free models included, which may train on the code. A run reports the cost opencode states and no cap is passed to it.
- A model that gives no usable answer in the first runs stops the Scan early with a message that names opencode, the provider and the model. An answer that is a JSON object without the fields asked for counts as unusable.
