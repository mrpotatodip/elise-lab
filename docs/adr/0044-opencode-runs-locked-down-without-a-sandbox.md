---
status: accepted
---

# opencode runs locked down, with no sandbox of the Runner's own

A Scan reads code nobody trusts, and opencode's own security policy says that it does not sandbox the agent and that its permission system is not built for security isolation. We decided that a Scan on opencode is locked down in the same way a Scan on Claude Code is, and that the Runner adds no sandbox for either. Terms: Agent, Runner, Scan in `apps/elise-engine-api/GLOSSARY.md`.

The lock-down has four parts:

- **Permissions.** Everything is denied, then reading, listing and searching files are allowed, and only for a run that has file access. A run without file access gets no tools at all.
- **Clean clone.** Before the first run the Runner removes every symlink and every file opencode takes instructions or settings from, at any depth: `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `.opencode`, `.claude`, `.agents`, `opencode.json` and `opencode.jsonc`. This is required: switching project settings off does not stop a nested instruction file from being loaded when the model reads that folder.
- **Private run.** Each run uses its own private server (`--standalone`), its own home, settings, data and state folders, and an archived session. The Runner clears the environment and passes on only the path, the proxy and certificate variables. Sharing, plugins and automatic updates are off. After the run the folders are deleted. The person's sessions, settings and shared server are not touched.
- **Tested versions only.** opencode versions 1 and 2 write permissions differently, and opencode updates itself (one computer went from 1.18 to 2.7 between two commands). The Runner accepts only the tested range, 2.7.x. It checks that range and the options it needs before the first run of each Scan, and the version again before every run, so a Scan stops when opencode changes under it. A check that fails or gets no answer refuses the Scan. The Runner never updates opencode.

## The login

A private data folder holds no login. Before a run the Runner reads the person's own opencode login file, copies only the entry of the run's provider into the private data folder, readable by the person alone, and deletes it with the folder. The person's file is only read. A login that opencode keeps only in its own database is not found, and the Scan stops as signed out; handing that over is not solved yet.

The login stays out of reach of the model because the private folders lie outside the clone, a run's permissions deny every path outside the clone, and the clone has no symlinks.

## What this leaves

The permissions are the one layer. Claude Code's are the same kind of layer, and the Runner had no other for either Agent. If opencode's permissions fail, nothing else holds, which is why the version is pinned, the clone is cleaned and the first ticket of the work, a gate (#1265), tested the permissions on 2.7.0 before any of this was built.

## Considered options

- A sandbox of the Runner's own for the program: rejected by the owner on 2026-12-30. It was ticket #1266 and is dropped.
- Accept any opencode version: rejected, a changed permission format can open a gap with no sign.
- Share the person's own opencode server and settings: rejected, it would load their plugins, connected apps and rules into a Scan and leave sessions in their history.

## Consequences

- opencode is not offered to people yet. A debug build can choose it, and no release build can.
- The model list, `high` effort names, prices and the data terms rule come with #1268, and with them the cost and the Budget cap. Until then a run reports the cost opencode states and no cap is passed to it.
- A model that gives no usable answer in the first runs stops the Scan early with a message that names opencode, the provider and the model.
