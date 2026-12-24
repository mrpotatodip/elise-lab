# CLAUDE.md

The Runner: one Cargo workspace with `core` (pairing, login, the token store and the Scan), `cli` (the `elise` binary) and `bench` (a maintainer's local benchmark, `bench/README.md`). There is one Runner per computer. How it is built: `README.md`. CLI commands, tokens and debug variables: `cli/README.md`.

## Commands

```bash
pnpm --filter elise-runner-cli check                  # cargo fmt, clippy (-D warnings) and the core and cli tests (cargo nextest when installed, else cargo test)
cargo test -p elise-runner-cli --test it ledger::     # one test file, from this folder; list a new file in cli/tests/main/it.rs
pnpm --filter elise-runner-cli runner:install-local   # build this checkout's `elise` and install it over ~/.local/bin/elise: ask first. `elise --version` then names the commit
```

- Install a test build with `runner:install-local` only: copying over the installed binary on macOS gets it killed (exit 137).
- A Scan's work folder is `elise-runner/work/eliselab-runner-<scan id>` in the person's local data folder: `out/` holds the ledger and findings, `agent*.log` the agent's output. A failed Scan keeps it for 14 days (`elise work`); a succeeded and sent one deletes it. `elise scan show <id>` prints its path while it is there.
- Totals per Phase of a Scan: `elise trace <id> --summary`.
- Each worktree keeps its own `target/`. Pointing two checkouts at one `CARGO_TARGET_DIR` makes Cargo treat the other checkout's build as fresh and run its code.

## Rules

- A PR that changes the Runner or the `full` Skill gets `/code-review` (the repo skill) before it merges, also when the work was done without subagents. Standards: `docs/standards/runner.md`.
- The `full` Skill (`../elise-engine-api/skills/security-audit/`) is built into the binary, so a Skill edit is a Runner change.
