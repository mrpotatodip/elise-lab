// The one tagline: the hero headline, the page title, the first sentence of the meta
// description and the link preview's alt text all start from it.
export const TAGLINE = "Security findings that stay fixed.";

// What Elise does, in one sentence, reused by the hero, the meta description and the link preview.
const PROMISE = "Elise remembers every finding, re-checks each fix and tells you whether a commit can ship.";

export const SITE = {
  name: "EliseLAB",
  // The wordmark next to the logo in the nav and the link preview: the product's own short name, as in the dashboard.
  logoName: "Elise",
  title: `${TAGLINE} · EliseLAB`,
  // The meta description: short, and plain text.
  description: `${TAGLINE} Your coding agent runs the audit on your computer. ${PROMISE}`,
  // The link preview's alt text.
  ogImageAlt: `${TAGLINE} ${PROMISE}`,
  appUrl: "https://app.eliselab.com",
  // The app's own sign-up page (route /signup). appUrl lands on the sign-in page.
  signUpUrl: "https://app.eliselab.com/signup",
} as const;

// Every scan runs this skill as published (the engine pins it in skills-lock.json).
export const CLOUDFLARE_SKILL_URL = "https://github.com/cloudflare/security-audit-skill";

// The public repository holds the dashboard, the engine, the Runner and this site, under the MIT license
// (LICENSE at its root). Secrets and customer data are not in it.
export const SOURCE_URL = "https://github.com/mrpotatodip/elise-lab";

export const OPEN_SOURCE = {
  title: "Open source",
  note: "Everything in EliseLAB is in one public repository under the MIT license: the Runner that audits your code, the dashboard, the engine behind it and this site. You can read it, run it and copy it.",
  points: [
    {
      title: "The Runner",
      text: "The program that reads your code runs on your computer. Its source is public, and a public GitHub workflow builds each Runner download from it.",
    },
    {
      title: "The audit method",
      text: "Every scan runs Cloudflare's open-source security-audit skill. Our copy is in the repository with a list of the four files we changed, so you can compare it with the original.",
    },
    {
      title: "The dashboard and engine",
      text: "The code that runs eliselab.com is in the repository too. You can see how we decide whether a commit can ship, how we store findings and what each page shows. Passwords, keys and customer data are not in it.",
    },
  ],
  licenseLabel: "MIT license",
} as const;

// The nav and footer on every page. Sections of the home page are
// linked as "/#id", so the same link works on every page. Sign in and Start free are the app's URLs.
export const NAV = {
  links: [
    { label: "How it works", href: "/#how-it-works" },
    { label: "Pricing", href: "/#pricing" },
    { label: "Install", href: "/install" },
    { label: "Docs", href: "/docs" },
    { label: "FAQ", href: "/faq" },
  ],
  signIn: "Sign in",
} as const;

// The sponsor: in the footer, in its own section on the home page and on /sponsors.
export const SPONSOR = {
  label: "Sponsored by",
  name: "Neon",
  href: "https://neon.com",
  // The home section's heading; the last word is set in the serif italic.
  heading: "Our",
  headingEmphasis: "sponsors",
  title: "Neon stores our scan records",
  text: "The hosted service runs on Neon Postgres, and Neon sponsors EliseLAB through its Open Source Program.",
  visitLabel: "Visit Neon",
  selfHostLabel: "Self-host with Neon",
  joinTitle: "Sponsor EliseLAB",
  joinLabel: "GitHub Sponsors",
  joinHref: "https://github.com/sponsors/mrpotatodip",
} as const;

export const SPONSORS_PAGE = {
  title: "Sponsors",
  description: "Neon sponsors EliseLAB through the Neon Open Source Program.",
  intro: "EliseLAB is open source. Sponsors help pay for the work on it.",
} as const;

export const FOOTER = {
  links: [
    { label: "Sponsors", href: "/sponsors" },
    { label: "Install", href: "/install" },
    { label: "Docs", href: "/docs" },
    { label: "FAQ", href: "/faq" },
    { label: "Open source", href: "/open-source" },
    { label: "Self-host", href: "/self-host" },
    { label: "GitHub", href: SOURCE_URL },
    { label: "Privacy", href: "/privacy" },
    { label: "Terms", href: "/terms" },
    { label: "Sign in", href: SITE.appUrl },
  ],
} as const;

