# GitHub Apps: what an app can do on a pull request

Research for map #1136 (stage 3). Read on 2026-12-23 from docs.github.com. Read-only: no app was registered or installed, nothing was tested against GitHub.

Compare with the TanStack Source findings: branch `root/research/source-app`, `docs/research/source-app.md`.

## What fits the map's decisions

- **Status.** An app creates a check run on a commit: `queued` or `in_progress` while waiting or scanning, then a conclusion such as `success`, `failure` or `action_required`. Only apps can write check runs. A check belongs to one commit, so a new push starts with none. [checks]
- **Blocking.** A ruleset can require the check and name the app as its expected source, so nobody else can set it. [rules]
- **Card.** Check output has a summary and details in Markdown (65,535 characters each), a link to the app's site, line annotations (50 per request) and up to 3 buttons. A button click sends `check_run.requested_action`. [runs]
- **Trigger.** `pull_request` has `opened`, `synchronize`, `reopened`, `ready_for_review` and `converted_to_draft`. It needs "Pull requests: read". [events]
- **Permissions.** "Checks: write" and "Pull requests: read". "Pull requests: read" covers listing the changed files. Code access is not needed while the Runner clones and computes the diff. [perms]

## Where GitHub differs from Source

1. **Required checks on private repos need a paid GitHub plan.** Rulesets work in public repos on GitHub Free, and in private repos only on Pro, Team or Enterprise Cloud. On a free private repo the check can show but cannot block. [plans]
2. **`neutral` and `skipped` count as passing.** A partial, failed or unapproved Scan must never use them. [troubleshoot]
3. **Merge queue needs extra work.** The queue sends `merge_group` (permission "Merge queues: read") and waits for the required check on a temporary branch. An app that does not answer stalls the queue. Queues exist only for organization repos: public ones, or private ones on Enterprise Cloud. [queue]
4. **Failed webhooks are not redelivered automatically.** Source retries for about a day. Elise must find and redeliver, or reconcile, on its own. Answer within 10 seconds. [hooks]
5. **The setup URL's `installation_id` can be spoofed.** Verify it with a short-lived user token, as the retired ADR 0005 flow did. That needs the app's client ID and secret as Worker secrets. [setup]
6. **A check left incomplete for 14 days becomes `stale`.** This matters for "pending while no Runner is connected". [using]
7. **Setup order.** A check must have completed successfully in the repo within the past 7 days before a person can pick it as required. [troubleshoot]

## Limits

- Installation tokens: at least 5,000 requests an hour, up to 12,500, or 15,000 on Enterprise Cloud. [limits]
- Webhook payloads are capped at 25 MB. [events]
- The changed-files list returns at most 3,000 files. [pulls]

## Not answered by the pages read

- Forks: the checks API does not see pushes in a fork and returns an empty `pull_requests` list. Whether a check run on a fork's head commit shows and satisfies the rule on the base repo must be tested.
- What a required check shows while the app is suspended or uninstalled.
- Whether naming the app as expected source works with "Checks: write" alone. The ruleset page says the app needs `statuses:write` and a recent check run. Test before choosing permissions.
- Who can press a check button. Treat the click's sender as unverified until Source and GitHub people are linked to Elise Accounts.

## Sources

All under https://docs.github.com/en/

- [checks] rest/guides/using-the-rest-api-to-interact-with-checks
- [runs] rest/checks/runs
- [using] rest/guides/using-the-rest-api-to-interact-with-checks
- [rules] repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- [plans] repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- [troubleshoot] pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks
- [queue] repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue
- [events] webhooks/webhook-events-and-payloads
- [hooks] webhooks/using-webhooks/handling-failed-webhook-deliveries, webhooks/using-webhooks/best-practices-for-using-webhooks
- [setup] apps/creating-github-apps/registering-a-github-app/about-the-setup-url
- [perms] rest/authentication/permissions-required-for-github-apps
- [limits] rest/using-the-rest-api/rate-limits-for-the-rest-api
- [pulls] rest/pulls/pulls
