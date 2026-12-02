# Tenant isolation and the owner connection

How the engine keeps one Account's rows away from another, which code runs outside an Account, and why. Terms: `apps/elise-engine-api/GLOSSARY.md` (Account, Tenant, Runner, Runner login, Service token, Audit trail).

## The rule

**A route that serves an Account runs its queries as that Account, inside `withTenant`.** It connects over the `HYPERDRIVE_TENANT` binding as the `elise_app` role, which has no `BYPASSRLS`. It opens one transaction and sets `app.tenant_id` to the Account ID with `set_config(..., true)`. Every table with a `tenant_id` column forces a row-level security policy on that setting. A query that forgets its tenant filter still sees only the rows of that one Account.

**Code that cannot name an Account first uses the owner connection.** That is `DATABASE_URL`, opened through `dbConnect`, `poolConnect` or `withPool`. The owner role bypasses row-level security, so each of its queries keeps its own Account filter. Every use is listed with its reason in `src/__tests__/owner-connection-uses.ts`.

## Why

**One transaction for each request.** `set_config(..., true)` lasts only until the transaction ends. Hyperdrive pools connections, so a setting made for the whole session would carry over to the next request on that connection, which may belong to another Account.

**Caching stays off on the Hyperdrive config.** Hyperdrive caches `SELECT` answers by the query text. Two Accounts send the same text with a different `app.tenant_id`, so a cached answer would reach the wrong Account.

**The tenant filter stays in the query as well.** Services take `AppDbType`, which the HTTP client, a pool and a `withTenant` transaction all satisfy. The same query can run on the owner connection, where no policy applies. Row-level security is the second check, not the only one.

**A file is checked against its Account twice.** `GET /files` keeps a row only when its tenant is the caller's and its R2 key sits under the Account's prefix. A row whose key points elsewhere is not listed, and the download refuses a key outside `accounts/{accountId}/`.

**A refusal inside `withTenant` rolls back alone.** A service that needs its writes as one unit takes `AppTxDbType`. On a pool that opens a transaction. Inside `withTenant` it opens a savepoint, so a refused insert undoes only its own writes and the service can still read and name what blocked it.

**The active-Scan lock is held for the whole `withTenant` transaction.** The routes that start a Scan use `tenantScanRepo`, which takes a transaction-scoped advisory lock for the Account before it counts live Scans. The count and the insert of one new Scan never overlap another start for the same Account.

**The Workflow's Scan writes take no lock.** The Workflow uses `neonScanRepo` on the HTTP client, where each statement is its own transaction, so a lock would end before the count. It does not need one: only the routes start a Scan, and they hold the lock.

**Sign-up and better-auth use a pool for each request.** They need transactions, and the HTTP client cannot run one. The pool is closed through `waitUntil` once the answer is sent, so its socket does not outlive the request. `withPool` does the same for every other owner job.

## What runs on the owner connection

**Requests that arrive before an Account is known.** better-auth reads users and sessions. The membership and Two-factor checks read a person's Roles across Accounts before one is chosen. `GET /me` lists the Accounts a person belongs to.

**Requests whose credential names a row, not an Account.** A Runner token names a Runner, and only the Runner row names its Account. A CLI access token names its row, and only the row names the Account and the person. A pairing code, a Runner login's device code or user code, and a team invite token are looked up before their Account is known. With no `app.tenant_id` set, the policy would hide every row they look for.

**Stripe's webhook.** It has no session, so only the event names the Account.

**Work with no request.** Workflow steps, the email queue consumer and the daily upload retention sweep. The Workflow filters by the Scan's Account. The queue filters by the IDs in its message. The sweep crosses Accounts and touches upload rows only.

**One count across Accounts.** A Lifetime checkout counts the places already taken. It reads a number and no Account's data.

## Routes that name no Account

`NOT_TENANT_ROUTES` in `src/__tests__/tenant-route-cases.ts` lists them: sign-in and sign-up, the invite link (its token is the credential), the Runner's own token and login routes, the Stripe webhook, and the developer docs. `GET /usage/plan/offers` is on the list too. It needs `x-account-id` and a Power, but its rows are the platform's catalogue, the same for every Account.

`/auth/*` mounts better-auth whole. Each built-in route with no flow here is switched off in `AUTH_DISABLED_PATHS`: email sign-up (`POST /sign-up` does it), social sign-in, and account changes or emails nothing can send.

## Tables with a `tenant_id` and no policy

- `party_master_roles` and `party_roles` hold platform Roles with a null `tenant_id` that every Account reads, and a Role check runs before any Account is set.
- `platform_runner_device_logins` is started and checked by a Runner with no session. Its `tenant_id` stays null until a signed-in member approves the login.
- `chat_bot_messages` and `chat_bot_thread_sessions` belong to the chat runtime, which has anonymous Customers and no Scan data (ADR 0001).
- `platform_invite_code_redemptions` is left from invite codes. The engine no longer writes it.

## How it is checked

- `tenant-isolation.test.ts` runs as `elise_app` with `app.tenant_id` set, the way `withTenant` does. Two Accounts may not see, change or add each other's rows. A new table with a `tenant_id` fails until it has a policy or joins the list above.
- `tenant-route-guard.test.ts` needs a cross-Account case for every mounted route that is not in `NOT_TENANT_ROUTES`. It calls each route as one Account with the other Account's IDs, on pglite as `elise_app`.
- The same test counts each file's owner connection uses against `owner-connection-uses.ts`. A new use fails until a reviewer accepts its reason in that list.
- Route tests built with `testDeps` get `noTenantDb` as `withTenant`: a stand-in database that throws on first use. A fake dep that ignores its database works, and a real query fails loudly.