// The hero: the tagline, one subline, two buttons and one trust link.
// "Start free" goes to sign-up, "See how it works" to the How it works section. The trust link
// is "Where your code goes" on /faq.
export const HERO = {
  title: TAGLINE,
  // The end of the title that the hero sets in the serif italic. It must end the tagline (check-copy).
  titleEmphasis: "stay fixed.",
  subline: `Your coding agent runs the audit. ${PROMISE}`,
  startLabel: "Start free",
  howLabel: "See how it works",
  trustLink: "Where your code goes",
} as const;

// What a screen reader gets for each picture. The pictures themselves are hidden from it.
export const PICTURE_LABELS = {
  overview:
    "The Overview page of the Elise dashboard, with example data. Seven findings are open and nothing that was fixed has come back. Below are the repositories to look at first and the latest scans.",
  steps:
    "A terminal, with example data, in three steps. elise login signs this computer in. The coding agent is asked to scan acme/notes-app with Elise and reports 6 findings. It fixes three, and the fix check reads 1 fix seen, 1 still there and 1 can't tell.",
  rail: "A small terminal, with example data. elise finding shows where the fix goes: a visitor opens the user list, the route skips the sign-in check, and a stranger can read every user's email and token. The fix on that route stops it.",
  ship: "The Ready to ship? card of the Elise dashboard, with example data. The answer for one commit on main is Clear to ship, and nothing open blocks it.",
} as const;

// The home page body: the problem, three values, three steps, three trust
// lines and the closing. One idea per sentence, the dashboard's own words, nothing the product does
// not do. A `backtick` span is set in the mono font. The detail lives on /install and /faq.
export const PROBLEM = {
  title: "Why not just ask your coding agent?",
  // The end of the title that the page sets in the serif italic, as in the hero.
  titleEmphasis: "your coding agent?",
  // The answer opens the right column, in the serif italic; the text follows it.
  answer: "You can.",
  text: "But one audit gives you a report, and a week later you can't tell what's new, what you fixed or what came back. Elise keeps that record, with your decisions and comments on each finding.",
} as const;

export const VALUES = {
  title: "What Elise adds",
  // The end of the title that the page sets in the serif italic, as in the hero.
  titleEmphasis: "adds",
  items: [
    {
      title: "Remembers",
      text: "Every finding shows as new, fixed or returned. Elise compares each scan with the one before it.",
    },
    {
      title: "Re-checks fixes",
      text: "Elise checks each fix against the problem it was meant to close.",
    },
    {
      title: "One answer per commit",
      text: 'Each commit gets one answer to "Ready to ship?"',
    },
  ],
} as const;

export const STEPS = {
  title: "How it works",
  // The end of the title that the page sets in the serif italic, as in the hero.
  titleEmphasis: "works",
  items: [
    "Install the Elise CLI and run `elise login`.",
    "Tell your coding agent to scan this repository with Elise.",
    "Fix what it found and let Elise check the fix.",
  ],
  link: "Full setup",
  href: "/install",
} as const;

export const TRUST = {
  title: "Trust",
  lines: [
    "For a git repository, your code stays on your computer.",
    "Elise tells your coding agent to ask before it starts a scan, commits or pushes.",
    "Open source under the MIT license.",
  ],
  links: [
    { label: "Install", href: "/install" },
    { label: "FAQ", href: "/faq" },
    { label: "Open source", href: "/open-source" },
  ],
} as const;

export const CLOSING = {
  title: "Try it on one repository",
  // The end of the title, set in the serif italic.
  titleEmphasis: "one repository",
  button: "Start free",
  commandLabel: "Install the Elise CLI",
} as const;

// Under "Get the Runner". The command and the releases page are the ones the dashboard's Getting
// started guide shows (GETTING_STARTED_INSTALL_COMMAND and GETTING_STARTED_DESKTOP_URL), so keep them equal.
// The site offers the Runner as the `elise` binary.
// The download buttons follow the newest release, as install.sh and install.ps1 do, so a release
// needs no site change (the file names come from .github/workflows/release-elise-runner.yml).
const RUNNER_RELEASES = "https://github.com/mrpotatodip/elise-lab/releases";
const runnerFile = (asset: string) => `${RUNNER_RELEASES}/latest/download/${asset}`;

