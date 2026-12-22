# elise-runner-cli

`elise` is a command-line program that runs Scans on your own computer. Connect it to an Elise account with `elise login` or a one-time pairing code. When someone starts a Scan and picks this computer, `elise run` clones the repo, runs `claude` on it locally and sends the report back to Elise. There is one Runner per computer.

## What you need

- Claude Code 2.1.295 or newer, installed and signed in on the computer. `elise` looks for `claude` in the usual places, then asks a login shell.
- `elise run` left running while a Scan runs.
- A way to connect: `elise login` (approve in the browser) or a pairing code. Add a Runner in Elise to get a code. A code works once and expires after 10 minutes.

## How it is built

The folder is one Cargo workspace (`Cargo.toml`, one `Cargo.lock`, one `target`) with two crates: the core (`elise-runner-core`) and the command-line program (`elise-runner-cli`, which builds the binary `elise`). The core holds pairing, login, the token store and the Scan. `cli` parses the command line, calls the core and logs the core's events (claimed, Phase started and ended with its cost and what is left of the Pool, repair started, result sent, ended). It tells the core where `claude`, `node` and the built-in Skill are (`Tools`).

| Path | What it is |
| --- | --- |
| `core/src/pairing.rs` | Enroll a code, accept or decline it, the Runner's status, unpairing. |
| `core/src/login.rs` | Log in through the browser: start a login, wait for approval, hand back the enrolled Runner. |
| `core/src/store.rs` | Where the token is kept: the keychain (each program has its own service name), an owner-only file, or a token given from outside (read only). |
| `core/src/scan/` | The work loop, one file per concern: `job.rs` (claim, watch, send the result), `audit.rs` (one Scan from clone or zip to report), `clone.rs`, `untrusted.rs` (what is taken out of the clone), `agent.rs` (the Agent run module: the `Agent` trait, what a run may do and how it ended), `claude_code/` (the `ClaudeCode` adapter behind it: `limits.rs` the tools and settings the agent runs under, `check.rs` is this Claude Code new enough to hold them, `run.rs` one `claude` run, `stream.rs` reading its stream-json output, `failure.rs` sorting a failed run), `model.rs` (which one model runs a Scan, and whether it runs at `high` effort), `phases.rs`, `checks.rs` (the validators and ledger updates), `reruns.rs` (repair, second hunt and check), `runs.rs` (read-only Agent runs: prompt on standard input, one structured answer, one retry, a time limit per run, Pool reservations, six at once; a failed Agent run is a refused login or account, a short Claude outage, a usage limit or a crash: an outage is waited out and the third in a row ends the Scan, a refused login or a usage limit starts no more runs, and all of these leave the Scan to be resumed; a crashed job runs once more and its areas are then deferred, but crashes in more than one job with no answer between end the Scan too), `agent_runs.rs` (what each Agent run spent), `kept_answers.rs` (the answers saved in the work folder, which a Resumed Scan reads instead of starting those runs again), `answer.rs` (checking a record's format, paths and line numbers), the Scan flow of ADR 0028, in which no agent manages a Phase or writes a file: `runner_phase.rs` (what its Phases share), `skill_text.rs` (the parts of the Skill its prompts copy), `recon.rs` and `recon_prompt.rs` (one run maps the repo and the Runner builds the ledger), `hunt.rs`, `hunter_prompt.rs` and `hunt_answer.rs` (one hunter for each group of planned units, its answer saved and merged as it arrives; hunting leaves 30% of the Pool for `check`), `critic.rs` (the coverage critic and what becomes of its gaps), `candidates.rs`, `merge.rs` (copies of one problem become one candidate, by code or by one Agent run, and each decision is recorded), `check.rs` and `checker_prompt.rs` (one checker for each candidate), `open_checks.rs` (short checks of earlier open problems), `report.rs` and `markdown.rs` (the Report, written from the saved records), `details.rs` and `fixes.rs` (the Scan's details and safe file fixes), `route_map.rs` (puts the routes `core/src/routes/` finds in the code into the recon map), `spend.rs` (the Pool), `partial.rs`, `resume.rs` (checkpoint and resume), `saved.rs` (the private folder for work folders, the folder lock, and listing, expiring and removing kept folders), `files.rs` (collecting what is sent), `control.rs` (events and stop), `tools.rs` (finding `claude` and `node`). |
| `core/src/providers/` | Where a Scan's code comes from: one module per provider (`github`, `gitlab`, `gitlab_sh`, `tanstack`, `upload`), the shared address rules in `address.rs`, and `mod.rs`, the only file that knows them all. A test fails when one provider's module names another's. |
| `cli/src/` | The command-line program: `args.rs` (command line, help text), `browser.rs` (opens the login link), `store.rs` (which token store a run uses), `commands.rs` (one function per command, and the log of `run`), `tools.rs` (the built-in Skill, `claude` and `node`). |
| `cli/tests/` | Process tests: the debug `elise` run against a stub engine (`support/mod.rs`). |

