---
name: release-runner
description: "Publish a Runner release: bump the Elise CLI version, merge it, push the elise-runner-v tag and check the five binaries."
argument-hint: "[version, e.g. 0.18.0; default: next minor]"
disable-model-invocation: true
---

A release is public: `install.sh`, `install.ps1` and the site's download buttons take the newest GitHub Release at once. The user's request to release names the version or accepts the default; ask once if neither.

## 1. Bump

The tag must equal `version` in `apps/elise-runner-cli/cli/Cargo.toml`. Pick the version: a new command, flag or behaviour change is a minor bump, a fix only is a patch.

`pnpm worktree:new elise-runner-cli/chore/release-v<x>-<y>-<z>` (dots fail the branch check), then in it change `version` in `cli/Cargo.toml` and the `elise-runner-cli` entry of `apps/elise-runner-cli/Cargo.lock`. `cargo metadata --locked --format-version 1 --manifest-path apps/elise-runner-cli/Cargo.toml` accepts the lock file.

Done when both files hold the new version and the lock check passes.

## 2. Merge

Commit, push, `gh pr create --head <branch>` with the shipped PRs in the body, link it. The code it releases was reviewed in its own PRs, so this version-only PR needs no `/code-review`. When `check` passes, `gh pr merge <n> --squash --delete-branch`.

Done when the PR reads `MERGED`; note its merge commit.

## 3. Tag

`git fetch`, confirm `git show <merge commit>:apps/elise-runner-cli/cli/Cargo.toml` has the version, then `git tag -a elise-runner-v<version> <merge commit> -m "elise-runner <version>"` and `git push origin elise-runner-v<version>`. That starts `.github/workflows/release-elise-runner.yml`; wait on it with `gh run watch <id> --exit-status` in the background (`gh run list --workflow release-elise-runner.yml -L 1` gives the id).

Done when the run succeeds and `gh release view elise-runner-v<version>` lists five assets (darwin arm64 and x64, linux arm64 and x64, windows x64 `.exe`) and is marked Latest.

## 4. Report

The version, the PR and tag, the asset sizes, and what no one has tried on the new build (a real Scan). Remove the worktree and the local branch. Record the release in the memory of each spec it ships.
