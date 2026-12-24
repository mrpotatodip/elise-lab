// Ported from .github/workflows/check.yml. Keep the two in step.
// Differences from GitHub:
// - The matrix is the fixed list below, because a matrix here cannot come from a job output.
//   A cell whose projects the pick job did not choose is skipped. Add a new project to APPS or PACKAGES.
// - The secret scan on a push reads the last commit, because there is no `github.event.before`.
// - The Rust project has its own job (`runner`), because it needs a Rust image.
// - The Windows job (off on GitHub too) is left out.
// - The packages share one cell (`packages`), so the run asks for fewer containers.
// - The Runner job keeps the Rust toolchain between runs. Both keep the cargo build.
// The same on both: a project whose files did not change since its check last passed is
// skipped. Here it is the step cache, which shows `(cached)`. On GitHub it is `actions/cache`
// with the key of scripts/check-cache-key.mjs. The repo-wide rules still run on every push,
// uncached, in the `scripts` job.
import { readFileSync, statSync } from "node:fs";
import { cache, defineWorkflow, manual, pullRequest, push, setup } from "@tanstack-source/ci";
import type { StepContext } from "@tanstack-source/ci";

// One cell per app, and one cell for every package. Add a new app to APPS, a new
// package to PACKAGES.
const APPS = [
  "apps/elise-chef-api",
  "apps/elise-chef-web",
  "apps/elise-engine-api",
  "apps/elise-frontend-web",
  "apps/elise-marketing-web",
];
const PACKAGES = [
  "packages/chat-bot",
  "packages/chat-bot-api",
  "packages/chat-bot-durable-stream",
  "packages/chat-bot-react",
  "packages/chat-bot-react-loader",
  "packages/contracts",
  "packages/db-elise",
  "packages/oxlint-effect",
];
const RUNNER = "apps/elise-runner-cli";
const CELLS = [...APPS, "packages"];
const projectsOf = (cell: string) => (cell === "packages" ? PACKAGES : [cell]);

// "origin/main" on a pull request, so the picker compares with the base branch.
const baseRef = (ctx: StepContext) => `origin/${ctx.base}`;
const isPull = (ctx: StepContext) => ctx.event === "pull_request";
const picked = (ctx: StepContext): string[] => JSON.parse(ctx.needs.pick.outputs.projects ?? "[]");

const cellProjects = (ctx: StepContext) => projectsOf(ctx.matrix.project).filter((dir) => picked(ctx).includes(dir));
const isPicked = (ctx: StepContext) => cellProjects(ctx).length > 0;

// Files every project check reads from outside its own folder: the check runner itself
// and the format config. The step cache adds the lockfile, root manifests and `.source/`.
const CHECK_INPUTS = ["scripts/check-*.mjs", ".oxfmtrc.json", "patches/**"];

// A project's `externalReads` (see CLAUDE.md), as cache inputs: a folder becomes its files.
// Without them, a change to such a file would give a wrong pass.
const externalReads = (dir: string): string[] => {
  const manifest: { externalReads?: string[] } = JSON.parse(readFileSync(`${dir}/package.json`, "utf8"));
  return (manifest.externalReads ?? []).map((read) => (statSync(read).isDirectory() ? `${read}/**` : read));
};

// The step cache key of one cell. The packages only depend on each other, so their
// folder covers them all.
const checkCache = (ctx: StepContext) =>
  ctx.matrix.project === "packages"
    ? {
        inputs: [
          "packages/**",
          "pnpm-lock.yaml",
          "package.json",
          "pnpm-workspace.yaml",
          ".npmrc",
          ".nvmrc",
          ".source/**",
          ...CHECK_INPUTS,
          ...PACKAGES.flatMap(externalReads),
        ],
      }
    : { package: ctx.matrix.project, inputs: [...CHECK_INPUTS, ...externalReads(ctx.matrix.project)] };

// The Rust toolchain and the cargo build, kept between runs of the Runner job. Outside
// /workspace, so the checkout does not see them; the user `ci` owns them.
const RUST_HOME = "/opt/rust";
const RUST_PATHS = [`${RUST_HOME}/cargo`, `${RUST_HOME}/rustup`, `${RUNNER}/target`];

const NPM = ["registry.npmjs.org", "nodejs.org"];
const install = { name: "Install", run: "pnpm install --frozen-lockfile" };

