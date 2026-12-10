# elise-runner-cli

Elise Runner is a small desktop app (Tauri 2, Rust and TypeScript) that runs a scan on your own computer. You pair it with an Elise account using a one-time code. When someone starts a scan and picks this computer, the app clones the repo, runs `claude` on it locally, and sends the report back to Elise.

## What you need

- Claude Code 2.1.295 or newer, installed and signed in on the computer. The app looks for `claude` in the usual places, then asks a login shell.
- The app kept open while a scan runs.
- A pairing code. Add a runner in Elise to get one. A code works once and expires after 10 minutes. After a code works, the app names the account and waits: nothing is saved, and no scan can run, until you press Connect.

## How it is built

The page never holds the API token. Rust keeps it in the system keychain and makes every call to Elise. The page asks Rust through Tauri commands in `src/api.ts` and draws what comes back.

The folder is one Cargo workspace (`Cargo.toml`, one `Cargo.lock`, one `target`) with three crates: the core (`elise-runner-core`), the desktop app (`elise-runner-desktop`, bundled as "Elise Runner" with the executable `elise-runner` through `mainBinaryName`) and the headless Runner (`elise-runner-cli`, which builds the binary `elise`). Everything a Runner does apart from drawing a window is in the core crate, which has no Tauri dependency. The desktop app is a thin shell over it: window, tray and commands. It tells the core where `claude`, `node` and the bundled skills are (`Tools`, from the app's resource folder), and turns the core's events (claimed, Phase started and ended with its cost and what is left of the pool, repair started, result sent, ended) into its activity.

| Path | What it is |
| --- | --- |
| `src/` | The page: `main.ts`, `views.ts`, `api.ts` (the Tauri commands), `copy.ts` (every string the user reads). |
| `core/src/pairing.rs` | Enroll a code, accept or decline it, the Runner's status, unpairing. |
| `core/src/login.rs` | Log in through the browser: start a login, wait for approval, hand back the enrolled Runner. |
| `core/src/store.rs` | Where the token is kept: the keychain (each program has its own service name), an owner-only file, or a token given from outside (read only). |
| `core/src/scan/` | The work loop, one file per concern: `job.rs` (claim, watch, send the result), `audit.rs` (one Scan from clone or zip to report), `clone.rs`, `untrusted.rs` (what is taken out of the clone), `agent.rs` (the Agent run module: the `Agent` trait, what a run may do and how it ended), `claude_code/` (the `ClaudeCode` adapter behind it: `limits.rs` the tools and settings the agent runs under, `check.rs` is this Claude Code new enough to hold them, `run.rs` one `claude` run, `stream.rs` reading its stream-json output, `failure.rs` sorting a failed run), `phases.rs`, `checks.rs` (the validators and ledger updates), `reruns.rs` (repair, second hunt and check), `runs.rs` (read-only Agent runs: prompt on standard input, one structured answer, one retry, a time limit per run, Pool reservations, six at once; a failed Agent run is a refused login or account, a short Claude outage, a usage limit or a crash: an outage is waited out and the third in a row ends the Scan, a refused login or a usage limit starts no more runs, and all of these leave the Scan to be resumed; a crashed job runs once more and its areas are then deferred, but crashes in more than one job with no answer between end the Scan too), `agent_runs.rs` (what each Agent run spent), `kept_answers.rs` (the answers saved in the work folder, which a Resumed Scan reads instead of starting those runs again), `answer.rs` (checking a record's format, paths and line numbers), the Scan flow of ADR 0028, in which no agent manages a Phase or writes a file: `runner_phase.rs` (what its Phases share), `skill_text.rs` (the parts of the Skill its prompts copy), `recon.rs` and `recon_prompt.rs` (one run maps the repo and the Runner builds the ledger), `hunt.rs`, `hunter_prompt.rs` and `hunt_answer.rs` (one hunter for each group of planned units, its answer saved and merged as it arrives; hunting leaves 30% of the Pool for `check`), `critic.rs` (the coverage critic and what each Profile does with its gaps), `candidates.rs`, `merge.rs` (copies of one problem become one candidate, by code or by one Agent run, and each decision is recorded), `check.rs` and `checker_prompt.rs` (one checker for each candidate), `open_checks.rs` (short checks of earlier open problems), `report.rs` and `markdown.rs` (the Report, written from the saved records), `details.rs` and `fixes.rs` (the Scan's details and safe file fixes), `route_map.rs` (puts the routes `core/src/routes/` finds in the code into the recon map), `spend.rs` (the Pool), `partial.rs`, `resume.rs` (checkpoint and resume), `saved.rs` (the private folder for work folders, the folder lock, and listing, expiring and removing kept folders), `files.rs` (collecting what is sent), `control.rs` (events and stop), `tools.rs` (finding `claude` and `node`). |
| `core/src/providers/` | Where a Scan's code comes from: one module per provider (`github`, `gitlab`, `gitlab_sh`, `upload`), the shared address rules in `address.rs`, and `mod.rs`, the only file that knows them all. A test fails when one provider's module names another's. |
| `src-tauri/src/lib.rs` | The desktop app: the commands, the pending pairing, the activity, the tray. |
| `cli/src/` | The headless Runner: `args.rs` (command line, help text), `browser.rs` (opens the login link), `store.rs` (which token store a run uses), `commands.rs` (one function per command, and the log of `run`), `tools.rs` (the built-in Skill, `claude` and `node`). |
| `cli/tests/` | Process tests: the debug `elise` run against a stub engine (`support/mod.rs`). |

The app has no Scan path of its own. The Scan path (the claim, the clone, the settings file the agent runs under, the four Phases on one Pool, the validators, collecting and sending the files, stopping a Scan) is in the core, `core/src/scan/`, and the headless Runner runs the same code. Its rules are in `docs/adr/0006-full-worker-and-phase-budget.md`, under "Runner Scans". A Scan from this app uses your Claude login but not your Claude Code settings, and never reads or changes your `~/.claude` folder: that is the core's rule, not this app's. Quitting the app during a Scan kills `claude` and sends no result.

The Rust tests (`cargo test -p elise-runner-core -p elise-runner-cli` in this folder; the desktop crate is left out because it needs the system's GTK libraries to build, and has no tests) run a Scan after the clone against a stub `claude` and `node`, in the core, on a plain tokio runtime, and run the debug `elise` as a process against a stub engine with `ELISE_RUNNER_HOME` set to a temp folder, so no test touches a keychain.

The runner status is one of `unpaired`, `revoked`, `offline` or `connected`. The activity is `idle`, `running` or `finished`.

## Run it

```bash
pnpm --filter elise-runner-cli app:dev     # tauri dev
pnpm --filter elise-runner-cli app:build   # tauri build
pnpm --filter elise-runner-cli check       # tsc --noEmit, cargo fmt --check, cargo clippy (-D warnings) and the tests of the core and the terminal program (cargo nextest when installed, else cargo test)
```

## The headless Runner

`elise` does what the desktop app does without a window, on macOS, Linux and Windows (x64). The desktop app is not built for Windows. It is its own Runner with its own token, so on one computer it and the desktop app are two Runners. To find, start and read Scans for a person it uses CLI access, a separate credential the same login approval can give (scope `read` or `start`, limited by the person's Role, revocable on the dashboard; `docs/adr/0019-cli-access.md`). It never holds a person's session. Its commands, exit codes, token store order and setup are in `cli/README.md`. Build it with `cargo build -p elise-runner-cli` (or `--release`).

### Install

On macOS (arm64 or x64) or Linux (x64 or arm64), one command installs the newest release of the headless Runner to `~/.local/bin` (set `ELISE_RUNNER_INSTALL_DIR` to change it):

```bash
curl -fsSL https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.sh | sh
```

Then run `elise login`. The script is `install.sh` in this folder. It takes the newest GitHub Release whose tag starts with `elise-runner-v` and downloads `elise-runner-<darwin|linux>-<arm64|x64>`. It saves the file as `elise` and removes an old `elise-runner` in the same folder, with one line saying so. Any other system is refused with a message.

On Windows (x64, PowerShell), `install.ps1` in this folder does the same: it installs `elise.exe` for your user in `%LOCALAPPDATA%\elise-runner\bin` (set `ELISE_RUNNER_INSTALL_DIR` to change it), adds that folder to your user PATH and needs no administrator rights. It needs Git for Windows installed, and `elise doctor` checks for it.

```powershell
irm https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.ps1 | iex
```

Pushing a tag `elise-runner-v<version>` (the version in `cli/Cargo.toml`) runs `.github/workflows/release-elise-runner.yml`: it builds the five binaries on native runners and publishes them on a release. Linux binaries link `libdbus` (for the keychain), so a minimal image needs `libdbus-1-3`. The scripts are checked by hand on a clean macOS, Linux and Windows computer, not by a test.

You need a Rust toolchain for `app:dev`, `app:build` and `check`. `pnpm check:apps` and the pre-commit check run `check` for this folder, so a commit that touches it runs the Rust tests.

### Comparing two builds

`scripts/cli-compare.mjs <old-elise> <new-elise>` runs every help page, topic, `commands` format and completions script, for the commands and topics of both binaries, and prints one line per invocation whose output or exit code differs, then `same: N differing: M` (exit 1 when any differ). `--inputs FILE` also runs the invocations in FILE and prints each side's exit code and first output line, to review bad input by eye: one per line, split on spaces, or a JSON array of arguments when the line starts with `[` (`["skill","install","--dir",""]`); blank lines and lines starting with `#` are skipped.

Both binaries must be debug builds (`cargo build -p elise-runner-cli`). Before it runs anything the script runs `ELISE_PARSE_ONLY=1 <binary> --version` on each: a debug build prints `{"parsed":"Version"}`, a release build prints `elise X.Y.Z` and the script exits 2, because a release build would use the keychain login and the production API. Every command runs with the `ELISE_*` variables removed, `ELISE_RUNNER_HOME`, `HOME`, `XDG_CONFIG_HOME` and `CLAUDE_CONFIG_DIR` set to a fresh temporary folder (deleted at the end) and `ELISE_ENGINE_URL` set to `http://127.0.0.1:9`.

### Live check

`scripts/live-check.sh` runs the CLI commands that read, triage, comment on and manage an Account against a live Elise, with `--json`, and checks each exit code and documented field: one `PASS`, `FAIL` or `SKIP` line per check, a summary, and a non-zero exit when one fails. It needs bash, `jq` and the `elise` binary, and a throwaway Account: never point it at a real one. Run `scripts/live-check.sh --help` for the groups and flags.

```bash
export ELISE_ADMIN_TOKEN=...   # CLI access with scope admin
export ELISE_READ_TOKEN=...    # CLI access with scope read
export ELISE_REPO=acme/widgets # a throwaway repo already added to that Account
scripts/live-check.sh                       # read-only: read, scopes, triage, comments
scripts/live-check.sh --write               # also manage and budget, and Signal dismissal; each change is undone
scripts/live-check.sh --only manage --write # one group
```

`ELISE_START_TOKEN` (scope start) adds one check to `scopes`, `ELISE_BIN` picks another binary, and `ELISE_BRANCH` names the branch `manage` adds, `ELISE_FINDING` (a fingerprint prefix) picks the finding `triage` and `comments` use, and the script finds `ELISE_REPO` by its exact name or URL at the start. `--with-key` runs the `key` group with `ELISE_ANTHROPIC_KEY`; it skips an Account that already has its own key unless `--force-key`. `--with-scan --yes` runs a real quick Scan, which spends money. The CLI cannot reopen a finding, so the triage save check skips an open finding unless `--leave-triaged`. The script never prints a token or the key; a token that shows up in the CLI's output fails a check and is redacted.
