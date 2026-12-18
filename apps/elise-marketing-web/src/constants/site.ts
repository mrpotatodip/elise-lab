export const SITE = {
  name: "EliseLAB",
  // The wordmark next to the logo in the nav and the link preview: the product's own short name, as in the dashboard.
  logoName: "Elise",
  title: "A security audit your coding agent runs · EliseLAB",
  // The meta description: short, and plain text.
  description:
    "Ask your coding agent to scan a repository with Elise. The audit runs on your computer with your own AI subscription, and your coding agent fixes what you pick.",
  appUrl: "https://app.eliselab.com",
  // The app's own sign-up page (route /signup). appUrl lands on the sign-in page.
  signUpUrl: "https://app.eliselab.com/signup",
} as const;

// Every scan runs this skill as published (the engine pins it in skills-lock.json). The lite skill
// is gone, so there is one audit and every scan does the same work.
export const CLOUDFLARE_SKILL_URL = "https://github.com/cloudflare/security-audit-skill";

// The public repository holds the dashboard, the engine, the Runner and this site, under the MIT license
// (LICENSE at its root). Secrets and customer data are not in it.
export const SOURCE_URL = "https://github.com/mrpotatodip/elise-lab";

export const OPEN_SOURCE = {
  title: "Open source",
  heroLine: "The code is open source under the MIT license, so you can read what runs on your computer.",
  heroLink: "Read it on GitHub",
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
  pageLink: "More about the open source code",
  repoLabel: "Source code on GitHub",
  licenseLabel: "MIT license",
} as const;

// The hero, as resolved in #830: the headline, the lede, the two buttons and the hint under them.
// The first button leads to the setup section, the second to the dashboard.
export const HERO = {
  title: "Ask your coding agent for a security audit. It runs Elise.",
  setUpLabel: "Set up your coding agent",
  dashboardLabel: "Open the dashboard",
} as const;

export const LEDE =
  "Elise is a security audit your coding agent runs from the terminal. One command gives it the instructions, so you never learn the flags. Tell it to scan the repository with Elise. It asks before it starts, runs the audit on your own computer and AI subscription, and reads you the findings. It fixes the ones you pick, then has Elise check the fixes.";

// Under the hero buttons: where they lead, before anyone clicks.
export const HERO_HINT =
  "The first button goes to the install steps. The dashboard is where you read every scan and record decisions.";

// What a screen reader gets for each picture. The pictures themselves are hidden from it.
export const PICTURE_LABELS = {
  tour: "A terminal over the scan page of the Elise dashboard. The person asks their coding agent to scan the repository with Elise. The coding agent asks whether to start. The scan runs through its four phases while findings fill the page. Then the coding agent reads the findings back. Every name and number is made up.",
  install:
    "A terminal. The install command runs. Then elise login opens the browser to approve this computer, and elise skill install writes the instructions the coding agent reads.",
  scan: "A coding agent's terminal. The coding agent names the repository, the branch and the coverage and asks whether to start. After a yes, the scan runs through recon, hunt, check and report.",
  fixCheck:
    "The Elise dashboard after a fix check. Each of three findings from the first scan shows its answer: fix seen, still there or can't tell. Fix seen names the file and line of the code that stops the problem. Every name and number is made up.",
} as const;

// Each step is a lead sentence and two or three short points, in plain technical English: one idea per
// sentence, the dashboard's own words (scan, finding, report), nothing the product does not do.
// The text is the one resolved in #830, where a bare "agent" became "coding agent". A `backtick` span
// is set in the mono font.
export const STEPS = [
  {
    title: "Install Elise and sign in",
    text: "Run the install command, then `elise login`, and approve this computer in your browser.",
    points: [
      "`elise skill install` writes the instructions your coding agent reads before it runs a command.",
      "The CLI can start and read scans. Recording a decision about a finding stays off unless you turn it on.",
      "The Runner clones the code with the git login already on that computer. We store no git token.",
    ],
  },
  {
    title: "Tell your coding agent to scan",
    text: 'Say "scan this repository with Elise". Your coding agent names the repository, branch and coverage, then waits for your yes.',
    points: [
      "The scan runs on your computer with your own AI login. For a git repository, your code is not uploaded to us.",
      "It runs in four phases: recon, hunt, check and report. Succeeded means the scan finished. It does not mean the code is safe.",
    ],
  },
  {
    title: "It fixes, then Elise checks the fixes",
    text: "Your coding agent reads the findings back with their file, severity and fix, and asks which ones to fix.",
    points: [
      "It fixes them on a branch of its own and asks before it pushes.",
      "A fix check verifies the open problems from the first scan and looks for no new ones. Each comes back fix seen, still there or can't tell.",
      "Fix seen is not fixed. You mark a finding fixed in Elise after the merge. Run an ordinary scan before you ship.",
    ],
  },
] as const;