// The /docs page: the list of guides. Each guide is a Markdown file in src/pages/docs.
export const DOCS_PAGE = {
  title: "Docs",
  description: "Guides to the Elise dashboard and the Elise CLI.",
  intro:
    "Each guide covers one task, in the dashboard and in the Elise CLI. Both work on the same findings, so you can switch between them.",
  installTitle: "Install the Elise CLI",
  installText: "Install it on macOS, Linux or Windows, sign in and run scans on a schedule.",
} as const;

// The /self-host page. Its text is docs/self-hosting.md.
export const SELF_HOST_PAGE = {
  title: "Self-host EliseLAB with Neon",
  description: "Run your own EliseLAB engine and dashboard, with your scan records in your own Neon database.",
} as const;

// The /install page. Its copy is the setup copy the home page held, with the program called the Elise CLI.
// The heading of the section list on the inner pages (Legal.astro).
export const ON_THIS_PAGE = "On this page";

export const INSTALL_PAGE = {
  title: "Install the Elise CLI",
  description:
    "Install the Elise CLI on macOS, Linux or Windows, sign in, and give your coding agent its instructions.",
} as const;

export const RUNNER = {
  note: "Install the Elise CLI, sign it in to your account, then give your coding agent its instructions. The audit runs on your own computer.",
  installTitle: "Install",
  signInTitle: "Sign in and check",
  systemsLabel: "Your system",
  unixTab: "macOS and Linux",
  windowsTab: "Windows",
  downloadSummary: "Or download the file for your system",
  downloadsLabel: "Download the latest Elise CLI",
  // A browser cannot tell Apple silicon from Intel, so every build gets its own button.
  downloads: [
    { label: "macOS, Apple silicon", href: runnerFile("elise-runner-darwin-arm64") },
    { label: "macOS, Intel", href: runnerFile("elise-runner-darwin-x64") },
    { label: "Linux, x64", href: runnerFile("elise-runner-linux-x64") },
    { label: "Linux, arm64", href: runnerFile("elise-runner-linux-arm64") },
    { label: "Windows, x64 (new)", href: runnerFile("elise-runner-windows-x64.exe") },
  ],
  // A note is a list of parts: a string is plain text, { code } is set in the mono font.
  downloadNote: [
    "macOS and Linux don't mark a downloaded file as runnable. Run ",
    { code: "chmod +x" },
    " on it, and if macOS refuses to open it, run ",
    { code: "xattr -d com.apple.quarantine" },
    " on it. Then move it onto your PATH as ",
    { code: "elise" },
    ". On Windows, rename the file to ",
    { code: "elise.exe" },
    " and put it in a folder on your PATH.",
  ],
  commandLabel: "In a terminal",
  command:
    "curl -fsSL https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.sh | sh",
  windowsCommandLabel: "In PowerShell",
  windowsCommand:
    "irm https://raw.githubusercontent.com/mrpotatodip/elise-lab/main/apps/elise-runner-cli/install.ps1 | iex",
  installedTo: ["It puts the newest release for your system in ", { code: "~/.local/bin" }, "."],
  windowsInstalledTo: "It puts the newest release in your user folder.",
  signInCommands: ["elise login", "elise doctor"],
  copy: "Copy",
  windowsNote:
    "The Windows Elise CLI is new. If something fails, tell us. It needs Git for Windows and runs on 64-bit Windows. Windows on ARM runs it under emulation. We don't sign the file yet, so Windows may show a SmartScreen warning. Choose More info, then Run anyway.",
  releasesUrl: RUNNER_RELEASES,
  releasesLabel: "All Elise CLI releases on GitHub",
  needs: "The computer also needs your own AI tool installed and signed in, because the scan runs on that login.",
  skillTitle: "Give your coding agent its instructions",
  skillCommand: "elise skill install",
  skillNote: "If your coding agent keeps skills in another folder, add `--dir` and the folder.",
  agentTitle: "Paste the prompt",
  agentNote:
    "Paste this into your coding agent. It reads how the commands work and tells you what this computer still needs.",
  agentPromptLabel: "Prompt for your coding agent",
  agentPrompt:
    "Set yourself up to use the Elise CLI. Run `elise skill install`, then read the SKILL.md file it wrote. If you keep skills in another folder, add `--dir <folder>`. Then run `elise doctor` and tell me what is missing. Do not start a scan or anything else that costs money unless I ask.",
  agentCopied: "Copied",
  agentCopyFailed: "Select the text and copy it",
} as const;

