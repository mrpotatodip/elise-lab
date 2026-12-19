// Ported from .github/workflows/check.yml. Keep the two in step.
// Differences from GitHub:
// - The matrix is the fixed list below, because a matrix here cannot come from a job output.
//   A cell whose project the pick job did not choose is skipped. Add a new project to PROJECTS.
// - The secret scan on a push reads the last commit, because there is no `github.event.before`.
// - The Rust project has its own job (`runner`), because it needs a Rust image.
// - The Windows job (off on GitHub too) is left out.
import { cache, defineWorkflow, manual, pullRequest, push, setup } from "@tanstack-source/ci";
import type { StepContext } from "@tanstack-source/ci";

const PROJECTS = [
  "apps/elise-chef-api",
  "apps/elise-chef-web",
  "apps/elise-engine-api",
  "apps/elise-frontend-web",
  "apps/elise-marketing-web",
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

// "origin/main" on a pull request, so the picker compares with the base branch.
const baseRef = (ctx: StepContext) => `origin/${ctx.base}`;
const isPull = (ctx: StepContext) => ctx.event === "pull_request";
const picked = (ctx: StepContext): string[] => JSON.parse(ctx.needs.pick.outputs.projects ?? "[]");

const isPicked = (ctx: StepContext) => picked(ctx).includes(ctx.matrix.project);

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
      { name: "Test the scripts", run: "pnpm test:scripts" },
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
    matrix: { project: PROJECTS },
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
        do: async (ctx) => {
          const only = JSON.stringify([ctx.matrix.project]);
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
        run: "apt-get update && apt-get install -y libdbus-1-dev pkg-config",
      },
      {
        name: "Install Rust and cargo-nextest",
        do: async (ctx) => {
          await ctx.sh`curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none`;
          const home = (await ctx.sh`echo $HOME`).stdout.trim();
          ctx.addPath(`${home}/.cargo/bin`);
          await ctx.sh`curl -LsSf https://get.nexte.st/latest/linux | tar zxf - -C ${home}/.cargo/bin`;
        },
      },
      setup.pnpm(),
      setup.node(),
      {
        name: "Restore the Cargo cache",
        do: async (ctx) => {
          const { stdout } =
            await ctx.sh`sha256sum apps/elise-runner-cli/rust-toolchain.toml apps/elise-runner-cli/Cargo.lock`;
          await cache({
            key: `rust-${stdout.slice(0, 16)}`,
            paths: ["~/.cargo/registry", "~/.cargo/git", "apps/elise-runner-cli/target"],
            restoreKeys: ["rust-"],
          }).do(ctx);
        },
      },
      install,
      {
        name: "Check the Runner",
        do: async (ctx) => {
          const only = JSON.stringify([RUNNER]);
          if (isPull(ctx)) await ctx.sh`node scripts/check-changed.mjs --base ${baseRef(ctx)} --projects ${only}`;
          else await ctx.sh`node scripts/check-changed.mjs --all --projects ${only}`;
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