export default defineWorkflow("check", {
  on: [pullRequest(), push({ branches: ["main", "src-ci/**"] }), manual()],
  cancelOlderRuns: true,
})
  .job("pick", {
    checkout: { depth: 0 },
    egress: NPM,
    outputs: ["projects", "runner"],
    steps: [
      setup.node(),
      {
        name: "Pick projects",
        do: async (ctx) => {
          const { stdout } = isPull(ctx)
            ? await ctx.sh`node scripts/pick-projects.mjs --base ${baseRef(ctx)}`
            : await ctx.sh`node scripts/pick-projects.mjs --all`;
          console.log(stdout);
          for (const name of ["projects", "runner"]) {
            const line = stdout.split("\n").find((entry) => entry.startsWith(`${name}=`));
            ctx.setOutput(name, line === undefined ? "" : line.slice(name.length + 1));
          }
        },
      },
    ],
  })
  .job("scripts", {
    size: "large",
    checkout: { depth: 0 },
    egress: [...NPM, "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"],
    steps: [
      setup.pnpm(),
      setup.node(),
      install,
      {
        // The tests build their own temporary repos, so the scripts and the root manifests are all they read.
        name: "Test the scripts",
        run: "pnpm test:scripts",
        cache: { inputs: ["scripts/**", "package.json", "pnpm-lock.yaml", ".nvmrc"] },
      },
      {
        name: "Check the changed projects",
        do: async (ctx) => {
          if (isPull(ctx)) await ctx.sh`node scripts/check-changed.mjs --base ${baseRef(ctx)} --projects '[]'`;
          else await ctx.sh`node scripts/check-changed.mjs --all --projects '[]'`;
        },
      },
      {
        name: "Install gitleaks",
        run: `curl -sSfL -o gitleaks.tar.gz "https://github.com/gitleaks/gitleaks/releases/download/v\${GITLEAKS_VERSION}/gitleaks_\${GITLEAKS_VERSION}_linux_x64.tar.gz"
echo "\${GITLEAKS_SHA256}  gitleaks.tar.gz" | sha256sum -c -
mkdir -p /tmp/gitleaks
tar -xzf gitleaks.tar.gz -C /tmp/gitleaks gitleaks
rm gitleaks.tar.gz
`,
        env: {
          GITLEAKS_VERSION: "8.30.1",
          GITLEAKS_SHA256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
        },
      },
      {
        name: "Scan commits for secrets",
        do: async (ctx) => {
          if (isPull(ctx))
            await ctx.sh`/tmp/gitleaks/gitleaks git --redact --exit-code 1 --log-opts=${`${baseRef(ctx)}..HEAD`}`;
          else await ctx.sh`/tmp/gitleaks/gitleaks git --redact --exit-code 1 --log-opts=${"-1"}`;
        },
      },
    ],
  })
  .job("ubuntu", {
    needs: ["pick"],
    if: (ctx) => picked(ctx).length > 0,
    matrix: { project: CELLS },
    failFast: false,
    size: "large",
    checkout: { depth: 0 },
    egress: NPM,
    steps: [
      { ...setup.pnpm(), if: isPicked },
      { ...setup.node(), if: isPicked },
      { ...install, if: isPicked },
      {
        name: "Check the project",
        if: isPicked,
        cache: checkCache,
        do: async (ctx) => {
          const only = JSON.stringify(cellProjects(ctx));
          if (isPull(ctx)) await ctx.sh`node scripts/check-changed.mjs --base ${baseRef(ctx)} --projects ${only}`;
          else await ctx.sh`node scripts/check-changed.mjs --all --projects ${only}`;
        },
      },
    ],
  })
  .job("runner", {
    needs: ["pick"],
    if: (ctx) => picked(ctx).includes(RUNNER),
    size: "large",
    checkout: { depth: 0 },
    egress: [
      ...NPM,
      "sh.rustup.rs",
      "static.rust-lang.org",
      "index.crates.io",
      "static.crates.io",
      "crates.io",
      "get.nexte.st",
      "github.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "deb.debian.org",
      "security.debian.org",
    ],
    steps: [
      {
        name: "Install the system packages",
        run: "apt-get update && apt-get install -y libdbus-1-dev pkg-config procps",
      },
      setup.pnpm(),
      setup.node(),
      install,
      {
        // The job runs as root. Some Runner tests need a normal user: root reads a folder with no
        // permissions, so they would see no error. Rust and the checks run as the user `ci`.
        // Skipped when the Runner's files did not change since its check last passed, so the
        // Rust cache below is restored only when the check runs.
        name: "Check the Runner as a normal user",
        cache: () => ({ package: RUNNER, inputs: [...CHECK_INPUTS, ...externalReads(RUNNER)] }),
        do: async (ctx) => {
          // A new key each week, so the saved `stable` toolchain is at most a week old.
          const week = Math.floor(Date.now() / 604_800_000);
          const { stdout } = await ctx.sh`cat ${RUNNER}/Cargo.lock ${RUNNER}/rust-toolchain.toml | sha256sum`;
          await cache({
            key: `rust-${week}-${stdout.slice(0, 16)}`,
            paths: RUST_PATHS,
            restoreKeys: [`rust-${week}-`, "rust-"],
          }).do(ctx);
          const only = JSON.stringify([RUNNER]);
          const selection = isPull(ctx) ? `--base ${baseRef(ctx)}` : "--all";
          const script = `
echo "node: $(command -v node)  pnpm: $(command -v pnpm)  user: $(id -un)"
export CARGO_HOME=${RUST_HOME}/cargo RUSTUP_HOME=${RUST_HOME}/rustup
export PATH="$CARGO_HOME/bin:$PATH"
if command -v rustup >/dev/null; then
  rustup update stable --no-self-update
else
  curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none --no-modify-path
fi
command -v cargo-nextest >/dev/null || curl -LsSf https://get.nexte.st/latest/linux | tar zxf - -C "$CARGO_HOME/bin"
node scripts/check-changed.mjs ${selection} --projects '${only}'
`;
          await ctx.sh`mkdir -p ${RUST_HOME} && useradd -m ci && chown -R ci:ci /workspace ${RUST_HOME}`;
          await ctx.sh`runuser -u ci -- env HOME=/home/ci "PATH=$PATH" bash -ec ${script}`;
        },
      },
    ],
  })
  .job("check", {
    needs: ["pick", "scripts", "ubuntu", "runner"],
    when: "always",
    steps: [
      {
        name: "Read the results",
        do: (ctx) => {
          // The Rust project has its own job here, so its failure counts as an ubuntu failure.
          const rustBad = ["failure", "cancelled"].includes(ctx.needs.runner.result);
          const ubuntu = rustBad ? "failure" : ctx.needs.ubuntu.result;
          return ctx.sh`PICK=${ctx.needs.pick.result} PROJECTS=${ctx.needs.pick.outputs.projects ?? ""} SCRIPTS=${ctx.needs.scripts.result} UBUNTU=${ubuntu} WINDOWS=skipped RUNNER=${ctx.needs.pick.outputs.runner ?? ""} bash -ec ${"node scripts/ci-result.mjs"}`;
        },
      },
    ],
  });
