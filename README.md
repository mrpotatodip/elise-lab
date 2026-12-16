# EliseLAB

EliseLAB is a security audit your coding agent runs from the terminal. The audit runs on your own computer with your own Claude Code login, and the findings and report go to a dashboard at [eliselab.com](https://eliselab.com).

It scans GitHub, GitLab and self-hosted GitLab repositories, or an uploaded zip. Private repositories work when the Git login on that computer can read them; we store no Git token.

## Get started

1. [Create an account](https://app.eliselab.com/signup).
2. Install the `elise` CLI.

   macOS and Linux:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.sh | sh
   ```

   Windows (PowerShell):

   ```powershell
   irm https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.ps1 | iex
   ```

3. Sign in, check the setup and give your coding agent its instructions:

   ```bash
   elise login
   elise doctor
   elise skill install
   ```

4. Tell your coding agent: "scan this repository with Elise".

The computer needs Git, Node.js and Claude Code, installed and signed in. The [CLI README](apps/elise-runner-cli/cli/README.md) lists every command.

## How a scan runs

1. The dashboard or the CLI asks the engine to start a scan on one of your Runners (a computer you connected).
2. The Runner clones the repository, or takes the uploaded zip, and runs `claude` on it in four phases: recon, hunt, check and report. The audit method is a modified copy of [Cloudflare's security-audit skill](https://github.com/cloudflare/security-audit-skill).
3. The Runner sends the report and findings back. It does not upload the repository. An uploaded zip is the one case where the code is stored.
4. Findings go to Neon and report files to R2.

A finished scan does not mean the code is safe. An audit can miss a vulnerability.

## Layout

| Path | What it is |
| --- | --- |
| `apps/elise-engine-api` | The engine, a Cloudflare Worker: Hono, Effect, better-auth. Scans, accounts, teams, billing. |
| `apps/elise-frontend-web` | The dashboard: TanStack Start, port 3100. |
| `apps/elise-marketing-web` | The public site: Astro, port 3200. |
| `apps/elise-runner-cli` | The Runner and the `elise` CLI, in Rust. |
| `apps/elise-chef-api`, `apps/elise-chef-web` | Chef, an internal planning tool. Not part of the product. |
| `packages/db-elise` | Drizzle schema, Neon client, migrations. |
| `packages/contracts` | Request and response schemas shared between apps. |
| `packages/oxlint-effect` | Lint rules for Effect code. |
| `packages/chat-bot*` | Chat-bot runtime, API, React UI and durable stream. Kept on purpose, see [ADR 0001](docs/adr/0001-keep-chat-bot-packages.md). |

## Develop

You need Node.js, pnpm 10 and, for the Runner, a Rust toolchain.

```bash
pnpm install
pnpm dev
```

`pnpm dev` starts the engine (8787), the dashboard (3100) and the marketing site (3200). Before the first run, create `.dev.vars` in each app: `pnpm env:check <app>` names the keys still to set, and each app's `.env.schema` gives safe local values under `@example` ([rules](docs/standards/env.md)). The engine's `DATABASE_URL` comes from `packages/db-elise/.env`. The engine is up when this prints `401`:

```bash
curl -s -o /dev/null -w "%{http_code}" localhost:8787/me
```

`pnpm dev:stop` frees ports 8787 and 3100 if a server is left over.

Check your work:

```bash
pnpm check:apps
```

It runs type checks, lint, tests and the format check for every project. The pre-commit hook runs them on the projects you changed.

## Contributing

- Branch names start with the project folder, such as `elise-engine-api/feat/short-name`. A hook checks this.
- [`CLAUDE.md`](CLAUDE.md) lists the commands and conventions. Each app has its own.
- [`CODING_STANDARDS.md`](CODING_STANDARDS.md) points to one standards file per scope under `docs/standards/`.
- Terms are defined in [`GLOSSARY-MAP.md`](GLOSSARY-MAP.md), decisions in [`docs/adr/`](docs/adr/).

Found a bug? Open an issue. To report a vulnerability in EliseLAB itself, email the address on the [Privacy page](https://eliselab.com/privacy) instead of posting it in public.

## License

[MIT](LICENSE). Third-party code keeps its own license.
