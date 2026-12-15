# A Runner starts Scans only for its owner

Status: accepted. Terms: `apps/elise-engine-api/GLOSSARY.md` (Runner, Runner owner, Paired Runner, Connected Runner, CLI access).

A Runner Scan runs on one person's computer, with that person's files, git login and Claude login. Until now the engine checked only that the Runner belongs to the Account, so any member could start a Scan on a teammate's Runner, from the dashboard or with an `elc_` token whose request names any `runner_id` of the Account.

**The rule.** Only the Runner owner (`tenant_runners.created_by`) can start a Scan on a Runner. `queueScanSvc` checks it for every route that queues a Runner job: create, resume and fix-check. A Runner that is not the caller's gets the same refusal as a Runner of another Account (`RUNNER_JOB_NOT_CONNECTED`), so a teammate's Runner cannot be found by guessing IDs. An admin has no exception. A request with no person (the shared `SCAN_API_TOKEN` path) cannot start a Runner Scan.

**What follows.**

- The Runner list gains `mine: boolean` (additive, `@repo/contracts/elise`). The dashboard's Runner picker lists only the caller's Runners and shows Start Scan only for an owned Connected Runner. Settings still lists every Runner of the Account for admins.
- There is no transfer of ownership. The engine has no remove-member route yet. When one is built, it must revoke the Runners the member owns in the same transaction, with an audit-trail entry (#963). Until then a left person's Runner can be revoked by an admin in Settings.
- Deploy order: engine first, then dashboard (`docs/standards/contracts.md` section 5). Until the dashboard deploys, a teammate's Runner in the old picker gets the refusal message.

**Considered options.**

- Keep Account-wide use and trust the team. Rejected: a Scan reads the owner's machine under the owner's credentials.
- Let admins use any Runner. Rejected: the risk is the same, and the admin Role says nothing about the machine's owner.
- Start Scans only from the CLI. Rejected: a person with their own Connected Runner can reasonably start from the dashboard.

**Non-goal: a shared Runner.** A Runner on a shared build server is usable only by whoever paired it, and it stops when that person leaves. A shared Runner needs its own spec and its own rule about who may use it.
