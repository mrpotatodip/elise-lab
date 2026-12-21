# Self-host EliseLAB with Neon

Run your own engine and dashboard, with your scan records in your own [Neon](https://neon.com) database.

## Why Neon

We think Neon is the best Postgres for EliseLAB, and we run our hosted service on it.

- **It works from Cloudflare Workers.** The engine uses Neon's [serverless driver](https://neon.com/docs/serverless/serverless-driver), which talks to the database over HTTP and WebSockets. Another Postgres host would need code changes.
- **You can try a migration on a copy first.** A [Neon branch](https://neon.com/docs/introduction/branching) copies your data and schema in seconds. If the migration fails there, your scan history is untouched.
- **An idle database can stop.** Neon [scales to zero](https://neon.com/docs/introduction/scale-to-zero) when nothing queries it. A small team that scans a few times a day is idle most of the time.
- **You can start on the Free plan.** It is enough to follow this guide.

## What you get

| Part | Runs on |
| --- | --- |
| Engine (`apps/elise-engine-api`) | Cloudflare Workers |
| Dashboard (`apps/elise-frontend-web`) | Cloudflare Workers |
| Database | Neon Postgres |
| Report files | Cloudflare R2 |
| Scans | Your computer, through the `elise` CLI and your own coding agent login |

This guide does not set up scans that run in the cloud, billing or the marketing site.

## Before you start

- A Neon account.
- A Cloudflare account on the Workers Paid plan, because the engine declares a container.
- A domain on that account. The dashboard reaches the engine through it.
- [Cloudflare Email Sending](https://developers.cloudflare.com/email-service/) set up for that domain.
- Node.js, pnpm 10, a Rust toolchain, Git and a running Docker.
- Your AI tool, installed and signed in, on the computer that runs scans. The [CLI README](https://github.com/mrpotatodip/elise-lab/blob/main/apps/elise-runner-cli/cli/README.md) says which one.

```bash
git clone https://github.com/mrpotatodip/elise-lab.git
cd elise-lab
pnpm install
pnpm --filter elise-engine-api exec wrangler login
```

The examples use `api.example.com` and `app.example.com`. Use your own hostnames.

## 1. Create the Neon database

Create a project in the [Neon console](https://console.neon.tech). Pick the region closest to your users. In **Connect**, turn connection pooling off and copy the connection string of the owner role.

Put it in `packages/db-elise/.env`:

```bash
DATABASE_URL="postgresql://OWNER:PASSWORD@ep-xxx.REGION.aws.neon.tech/neondb?sslmode=require"
```

Create the tables:

```bash
pnpm --filter @repo/db-elise db:migrate
```

### Give the app role a password

EliseLAB keeps accounts apart with Postgres row-level security. The migrations create a role named `elise_app` that cannot bypass it, with no password and no login. Make a password:

```bash
openssl rand -hex 24
```

Then run this in the Neon **SQL Editor**:

```sql
ALTER ROLE elise_app LOGIN PASSWORD 'the-password-you-made';
```

The engine uses two connections:

| Connection | Role | Used for |
| --- | --- | --- |
| `DATABASE_URL` secret | owner | Sign-in and work that spans accounts |
| `HYPERDRIVE_TENANT` binding | `elise_app` | Requests for one account, limited to its rows |

### Create the first login

Add these two lines to `packages/db-elise/.env`:

```bash
SEED_OWNER_EMAIL="you@example.com"
SEED_OWNER_PASSWORD="a-long-password"
```

```bash
pnpm --filter @repo/db-elise db:seed
```

This creates one account and its owner, with the email already verified. Then give the account a plan. Without one it is on the Free plan, with a daily scan limit:

```bash
pnpm --filter @repo/db-elise db:exec "insert into tenant_subscriptions (tenant_id, plan_id, status, source) select t.id, p.id, 'active', 'grant' from tenants t, platform_master_plans p where t.slug = 'demo' and p.key = 'runner'"
```

It must print `1 row(s)`.

## 2. Create the Cloudflare resources

```bash
cd apps/elise-engine-api
pnpm exec wrangler r2 bucket create repo-scan-reports
pnpm exec wrangler queues create elise-invite-emails
pnpm exec wrangler queues create elise-invite-emails-dlq
pnpm exec wrangler hyperdrive create elise-tenant --caching-disabled true \
  --connection-string="postgresql://elise_app:APP_PASSWORD@ep-xxx.REGION.aws.neon.tech/neondb?sslmode=require"
```

Keep the Hyperdrive ID that the last command prints.

**Keep Hyperdrive caching off.** It caches `SELECT` results by query text, so a cached answer could show one account the rows of another.

## 3. Configure the engine

Edit `apps/elise-engine-api/wrangler.jsonc`:

| Setting | Change to |
| --- | --- |
| `routes[0].pattern` | `api.example.com` |
| `hyperdrive[0].id` | your Hyperdrive ID |
| `send_email[0].allowed_sender_addresses` | your sender, such as `no-reply@example.com` |
| `vars.EMAIL_FROM` | the same sender |
| `vars.DASHBOARD_URL` | `https://app.example.com` |
| `vars.AUTH_BASE_URL` | `https://api.example.com` |
| `vars.AUTH_TRUSTED_ORIGINS` | `https://api.example.com,https://app.example.com` |

Delete these:

- `vars.STRIPE_BRANDING_ICON_FILE_ID` and `vars.STRIPE_BRANDING_LOGO_FILE_ID`
- `vars.AXIOM_LOGS_URL` and `vars.AXIOM_LOGS_DATASET`
- the `ScanSandbox` line under `exports`, which retires a class your account never had

Make a secrets file **outside the repository**, such as `~/elise-secrets.env`:

```bash
DATABASE_URL="the owner connection string from step 1"
AUTH_SECRET="output of: openssl rand -hex 32"
DATA_MASTER_KEY="output of: openssl rand -base64 32"
SCAN_API_TOKEN="output of: openssl rand -hex 32"
```

**Store `DATA_MASTER_KEY` somewhere safe.** It locks every account's data key. If you lose it, the sealed text in your database cannot be read again.

Deploy, then delete the secrets file:

```bash
pnpm exec wrangler deploy --secrets-file ~/elise-secrets.env
rm ~/elise-secrets.env
```

This prints `401` when the engine is up:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.example.com/me
```

## 4. Deploy the dashboard

In `apps/elise-frontend-web/wrangler.jsonc`, set `routes[0].pattern` to `app.example.com` and `vars.ELISE_ENGINE_URL` to `https://api.example.com`. Then:

```bash
cd ../elise-frontend-web
pnpm exec vite build
pnpm exec wrangler deploy
```

Open `https://app.example.com` and sign in with the login from step 1.

## 5. Connect your computer

A release build of the `elise` CLI talks only to the hosted EliseLAB, so build your own. In `apps/elise-runner-cli/core/src/engine.rs`, change the two addresses:

```rust
const ENGINE_URL: &str = "https://api.example.com";
const DASHBOARD_URL: &str = "https://app.example.com";
```

```bash
cd ../elise-runner-cli
cargo build --release -p elise-runner-cli
./target/release/elise login
./target/release/elise doctor
./target/release/elise skill install
```

Linux needs the `libdbus` development package to build.

Put `target/release/elise` on your `PATH`. Then tell your coding agent: "scan this repository with Elise".

## Optional

- **Sign-up form.** Create a [Turnstile](https://developers.cloudflare.com/turnstile/) widget. Set `TURNSTILE_SECRET_KEY` on the engine and `TURNSTILE_SITE_KEY` on the dashboard, both with `wrangler secret put`. Without them, nobody can sign up on their own.
- **Other settings.** [`apps/elise-engine-api/.env.schema`](https://github.com/mrpotatodip/elise-lab/blob/main/apps/elise-engine-api/.env.schema) describes every engine variable and secret.

## Update

Keep your `wrangler.jsonc` and `engine.rs` changes on your own branch, and merge new releases into it:

```bash
git pull origin main
pnpm install
pnpm --filter @repo/db-elise db:migrate
pnpm --filter elise-engine-api exec wrangler deploy
pnpm --filter elise-frontend-web exec vite build
pnpm --filter elise-frontend-web exec wrangler deploy
```

Before `db:migrate`, create a branch of your production database in the Neon console. Run the migration against the branch first by putting its connection string in `packages/db-elise/.env`. If it passes, put the production string back and run it again.

Secrets stay on the Worker between deploys. Rebuild the CLI as in step 5.