// Under "Get the Runner". The command and the releases page are the ones the dashboard's Getting
// started guide shows (GETTING_STARTED_INSTALL_COMMAND and GETTING_STARTED_DESKTOP_URL), so keep them equal.
// The site offers the Runner as the `elise` binary.
// The download buttons follow the newest release, as install.sh and install.ps1 do, so a release
// needs no site change (the file names come from .github/workflows/release-elise-runner.yml).
const RUNNER_RELEASES = "https://github.com/mrpotatodip/elise-lab/releases";
const runnerFile = (asset: string) => `${RUNNER_RELEASES}/latest/download/${asset}`;

export const RUNNER = {
  title: "Set up your coding agent",
  note: "Install the Elise CLI, sign it in to your account, then give your coding agent its instructions. The audit runs on your own computer.",
  installTitle: "Install",
  signInTitle: "Sign in and check",
  systemsLabel: "Your system",
  unixTab: "macOS and Linux",
  windowsTab: "Windows",
  downloadSummary: "Or download the file for your system",
  downloadsLabel: "Download the latest Runner",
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
    "The Windows Runner is new. If something fails, tell us. It needs Git for Windows and runs on 64-bit Windows. Windows on ARM runs it under emulation. We don't sign the file yet, so Windows may show a SmartScreen warning. Choose More info, then Run anyway.",
  releasesUrl: RUNNER_RELEASES,
  releasesLabel: "All Runner releases on GitHub",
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

const usd = (amount: number) => `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
const perMonth = (yearly: number) => usd(Math.round((yearly / 12) * 100) / 100);
const MONTHS_FREE = Math.floor(Math.min(...Object.values(PLAN_USD).map((plan) => 12 - plan.year / plan.month)));

export const PRICING = {
  note: `Every plan shows every finding, fix and report. Scans run on your own Runner and AI subscription, which you pay for directly. We add no charge per scan. Team is billed monthly or yearly by card through Stripe.${LIFETIME_ON_SALE ? " You can also buy Team once, as lifetime." : ""}`,
  intervals: { month: "Monthly", year: "Yearly" },
  yearlyBadge: `${MONTHS_FREE} months free`,
  action: "Create an account",
  actionHint: "The button opens the sign-up page.",
  plans: [
    {
      name: "Free",
      price: usd(0),
      priceUnit: "no card needed",
      summary: "Free for you, on all your computers.",
      points: [
        "5 successful scans a day, at any coverage level",
        "Up to 10 repositories and 10 Runners",
        "3 saved zip files, up to 50 MB each",
      ],
    },
    {
      name: "Team",
      price: usd(PLAN_USD.team.month),
      yearlyPrice: usd(PLAN_USD.team.year),
      yearlyPerMonth: perMonth(PLAN_USD.team.year),
      summary: "Pay when your team joins. One price for up to 20 people.",
      points: ["No daily or monthly limit on scans", "Up to 200 repositories", "Up to 20 members"],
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

const WHERE_CODE_GOES_ID = "where-your-code-goes";

// -----
// One line under the hero. It links to the "Where your code goes" entry of FACTS.
// -----
export const TRUST_LINE = {
  text: "The audit runs on your computer. For a git repository, your code is not uploaded.",
  linkLabel: "Where your code goes",
  href: `#${WHERE_CODE_GOES_ID}`,
} as const;

// -----
// The attack classes file of the skill the engine pins, in the public repository.
// -----
const ATTACK_CLASSES_URL = `${SOURCE_URL}/blob/main/apps/elise-engine-api/skills/security-audit/ATTACK-CLASSES.md`;