The Scan path (the claim, the clone, the settings file the agent runs under, the four Phases on one Pool, the validators, collecting and sending the files, stopping a Scan) is in the core, `core/src/scan/`. Its rules are in `docs/adr/0006-full-worker-and-phase-budget.md`, under "Runner Scans". A Scan uses your Claude login but not your Claude Code settings, and never reads or changes your `~/.claude` folder. Stopping `elise run` during a Scan kills `claude` and reports the Scan as failed.

The Rust tests (`cargo test -p elise-runner-core -p elise-runner-cli` in this folder) run a Scan after the clone against a stub `claude` and `node`, in the core, on a plain tokio runtime. They also run the debug `elise` as a process against a stub engine with `ELISE_RUNNER_HOME` set to a temp folder, so no test touches a keychain.

The runner status is one of `unpaired`, `revoked`, `offline` or `connected`.

## Run it

```bash
cargo build -p elise-runner-cli            # a debug `elise` in target/debug (or add --release)
pnpm --filter elise-runner-cli check       # cargo fmt --check, cargo clippy (-D warnings) and the tests of the core and the terminal program (cargo nextest when installed, else cargo test)
```

`elise` runs on macOS, Linux and Windows (x64). To find, start and read Scans for a person it uses CLI access, a separate credential the same login approval can give (scope `read` or `start`, limited by the person's Role, revocable on the dashboard; `docs/adr/0019-cli-access.md`). It never holds a person's session. Its commands, exit codes, token store order and setup are in `cli/README.md`.

## Install

On macOS (arm64 or x64) or Linux (x64 or arm64), one command installs the newest release of `elise` to `~/.local/bin` (set `ELISE_RUNNER_INSTALL_DIR` to change it):

```bash
curl -fsSL https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.sh | sh
```

Then run `elise login`. The script is `install.sh` in this folder. It takes the newest GitHub Release whose tag starts with `elise-runner-v` and downloads `elise-runner-<darwin|linux>-<arm64|x64>`. It saves the file as `elise` and removes an old `elise-runner` in the same folder, with one line saying so. Any other system is refused with a message.

On Windows (x64, PowerShell), `install.ps1` in this folder does the same: it installs `elise.exe` for your user in `%LOCALAPPDATA%\elise-runner\bin` (set `ELISE_RUNNER_INSTALL_DIR` to change it), adds that folder to your user PATH and needs no administrator rights. It needs Git for Windows installed, and `elise doctor` checks for it.

```powershell
irm https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.ps1 | iex
```

Pushing a tag `elise-runner-v<version>` (the version in `cli/Cargo.toml`) runs `.github/workflows/release-elise-runner.yml`: it builds the five binaries on native runners and publishes them on a release. Linux binaries link `libdbus` (for the keychain), so a minimal image needs `libdbus-1-3`. The scripts are checked by hand on a clean macOS, Linux and Windows computer, not by a test.

You need a Rust toolchain for `check`. `pnpm check:apps` and the pre-commit check run `check` for this folder, so a commit that touches it runs the Rust tests.

## Run Elise on a schedule

Elise has no scheduler of its own. Any computer with the Runner installed and `elise login` done once can start a Scan from cron, a release script or a git hook. A self-hosted machine that stays signed in works too. There is no hosted CI job, because a hosted job cannot sign in on its own. The Scan uses the AI login on that computer and counts toward your plan's Scans.

This crontab line scans the repository's current branch every weekday at 3 am. A Scan reads what is on origin, so push first. `--fail-on` takes `critical`, `high`, `medium`, `low` or `informational`, and `--yes` skips the question a terminal would ask.

```bash
0 3 * * 1-5 cd ~/code/my-app && elise scan . --run --wait --fail-on high --yes
```

What the exit code tells your script:

- `0` means the Scan succeeded and nothing is at or above the severity.
- `10` means the Scan succeeded and found something at or above the severity. Rejected findings do not count.
- `1` means the Scan failed.
- `7` means someone stopped the Scan from Elise.
- `9` means the Scan ended as a Partial Scan.
- `8` means `--timeout` ran out. The Scan keeps running.
- `2` means bad usage.
- `3` means this computer is not signed in.
- `4` means Elise rejected the sign-in.
- `5` means Elise could not be reached.

`elise verdict` gives a commit one answer: `pass`, `fail`, `needs_review` or `cannot_tell`. Only `pass` ships. Its exit codes report errors such as a missing sign-in, never the answer, so a script reads the answer from the JSON. This line stops a release unless the commit passes:

```bash
elise verdict . --commit "$(git rev-parse HEAD)" --json | jq -e '.verdict.verdict == "pass"'
```

## Comparing two builds

`scripts/cli-compare.mjs <old-elise> <new-elise>` runs every help page, topic, `commands` format and completions script, for the commands and topics of both binaries, and prints one line per invocation whose output or exit code differs, then `same: N differing: M` (exit 1 when any differ). `--inputs FILE` also runs the invocations in FILE and prints each side's exit code and first output line, to review bad input by eye: one per line, split on spaces, or a JSON array of arguments when the line starts with `[` (`["skill","install","--dir",""]`); blank lines and lines starting with `#` are skipped.

Both binaries must be debug builds (`cargo build -p elise-runner-cli`). Before it runs anything the script runs `ELISE_PARSE_ONLY=1 <binary> --version` on each: a debug build prints `{"parsed":"Version"}`, a release build prints `elise X.Y.Z` and the script exits 2, because a release build would use the keychain login and the production API. Every command runs with the `ELISE_*` variables removed, `ELISE_RUNNER_HOME`, `HOME`, `XDG_CONFIG_HOME` and `CLAUDE_CONFIG_DIR` set to a fresh temporary folder (deleted at the end) and `ELISE_ENGINE_URL` set to `http://127.0.0.1:9`.

## Live check

`scripts/live-check.sh` runs the CLI commands that read, triage, comment on and manage an Account against a live Elise, with `--json`, and checks each exit code and documented field: one `PASS`, `FAIL` or `SKIP` line per check, a summary, and a non-zero exit when one fails. It needs bash, `jq` and the `elise` binary, and a throwaway Account: never point it at a real one. Run `scripts/live-check.sh --help` for the groups and flags.

```bash
export ELISE_ADMIN_TOKEN=...   # CLI access with scope admin
export ELISE_READ_TOKEN=...    # CLI access with scope read
export ELISE_REPO=acme/widgets # a throwaway repo already added to that Account
scripts/live-check.sh                       # read-only: read, scopes, triage, comments
scripts/live-check.sh --write               # also manage and budget, and Signal dismissal; each change is undone
scripts/live-check.sh --only manage --write # one group
```

`ELISE_START_TOKEN` (scope start) adds one check to `scopes`, `ELISE_BIN` picks another binary, and `ELISE_BRANCH` names the branch `manage` adds, `ELISE_FINDING` (a fingerprint prefix) picks the finding `triage` and `comments` use, and the script finds `ELISE_REPO` by its exact name or URL at the start. `--with-key` runs the `key` group with `ELISE_ANTHROPIC_KEY`; it skips an Account that already has its own key unless `--force-key`. `--with-scan --yes` runs a real Scan, which spends money. The CLI cannot reopen a finding, so the triage save check skips an open finding unless `--leave-triaged`. The script never prints a token or the key; a token that shows up in the CLI's output fails a check and is redacted.
