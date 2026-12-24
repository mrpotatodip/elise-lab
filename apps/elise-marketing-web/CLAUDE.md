# elise-marketing-web

Public marketing site at `eliselab.com`: Astro, static output, served from a Worker's static assets. It shares no code with the dashboard (`apps/elise-frontend-web`, `app.eliselab.com`) and talks to no API: every call to action is a link to `SITE.appUrl` (the sign-in page) or, for "Create an account", `SITE.signUpUrl` (`/signup`).

- Copy lives in `src/constants/site.ts`; pages in `src/pages/`, one `.astro` file per route, except the guides under `/docs`, which are Markdown files in `src/pages/docs/`. Read `DESIGN.md` here before a visual change: it holds the tokens, themes, type sizes and layout, and it stands alone (the dashboard's `DESIGN.md` does not apply). `src/styles/tokens.css` is this site's own file: edit it here. Copy follows the `unslop` skill.
- In text people read the brand is **EliseLAB**; the product itself says "Elise" (as in the dashboard). Don't print a claim the product can't back: no counts or customers until they exist, and a price only while the live plans table holds it. A picture with made-up data says so in its alt text (`PICTURE_LABELS`); the home page shows no visible "Example data" caption (owner, 2026-12-20).
- Positioning: Elise sells tracking and closing findings over time (memory, fix checks, the answer per commit, triage and teams). It does not sell finding vulnerabilities: the free audit skill does that. Lead copy with what stays true across scans.
- One tagline: `TAGLINE` in `site.ts`. The hero, the page title, the meta description and the link preview alt text start from it, and no other string may state a second one. The home page body stays at 600 words or fewer. `scripts/check-copy.mjs` fails both.
- Dev runs on port 3200 (`pnpm dev` starts it with the others). `pnpm check` is `astro check` and oxlint; `astro build` writes `dist/`.
- After a visible change, run `/uiux-audit` on `localhost:3200`: `check` never renders a page.
- Deploy: `pnpm --filter elise-marketing-web run deploy` (live site: ask first). The first deploy also claims the `eliselab.com` custom domain, so the apex must be free of other DNS records.