// -----
// "Run it on a schedule or before you ship". The flags are those of `elise help scan` and
// `elise help verdict`; the exit codes are EXIT_CODES in apps/elise-runner-cli/cli/src/table.rs.
// The attack classes are the headings of ATTACK-CLASSES.md in the pinned skill
// (apps/elise-engine-api/skills/security-audit). No hosted CI job is promised: the Runner has no
// login token for one.
// -----
export const SCHEDULE = {
  title: "Run it on a schedule or before you ship",
  note: "Elise has no scheduler of its own. Any computer where the Runner is installed and `elise login` was done once can start a scan from cron, a release script or a git hook. A self-hosted machine that stays signed in works too. We offer no hosted CI job, because a hosted job has no way to sign in on its own. The scan uses the AI login on that computer and counts toward your plan's scans.",
  scanTitle: "Scan on a timer and fail on a severity",
  scanText:
    "This crontab line scans the repository's current branch every weekday at 3 am. A scan reads what is on origin, so push first. `--fail-on` takes critical, high, medium, low or informational, and `--yes` skips the question a terminal would ask.",
  scanCommandLabel: "Crontab line",
  scanCommand: "0 3 * * 1-5 cd ~/code/my-app && elise scan . --run --wait --fail-on high --yes",
  exitTitle: "What the exit code tells your script",
  exitCodes: [
    "`0` means the scan succeeded and nothing is at or above the severity.",
    "`10` means the scan succeeded and found something at or above the severity.",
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
    "`elise verdict` gives a commit one answer, `pass`, `fail`, `needs_review` or `cannot_tell`, and only `pass` ships. Its exit codes report errors such as a missing sign-in, never the answer, so a script reads the answer from the JSON. This line stops a release unless the commit passes.",
  verdictCommandLabel: "Release or pre-push script",
  verdictCommand: `elise verdict . --commit "$(git rev-parse HEAD)" --json | jq -e '.verdict.verdict == "pass"'`,
  classesTitle: "What the audit looks for",
  classesText:
    "Every scan runs the same open audit method. These are some of its attack classes. Our copy of the method lists them all, plus more for each kind of app.",
  classes: [
    "Injection, where input from outside reaches a database query, a shell command or a page.",
    "Access control, where someone does what their role should not allow.",
    "File handling, such as paths that escape their folder and fetches an attacker can aim.",
    "Keys and secrets, such as weak randomness, hardcoded secrets and misused cryptography.",
    "Business logic, such as skipped steps, double spends and numbers that go negative.",
    "Features used the wrong way, such as an export or a search that leaks data.",
    "Sign-in and identity, such as a login header that follows a redirect to another host, or one name spelled two ways.",
    "Missing checks, where one route has a check that its sibling lacks.",
  ],
  classesLink: "Read the attack classes in our copy",
  classesHref: ATTACK_CLASSES_URL,
} as const;

// Each line is stated on the dashboard's own screens (Runners, the Ready to ship? card, the
// New scan dialog). Nothing here promises more than the product says.
type Fact = { id?: string; title: string; text: string; more?: { href: string; label: string } };

export const FACTS: readonly Fact[] = [
  {
    id: WHERE_CODE_GOES_ID,
    title: "Where your code goes",
    text: "A scan runs in the Runner on your own computer or server, with your own AI login. The Runner sends us the report and the findings, not the repository. A zip file you upload is the one case where we store your code. Private repositories work when the git login on the Runner's computer can read them. We never hold that login.",
  },
  {
    title: "Why not just ask my coding agent?",
    text: "You can. Elise runs a pinned copy of the same open audit skill, and keeps what one run forgets. It compares each scan with the one before it on its branch. A decision on a finding, such as a false positive or an accepted risk, stays with it on later scans, and so do its comments. Each commit gets one answer on whether it can ship. A fix check tests your coding agent's fixes against the first scan's problems. On Team, your whole team triages in the dashboard.",
  },
  {
    title: "What your coding agent can do with Elise",
    text: "Elise's instructions tell your coding agent to ask you before it starts a scan, commits or pushes. The CLI starts no scan without a yes. You type it in a terminal, or your coding agent passes `--yes`, which the instructions allow only after you say yes. Your coding agent cannot record decisions about risk unless you turn that on. You mark a finding fixed.",
  },
  {
    title: "Signals",
    text: "Signals are optional hints, such as a possible duplicate finding. They come from an outside model provider, which receives a finding's title, description, evidence text and decision notes, and never your source code. A hint never changes a finding or the answer on a commit. Signals are off for new accounts, and an account admin can turn them on or off in Account settings.",
    more: { href: "/privacy", label: "The privacy page names the provider." },
  },
  {
    title: "Can this commit ship?",
    text: 'A commit shows "Clear to ship" when it has at least one finished scan and no open Critical or High finding. It can have up to 3 open Medium findings, and none that is not proven. Low and Informational findings never block it. If proven findings are over those limits, the commit shows "Blocked". If nothing proven is over them but some findings are not proven, it shows "Needs review": do not ship until you have checked each one. A commit with no finished scan shows "Needs more scans". Treat the answer as advice. An audit can miss a vulnerability.',
  },
  {
    title: "What the severities mean",
    text: 'Critical is the worst rating. An attacker could do serious harm with it. High is nearly as bad. Fix both before shipping. Medium is worth fixing, and a few can ship. Low is minor and does not block shipping. Informational is a note, not a defect. If the audit could not confirm a finding, it is not proven and the report marks it as needing validation. The commit cannot show "Clear to ship" until a person checks it.',
  },
  {
    title: "How Free scans are counted",
    text: "You get 5 successful scans a day, and the count starts again at midnight UTC. A queued or running scan holds one of the 5. A failed or stopped scan does not count. On Free, only the account owner starts scans.",
    more: { href: "#pricing", label: "See the plans under Pricing." },
  },
] as const;

export const FACTS_NOTE =
  "Where your code goes, what Elise adds to a one-off audit, what your coding agent can do, what the results mean and how scans are counted.";

// Under "How it works": the terminals show Elise's real output with made-up names.
// Under the hero picture: it shows a made-up scan.
export const HERO_PICTURE_NOTE = "An example scan. We made up its names, ids and costs.";

export const STEPS_NOTE =
  "The lines Elise prints in the terminals are real output from a scan. We made up the names, ids and costs, and the dashboard pictures. Your coding agent's lines are our example, and yours will word them differently. Elise calls one run of the audit a scan.";

export const CLOSING = {
  title: "Ask your coding agent for its first audit",
  signUp: "Create an account",
  text: " in Elise, install the CLI and run `elise login`. Then tell your coding agent to scan a repository.",
  link: "See the plans under Pricing.",
  button: "Open the dashboard",
  hint: "The button opens the dashboard's sign-in page.",
} as const;