// The schedule section of /install. Flags and exit codes follow `elise help scan` and `elise help verdict`
// (apps/elise-runner-cli/cli/src/table.rs); the Runner README's "Run Elise on a schedule" says the same.
// No hosted CI job is promised: the CLI has no sign-in token a hosted job could hold.
export const SCHEDULE = {
  title: "Run it on a schedule or before you ship",
  note: "Elise has no scheduler of its own. Any computer with the Elise CLI installed and `elise login` done once can start a scan from cron, a release script or a git hook. A self-hosted machine that stays signed in works too. There is no hosted CI job, because a hosted job cannot sign in on its own. The scan uses the AI login on that computer and counts toward your plan's scans.",
  scanTitle: "Scan on a timer and fail on a severity",
  scanText:
    "This crontab line scans the repository's current branch every weekday at 3 am. A scan reads what is on origin, so push first. `--fail-on` takes `critical`, `high`, `medium`, `low` or `informational`, and `--yes` skips the question a terminal would ask.",
  scanCommandLabel: "Crontab line",
  scanCommand: "0 3 * * 1-5 cd ~/code/my-app && elise scan . --run --wait --fail-on high --yes",
  exitTitle: "What the exit code tells your script",
  exitCodes: [
    "`0` means the scan succeeded and nothing is at or above the severity.",
    "`10` means the scan succeeded and found something at or above the severity. Rejected findings do not count.",
    "`1` means the scan failed.",
    "`7` means someone stopped the scan from Elise.",
    "`9` means the scan ended as a partial scan.",
    "`8` means `--timeout` ran out. The scan keeps running.",
    "`2` means bad usage.",
    "`3` means this computer is not signed in.",
    "`4` means Elise rejected the sign-in.",
    "`5` means Elise could not be reached.",
  ],
  verdictTitle: "Read a commit's answer before you ship",
  verdictText:
    "`elise verdict` gives a commit one answer: `pass`, `fail`, `needs_review` or `cannot_tell`. Only `pass` ships. Its exit codes report errors such as a missing sign-in, never the answer, so a script reads the answer from the JSON. This line stops a release unless the commit passes.",
  verdictCommandLabel: "Release or pre-push script",
  verdictCommand: `elise verdict . --commit "$(git rev-parse HEAD)" --json | jq -e '.verdict.verdict == "pass"'`,
} as const;

// -----
// The prices below must match the engine's plan rows (platform_master_plans: monthly and
// yearly price). The per-month figures and the "months free" badge are worked out from them.
// -----
const PLAN_USD = {
  team: { month: 12, year: 120 },
} as const;

// -----
// Lifetime (ADR 0020) is not on sale until a person finishes the checks
// in #548 and the plan rows hold a Stripe lifetime price. All lifetime
// copy on the pricing section, What to know and the terms sits behind
// this, so the rest of the site can be deployed with it off. The $699
// was set against the old $35 plan: pick a new price before a sale.
// -----
export const LIFETIME_ON_SALE: boolean = false;

export const LIFETIME_USD = { team: 699 } as const;

// The plan limits. The pricing cards and the FAQ both read these, so the two cannot drift.
// They match the engine's plan limits.
export const PLAN_LIMITS = {
  free: { scansPerDay: 5, repositories: 10, runners: 10, zipFiles: 3, zipMegabytes: 50 },
  team: { repositories: 200, members: 20 },
} as const;

const usd = (amount: number) => `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
const perMonth = (yearly: number) => usd(Math.round((yearly / 12) * 100) / 100);
const MONTHS_FREE = Math.floor(Math.min(...Object.values(PLAN_USD).map((plan) => 12 - plan.year / plan.month)));

export const PRICING = {
  note: "We charge nothing per scan. You pay your AI provider directly.",
  // The exact limits (zip files, repositories, Runners, scans a day) live on this FAQ entry.
  limits: { href: "/faq#plan-limits", label: "See the exact limits for each plan." },
  intervals: { month: "Monthly", year: "Yearly" },
  yearlyBadge: `${MONTHS_FREE} months free`,
  action: "Start free",
  plans: [
    {
      name: "Free",
      price: usd(0),
      priceUnit: "no card needed",
      summary: "Every Elise feature, for one person, within daily limits.",
      points: [
        "Elise keeps every finding, with its history across scans",
        "A fix check on each fix you make",
        "One answer on whether a commit can ship",
      ],
    },
    {
      name: "Team",
      // The small pill beside the name on the raised card.
      badge: "For teams",
      price: usd(PLAN_USD.team.month),
      yearlyPrice: usd(PLAN_USD.team.year),
      yearlyPerMonth: perMonth(PLAN_USD.team.year),
      summary: `Your team on one view, with shared decisions. Up to ${PLAN_LIMITS.team.members} people.`,
      points: [
        "Everyone sees the same findings and the same answer",
        "Triage once, and the whole team sees the decision",
        "Comments stay with the finding they are about",
      ],
    },
  ],
} as const;

// -----
// Under the plan cards. Null while lifetime is not on sale. No count
// of places left.
// -----
export const LIFETIME_OFFERS = LIFETIME_ON_SALE
  ? {
      note: "Or pay once for Team. Lifetime never renews, lasts as long as the product does and is limited to 100 accounts. You get the plan's normal dashboard features. AI usage, hosted scans and future paid add-ons are not included. You have 14 days to ask for a full refund.",
      offers: [{ name: "Team lifetime", price: usd(LIFETIME_USD.team), summary: "Up to 20 members per account." }],
      link: "Read the lifetime terms.",
    }
  : null;

// Each line is stated on the dashboard's own screens (Runners, the Ready to ship? card, the
// New scan dialog). Nothing here promises more than the product says.
// Each entry has an id, the anchor on /faq that other pages link to.
type Fact = {
  id: string;
  title: string;
  text: string;
  list?: readonly string[];
  after?: string;
  more?: { href: string; label: string };
};

// The hero trust line links here.
export const WHERE_CODE_GOES_HREF = "/faq#where-your-code-goes";

export const FACTS: readonly Fact[] = [
  {
    id: "where-your-code-goes",
    title: "Where your code goes",
    text: "A scan runs in the Elise CLI on your own computer or server, with your own AI login. The Elise CLI sends us the report and the findings, not the repository. A zip file you upload is the one case where we store your code. Private repositories work when the git login on that computer can read them. We never hold that login.",
  },
  {
    id: "supported-repositories",
    title: "Which repositories Elise can read",
    text: "Elise reads repositories on GitHub, GitLab.com, your own GitLab server and TanStack Source. Paste the repository's address to add it. If your code is somewhere else, upload it as a zip file.",
  },
  {
    id: "pull-request-check",
    title: "Checking pull requests",
    text: "On TanStack Source, Elise can scan a pull request when it opens and again after each push. It reads the changed code and the code that calls it or that it calls, on your own computer. The check fails if the pull request introduces problems over the limits for a commit, or if the scan does not finish. Old problems elsewhere in the repository do not fail it. To block the merge, require the check in your branch rule. It works on public repositories only, and it fails a pull request from a fork without scanning it. GitHub and GitLab pull requests have no check yet.",
    more: { href: "/faq#can-this-commit-ship", label: "See the limits for a commit." },
  },
  {
    id: "coding-assistant-actions",
    title: "What your coding agent can do with Elise",
    text: "Elise's instructions tell your coding agent to ask you before it starts a scan, commits or pushes. The CLI starts no scan without a yes. You type it in a terminal, or your coding agent passes `--yes`, which the instructions allow only after you say yes. Your coding agent cannot record decisions about risk unless you turn that on. You mark a finding fixed.",
  },
  {
    id: "signals",
    title: "Signals",
    text: "Signals are optional hints, such as a possible duplicate finding. They come from an outside model provider, which receives a finding's title, description, evidence text and decision notes, and never your source code. A hint never changes a finding or the answer on a commit. Signals are off for new accounts, and an account admin can turn them on or off in Account settings.",
    more: { href: "/privacy", label: "The privacy page names the provider." },
  },
  {
    id: "can-this-commit-ship",
    title: "Can this commit ship?",
    text: 'A commit shows "Clear to ship" when it has at least one finished scan and no open Critical or High finding. It can have up to 3 open Medium findings, and none that is not proven. Low and Informational findings never block it. If proven findings are over those limits, the commit shows "Blocked". If nothing proven is over them but some findings are not proven, it shows "Needs review": do not ship until you have checked each one. A commit with no finished scan shows "Needs more scans". Treat the answer as advice. An audit can miss a vulnerability.',
  },
  {
    id: "severities",
    title: "What the severities mean",
    text: 'Critical is the worst rating. An attacker could do serious harm with it. High is nearly as bad. Fix both before shipping. Medium is worth fixing, and a few can ship. Low is minor and does not block shipping. Informational is a note, not a defect. If the audit could not confirm a finding, it is not proven and the report marks it as needing validation. The commit cannot show "Clear to ship" until a person checks it.',
  },
  {
    id: "plan-limits",
    title: "How Free scans are counted, and the plan limits",
    text: `You get ${PLAN_LIMITS.free.scansPerDay} successful scans a day, and the count starts again at midnight UTC. A queued or running scan holds one of the ${PLAN_LIMITS.free.scansPerDay}. A failed or stopped scan does not count. On Free, only the account owner starts scans. Free also allows up to ${PLAN_LIMITS.free.repositories} repositories and ${PLAN_LIMITS.free.runners} computers running the Elise CLI, and ${PLAN_LIMITS.free.zipFiles} saved zip files of up to ${PLAN_LIMITS.free.zipMegabytes} MB each. Team has no daily or monthly limit on scans. It allows up to ${PLAN_LIMITS.team.repositories} repositories and ${PLAN_LIMITS.team.members} members.`,
    more: { href: "/#pricing", label: "See the plans under Pricing." },
  },
  {
    id: "fix-check",
    title: "What a fix check answers",
    text: "A fix check verifies the open problems from the first scan and looks for no new ones. Each comes back fix seen, still there or can't tell. Fix seen is not fixed. You mark a finding fixed in Elise after the merge. Run an ordinary scan before you ship.",
  },
  {
    id: "attack-classes",
    title: "What the audit looks for",
    // The list is the first eight headings of ATTACK-CLASSES.md in the skill the engine pins
    // (apps/elise-engine-api/skills/security-audit), in plain words: Injection, Access control,
    // Resource and file handling, Cryptography and secrets, Business logic, Feature abuse and data
    // leakage, Chained vulnerabilities and trust boundaries, Absent and uneven controls. `after`
    // names some of the "More to check" blocks and companion files for kinds of app. No count: the
    // file states none.
    text: "Every scan runs the same open audit method. Its main attack classes, in plain words:",
    list: [
      "Injection, where input from outside reaches a database query, a shell command, a page or a file path.",
      "Access control, where someone does what their role does not allow, or a second route to the same action checks less.",
      "Files and fetches, such as paths that escape their folder, links the server can be made to fetch and unsafe archive extraction.",
      "Keys and secrets, such as weak randomness, hardcoded secrets and misused cryptography.",
      "Business logic, such as skipped steps, double spends, negative numbers and plan limits that nothing enforces.",
      "Features used the wrong way, such as an export, a search or a preview that leaks data.",
      "Chained weaknesses, where small gaps combine, or the code trusts a value that a neighbor set.",
      "Missing checks, where one route has a check that its sibling lacks.",
    ],
    after:
      "The method adds more checks for the kind of app, such as sign-in and identity, browser code, cloud setup, the supply chain and AI features. Like any audit, it can miss a vulnerability.",
    more: { href: "/open-source", label: "The method and its source are on the Open source page." },
  },
  {
    id: "limits",
    title: "What Elise can't promise",
    text: "An audit can miss a vulnerability. Succeeded means the scan finished. It does not mean the code is safe.",
  },
] as const;

export const FACTS_NOTE =
  "Where your code goes, which repositories Elise can read, how pull requests are checked, what your coding agent can do, what the audit looks for, what the results mean, how scans are counted and what Elise can't promise.";
