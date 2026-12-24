import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const scriptsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STUBS = {
  "check-contract-copies": "findContractCopies",
  "check-ratchets": "findRatchetBreaks",
  "check-adr": "findAdrProblems",
  "check-standards": "findStandardsProblems",
};
const fixtures = [];

const writeFiles = (root, files) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
};

const makeFixture = (projects, dependencies = {}, { reads = {}, files = {} } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-changed-"));
  fixtures.push(root);
  fs.mkdirSync(path.join(root, "scripts"));
  const parts = [
    "cache-key",
    "changed",
    "format",
    "inputs",
    "oracle-skills",
    "output",
    "passed",
    "projects",
    "reads",
    "rules",
    "run",
  ].map((part) => `check-${part}`);
  for (const name of [...parts, "pick-projects"]) {
    fs.copyFileSync(path.join(scriptsDir, `${name}.mjs`), path.join(root, `scripts/${name}.mjs`));
  }
  for (const [file, exportName] of Object.entries(STUBS)) {
    fs.writeFileSync(path.join(root, `scripts/${file}.mjs`), `export const ${exportName} = () => [];\n`);
  }
  for (const [dir, check] of Object.entries(projects)) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(
      path.join(root, dir, "package.json"),
      JSON.stringify({
        name: dir.replace("/", "-"),
        scripts: { check },
        dependencies: Object.fromEntries((dependencies[dir] ?? []).map((d) => [d.replace("/", "-"), "workspace:*"])),
        externalReads: reads[dir],
      }),
    );
  }
  writeFiles(root, files);
  spawnSync("git", ["init", "-q"], { cwd: root });
  spawnSync("git", ["add", "apps", "packages"], { cwd: root });
  return root;
};

const run = (root, { ci, args = [], env: extra = {} }) => {
  const env = { ...process.env, ...extra };
  delete env.CI;
  if (ci) env.CI = "true";
  const result = spawnSync("node", ["scripts/check-changed.mjs", ...args], { cwd: root, env, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

const commitAll = (root, message) => {
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("add", "-A");
  git("commit", "-q", "-m", message);
};

const changedRepo = (projects, dependencies, changedFile, options) => {
  const root = makeFixture(projects, dependencies, options);
  for (const file of ["pnpm-lock.yaml", "README.md"]) fs.writeFileSync(path.join(root, file), "a\n");
  fs.writeFileSync(path.join(root, "package.json"), "{}\n");
  fs.mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "node_modules/.bin/oxfmt"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(path.join(root, ".gitignore"), "node_modules\n");
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.mkdirSync(path.join(root, ".github/workflows"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs/guide.md"), "a\n");
  fs.writeFileSync(path.join(root, ".github/workflows/check.yml"), "a\n");
  commitAll(root, "base");
  spawnSync("git", ["branch", "-M", "main"], { cwd: root });
  fs.mkdirSync(path.dirname(path.join(root, changedFile)), { recursive: true });
  fs.appendFileSync(path.join(root, changedFile), "\n");
  commitAll(root, "change");
  return root;
};

const ranProjects = (stdout) =>
  stdout
    .split("\n")
    .filter((l) => /^(apps|packages)\//.test(l))
    .map((l) => l.split(/\s+/)[0]);

after(() => {
  for (const root of fixtures) fs.rmSync(root, { recursive: true, force: true });
});

describe("check-changed", () => {
  const passing = { "apps/one": "node -e 0", "packages/two": "node -e 0" };
  const failing = {
    ...passing,
    "apps/bad": "node -e \"console.error('boom-marker');process.exit(3)\"",
  };

  it("prints a duration line per project and the total in CI", () => {
    const { status, stdout } = run(makeFixture(passing), { ci: true });
    assert.equal(status, 0);
    assert.match(stdout, /apps\/one\s+\d+\.\ds\s+ok/);
    assert.match(stdout, /packages\/two\s+\d+\.\ds\s+ok/);
    assert.match(stdout, /total\s+\d+\.\ds/);
    assert.match(stdout, /check ok \(2 projects\)/);
  });

  it("prints only the success line outside CI", () => {
    const { status, stdout } = run(makeFixture(passing), { ci: false });
    assert.equal(status, 0);
    assert.equal(stdout.trim(), "check ok (2 projects)");
  });

  it("a failing project prints its tail and fails the run", () => {
    const { status, stdout, stderr } = run(makeFixture(failing), { ci: false });
    assert.notEqual(status, 0);
    assert.match(stderr, /apps\/bad: check failed/);
    assert.match(stderr, /boom-marker/);
    assert.doesNotMatch(stdout, /check ok/);
  });

  it("marks the failing project in the CI timing lines", () => {
    const { stdout } = run(makeFixture(failing), { ci: true });
    assert.match(stdout, /apps\/bad\s+\d+\.\ds\s+fail/);
    assert.match(stdout, /apps\/one\s+\d+\.\ds\s+ok/);
  });

  it("reports every failure in one run, one timing line per project in stable order", () => {
    const projects = {
      "apps/a": "node -e \"console.error('boom-a');process.exit(1)\"",
      "apps/b": "node -e 0",
      "apps/c": "node -e \"console.error('boom-c');process.exit(2)\"",
      "packages/d": "node -e 0",
    };
    const { status, stdout, stderr } = run(makeFixture(projects), { ci: true });
    assert.notEqual(status, 0);
    assert.match(stderr, /boom-a/);
    assert.match(stderr, /boom-c/);
    const lines = stdout.split("\n").filter((l) => /^(apps|packages)\//.test(l));
    assert.deepEqual(
      lines.map((l) => l.split(/\s+/)[0]),
      ["apps/a", "apps/b", "apps/c", "packages/d"],
    );
  });

  describe("skipping a project that already passed", () => {
    const skipped = /unchanged since their last pass/;
    const passedOnce = (check = "node -e 0") => {
      const projects = { "apps/one": check, "packages/two": "node -e 0" };
      const root = makeFixture(projects, {}, { files: { "apps/one/a.txt": "a\n" } });
      run(root, { ci: false });
      return root;
    };

    it("skips it while its files are the same", () => {
      assert.match(run(passedOnce(), { ci: false }).stdout, /2 unchanged since their last pass/);
    });

    for (const [change, file] of [
      ["an unstaged edit", "apps/one/a.txt"],
      ["a new untracked file", "apps/one/b.txt"],
    ]) {
      it(`runs it again after ${change}`, () => {
        const root = passedOnce();
        fs.appendFileSync(path.join(root, file), "b\n");
        assert.match(run(root, { ci: false }).stdout, /2 projects, 1 unchanged/);
      });
    }

    it("runs a Rust project again after its toolchain changes", () => {
      const bin = fs.mkdtempSync(path.join(os.tmpdir(), "check-toolchain-"));
      fixtures.push(bin);
      const version = path.join(bin, "version");
      for (const [tool, script] of [
        ["rustc", `cat '${version}'`],
        ["cargo", "echo cargo"],
      ]) {
        fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      }
      const projects = { "apps/one": "node -e 0", "packages/two": "node -e 0" };
      const root = makeFixture(projects, {}, { files: { "apps/one/Cargo.toml": "\n" } });
      const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
      const runWith = (toolchain) => {
        fs.writeFileSync(version, toolchain);
        return run(root, { ci: false, env }).stdout;
      };
      runWith("1.0");
      assert.match(runWith("1.0"), /2 unchanged/);
      assert.match(runWith("2.0"), /2 projects, 1 unchanged/);
    });

    it("never remembers a failure", () => {
      const root = passedOnce('node -e "process.exit(1)"');
      assert.notEqual(run(root, { ci: false }).status, 0);
    });

    it("runs it when told not to use the cache", () => {
      const { stdout } = run(passedOnce(), { ci: false, env: { CHECK_NO_CACHE: "1" } });
      assert.doesNotMatch(stdout, skipped);
    });
  });

  describe("--base", () => {
    const projects = {
      "apps/marketing": "node -e 0",
      "apps/engine": "node -e 0",
      "apps/web": "node -e 0",
      "packages/contracts": "node -e 0",
      "packages/db": "node -e 0",
    };
    const dependencies = {
      "apps/engine": ["packages/contracts", "packages/db"],
      "apps/web": ["packages/contracts"],
      "packages/db": ["packages/contracts"],
    };
    const everything = ["apps/engine", "apps/marketing", "apps/web", "packages/contracts", "packages/db"];

    for (const [name, file, expected] of [
      ["a marketing-only diff skips the other projects", "apps/marketing/src/page.astro", ["apps/marketing"]],
      [
        "a contracts change selects its dependents, transitively",
        "packages/contracts/src/index.ts",
        ["apps/engine", "apps/web", "packages/contracts", "packages/db"],
      ],
      [
        "a change in a leaf package selects only that package and its dependents",
        "packages/db/x.ts",
        ["apps/engine", "packages/db"],
      ],
      ["a lockfile change selects all projects", "pnpm-lock.yaml", everything],
      ["a root package.json change selects all projects", "package.json", everything],
      ["a workflow change selects all projects", ".github/workflows/check.yml", everything],
      ["a scripts change selects all projects", "scripts/other.mjs", everything],
      ["a root tsconfig change selects all projects", "tsconfig.base.json", everything],
      ["a docs-only change selects no project", "docs/guide.md", []],
      ["a root markdown change selects no project", "README.md", []],
    ]) {
      it(name, () => {
        const root = changedRepo(projects, dependencies, file);
        const { status, stdout } = run(root, { ci: true, args: ["--base", "main~1"] });
        assert.equal(status, 0);
        assert.deepEqual(ranProjects(stdout), expected);
      });
    }

    it("an unknown base ref selects all projects", () => {
      const root = changedRepo(projects, dependencies, "docs/guide.md");
      const { status, stdout } = run(root, { ci: true, args: ["--base", "origin/missing"] });
      assert.equal(status, 0);
      assert.deepEqual(ranProjects(stdout), everything);
    });

    it("fails the run when a selected project fails, and ignores a failing project that was not selected", () => {
      const withBad = { ...projects, "apps/engine": 'node -e "process.exit(4)"' };
      const skipped = run(changedRepo(withBad, dependencies, "apps/marketing/x.ts"), {
        ci: false,
        args: ["--base", "main~1"],
      });
      assert.equal(skipped.status, 0);
      const selected = run(changedRepo(withBad, dependencies, "packages/contracts/x.ts"), {
        ci: false,
        args: ["--base", "main~1"],
      });
      assert.notEqual(selected.status, 0);
      assert.match(selected.stderr, /apps\/engine: check failed/);
    });

    it("--all still runs every project whatever the diff", () => {
      const root = changedRepo(projects, dependencies, "docs/guide.md");
      const { stdout } = run(root, { ci: true, args: ["--all"] });
      assert.deepEqual(ranProjects(stdout), everything);
    });
  });

  it("runs projects at the same time: each waits for the other's start marker", () => {
    const marks = fs.mkdtempSync(path.join(os.tmpdir(), "check-marks-"));
    fixtures.push(marks);
    const meet = (mine, other) =>
      `node -e "const fs=require('fs');const d=process.env.MARKS;fs.writeFileSync(d+'/${mine}','');const end=Date.now()+20000;while(!fs.existsSync(d+'/${other}')){if(Date.now()>end)process.exit(9);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)}"`;
    const root = makeFixture({ "apps/s1": meet("one", "two"), "packages/s2": meet("two", "one") });
    const { status } = run(root, { ci: false, env: { CHECK_CONCURRENCY: "2", MARKS: marks } });
    assert.equal(status, 0);
  });

  it("starts the engine and the runner first but prints timings in stable order", () => {
    const marks = fs.mkdtempSync(path.join(os.tmpdir(), "check-order-"));
    fixtures.push(marks);
    const logFile = path.join(marks, "log");
    const log = (name) => `node -e "require('fs').appendFileSync(process.env.LOG_FILE,'${name}\\n')"`;
    const root = makeFixture({
      "apps/aaa": log("aaa"),
      "apps/elise-engine-api": log("engine"),
      "apps/elise-runner-cli": log("runner"),
      "packages/zzz": log("zzz"),
    });
    const { status, stdout } = run(root, { ci: true, env: { CHECK_CONCURRENCY: "1", LOG_FILE: logFile } });
    assert.equal(status, 0);
    assert.deepEqual(fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean), ["engine", "runner", "aaa", "zzz"]);
    assert.deepEqual(ranProjects(stdout), [
      "apps/aaa",
      "apps/elise-engine-api",
      "apps/elise-runner-cli",
      "packages/zzz",
    ]);
  });

  describe("a moved file", () => {
    const projects = { "apps/from": "node -e 0", "apps/reader": "node -e 0", "apps/to": "node -e 0" };
    const files = { "apps/from/shared/case.json": "{}\n" };
    const reads = { "apps/reader": ["apps/from/shared"] };
    const move = (root) => {
      fs.mkdirSync(path.join(root, "apps/to"), { recursive: true });
      spawnSync("git", ["mv", "apps/from/shared/case.json", "apps/to/case.json"], { cwd: root });
      writeFiles(root, { "apps/from/shared/other.json": "[]\n" });
    };

    it("on a PR selects the project it left and that project's readers", () => {
      const root = changedRepo(projects, {}, "docs/guide.md", { files, reads });
      move(root);
      fs.rmSync(path.join(root, "apps/from/shared/other.json"));
      commitAll(root, "move");
      const { status, stdout, stderr } = run(root, { ci: true, args: ["--base", "main~1"] });
      assert.deepEqual(ranProjects(stdout), ["apps/from", "apps/reader", "apps/to"], stderr + status);
    });

    it("in the hook selects the project it left", () => {
      const root = changedRepo(projects, {}, "docs/guide.md", { files });
      fs.mkdirSync(path.join(root, "apps/to"), { recursive: true });
      spawnSync("git", ["mv", "apps/from/shared/case.json", "apps/to/case.json"], { cwd: root });
      const { stdout } = run(root, { ci: true });
      assert.deepEqual(ranProjects(stdout), ["apps/from", "apps/to"]);
    });
  });

  describe("CI jobs", () => {
    const projects = { "apps/elise-runner-cli": "node -e 0", "apps/web": 'node -e "process.exit(1)"' };
    const reads = { "apps/elise-runner-cli": ["docs/guide.md"] };
    const script = (root, name, { args = [], env = {} } = {}) =>
      spawnSync("node", [`scripts/${name}.mjs`, ...args], {
        cwd: root,
        env: { ...process.env, ...env },
        encoding: "utf8",
      });

    for (const [name, file, picked, runner] of [
      ["a Runner change", "apps/elise-runner-cli/a.rs", ["apps/elise-runner-cli"], true],
      ["a change to a file the Runner reads", "docs/guide.md", ["apps/elise-runner-cli"], true],
      ["a change elsewhere", "apps/web/a.ts", ["apps/web"], false],
    ]) {
      it(`picking projects says whether Windows runs: ${name}`, () => {
        const root = changedRepo(projects, {}, file, { reads });
        const { status, stdout } = script(root, "pick-projects", { args: ["--base", "main~1"] });
        assert.equal(status, 0);
        assert.equal(stdout, `projects=${JSON.stringify(picked)}\nrunner=${runner}\n`);
      });
    }

    it("the check runs the projects picked earlier instead of picking again", () => {
      const root = changedRepo(projects, {}, "apps/web/a.ts", { reads });
      const args = ["--base", "main~1", "--projects", '["apps/elise-runner-cli"]'];
      const { status, stdout, stderr } = run(root, { ci: true, args });
      assert.equal(status, 0, stderr);
      assert.deepEqual(ranProjects(stdout), ["apps/elise-runner-cli"]);
    });

    for (const [name, value] of [
      ["nothing", ""],
      ["text that is not a list", "apps/web"],
      ["an unknown project", '["apps/gone"]'],
    ]) {
      it(`the check fails when the picked projects are ${name}`, () => {
        const root = changedRepo(projects, {}, "docs/guide.md");
        const { status, stdout } = run(root, { ci: false, args: ["--base", "main~1", "--projects", value] });
        assert.notEqual(status, 0);
        assert.doesNotMatch(stdout, /check ok/);
      });
    }

    const result = (PICK, PROJECTS, SCRIPTS, UBUNTU, WINDOWS, RUNNER) =>
      script(scriptsDir + "/..", "ci-result", { env: { PICK, PROJECTS, SCRIPTS, UBUNTU, WINDOWS, RUNNER } }).status;

    const some = '["apps/a"]';
    for (const [jobs, status] of [
      [["success", some, "success", "success", "success", "true"], 0],
      [["success", some, "success", "success", "skipped", "false"], 0],
      [["success", "[]", "success", "skipped", "skipped", "false"], 0],
      [["success", some, "success", "success", "skipped", "true"], 0],
      [["success", some, "success", "success", "failure", "true"], 1],
      [["success", some, "success", "success", "cancelled", "true"], 1],
      [["success", some, "success", "failure", "success", "true"], 1],
      [["success", some, "success", "skipped", "skipped", "false"], 1],
      [["success", some, "failure", "success", "skipped", "false"], 1],
      [["success", "[]", "failure", "skipped", "skipped", "false"], 1],
      [["failure", "[]", "success", "skipped", "skipped", "false"], 1],
    ]) {
      it(`the final job ${status ? "fails" : "passes"} for pick, projects, scripts, ubuntu, windows, runner: ${jobs.join(" ")}`, () => {
        assert.equal(result(...jobs), status);
      });
    }
  });

  describe("repo rules", () => {
    const checkAll = (files, { oxfmt } = {}) => {
      const root = changedRepo({ "apps/engine": "node -e 0" }, {}, "docs/guide.md", { files });
      if (oxfmt) fs.writeFileSync(path.join(root, "node_modules/.bin/oxfmt"), `#!/bin/sh\nexec "${oxfmt}" "$@"\n`);
      return run(root, { ci: false, args: ["--all"] });
    };

    for (const [name, config, where] of [
      ["a top-level variable", { vars: { APP_URL: "http://localhost:3100" } }, "vars.APP_URL"],
      ["an environment variable", { env: { dev: { vars: { API: "http://127.0.0.1:8787" } } } }, "env.dev.vars.API"],
    ]) {
      it(`a wrangler variable that holds only a local address fails: ${name}`, () => {
        const { status, stderr } = checkAll({ "apps/engine/wrangler.jsonc": JSON.stringify(config) });
        assert.notEqual(status, 0);
        assert.ok(stderr.includes(`apps/engine/wrangler.jsonc: ${where} is`), stderr);
      });
    }

    it("a wrangler variable that lists real addresses beside a local one passes", () => {
      const { status, stderr } = checkAll({
        "apps/engine/wrangler.jsonc":
          '{\n  // origins\n  "vars": { "ORIGINS": "https://example.com,http://localhost:3100", },\n}\n',
      });
      assert.equal(status, 0, stderr);
    });

    it("an unformatted file fails and is named", () => {
      const oxfmt = path.join(scriptsDir, "../node_modules/.bin/oxfmt");
      const files = { ".oxfmtrc.json": '{ "ignorePatterns": ["scripts/**"] }\n', "apps/engine/src/a.ts": "let  a\n" };
      const { status, stderr } = checkAll(files, { oxfmt });
      assert.notEqual(status, 0);
      assert.match(stderr, /format: 1 file\(s\) not formatted[\s\S]*apps\/engine\/src\/a\.ts/);
    });
  });

  describe("declared reads", () => {
    const projects = {
      "apps/engine": "node -e 0",
      "apps/marketing": "node -e 0",
      "apps/runner": "node -e 0",
      "packages/contracts": "node -e 0",
    };
    const dependencies = { "apps/engine": ["packages/contracts"] };
    const reads = {
      "apps/engine": ["apps/runner/src/checks.rs"],
      "apps/runner": ["packages/contracts/fixtures/", "docs/guide.md"],
    };
    const files = { "apps/runner/src/checks.rs": "a\n", "packages/contracts/fixtures/case.json": "{}\n" };

    for (const [name, file, expected] of [
      [
        "a file under a declared folder selects its project, the dependents and the reader",
        "packages/contracts/fixtures/case.json",
        ["apps/engine", "apps/runner", "packages/contracts"],
      ],
      [
        "a declared file selects its project and the reader",
        "apps/runner/src/checks.rs",
        ["apps/engine", "apps/runner"],
      ],
      ["a file beside a declared one does not select the reader", "apps/runner/src/other.rs", ["apps/runner"]],
      ["a declared document outside every project selects the reader", "docs/guide.md", ["apps/runner"]],
    ]) {
      it(name, () => {
        const root = changedRepo(projects, dependencies, file, { reads, files });
        const { status, stdout } = run(root, { ci: true, args: ["--base", "main~1"] });
        assert.equal(status, 0);
        assert.deepEqual(ranProjects(stdout), expected);
      });
    }

    it("a path declared with a leading ./ selects the reader", () => {
      const written = { "apps/runner": ["./docs/guide.md"] };
      const root = changedRepo(projects, dependencies, "docs/guide.md", { reads: written, files });
      const { stdout } = run(root, { ci: true, args: ["--base", "main~1"] });
      assert.deepEqual(ranProjects(stdout), ["apps/runner"]);
    });

    const checkAll = (extra, options = {}) => {
      const root = changedRepo(projects, dependencies, "docs/guide.md", {
        ...options,
        files: { "apps/engine/src/limits.ts": "export const limit = 6;\n", ...extra },
      });
      return run(root, { ci: false, args: ["--all"] });
    };

    for (const [name, files, written, target] of [
      [
        "a path to a file",
        { "apps/runner/src/a.ts": 'new URL("../../engine/src/limits.ts", import.meta.url);\n' },
        "../../engine/src/limits.ts",
        "apps/engine/src/limits.ts",
      ],
      [
        "an import without an extension",
        { "apps/runner/src/a.ts": "import { limit } from '../../engine/src/limits';\n" },
        "../../engine/src/limits",
        "apps/engine/src/limits.ts",
      ],
      [
        "a path to a folder",
        { "apps/runner/src/a.mjs": "readdirSync(`../../engine/src`);\n" },
        "../../engine/src",
        "apps/engine/src",
      ],
      [
        "a Rust path from the crate folder",
        {
          "apps/runner/core/Cargo.toml": "[package]\n",
          "apps/runner/core/tests/a.rs": 'concat!(env!("CARGO_MANIFEST_DIR"), "/../../engine/src/limits.ts");\n',
        },
        "/../../engine/src/limits.ts",
        "apps/engine/src/limits.ts",
      ],
      [
        "a path to a document outside every project",
        { "apps/runner/src/a.ts": 'readFileSync("../../../docs/guide.md");\n' },
        "../../../docs/guide.md",
        "docs/guide.md",
      ],
      [
        "a path with a wildcard",
        { "apps/runner/src/a.json": '{ "include": ["../../engine/src/**/*.ts"] }\n' },
        "../../engine/src/**/*.ts",
        "apps/engine/src",
      ],
      [
        "a path to the folder that holds every package",
        { "apps/runner/src/a.mjs": 'readdirSync("../../../packages");\n' },
        "../../../packages",
        "packages",
      ],
    ]) {
      it(`an undeclared read fails and is named: ${name}`, () => {
        const { status, stderr } = checkAll(files);
        const file = Object.keys(files).at(-1);
        assert.notEqual(status, 0);
        assert.ok(stderr.includes(`${file} reads "${written}" (${target})`), stderr);
      });
    }

    it("the hook checks only projects with staged changes, not the readers of a staged file", () => {
      const root = changedRepo(projects, dependencies, "docs/guide.md", { reads, files });
      writeFiles(root, { "apps/runner/src/checks.rs": "b\n" });
      spawnSync("git", ["add", "-A"], { cwd: root });
      const { status, stdout } = run(root, { ci: true });
      assert.equal(status, 0);
      assert.deepEqual(ranProjects(stdout), ["apps/runner"]);
    });

    it("a declared path that does not exist fails and is named", () => {
      const { status, stderr } = checkAll({}, { reads: { "apps/runner": ["apps/engine/src/gone.ts"] } });
      assert.notEqual(status, 0);
      assert.match(stderr, /apps\/runner\/package\.json.*apps\/engine\/src\/gone\.ts.*does not exist/);
    });

    it("a read covered by a workspace dependency, direct or transitive, passes", () => {
      const root = changedRepo(
        { ...projects, "packages/db": "node -e 0" },
        { "apps/engine": ["packages/db"], "packages/db": ["packages/contracts"] },
        "docs/guide.md",
        {
          files: {
            "packages/db/schema.ts": "export {};\n",
            "packages/contracts/limits.ts": "export {};\n",
            "apps/engine/src/a.ts":
              'import "../../../packages/db/schema";\nimport "../../../packages/contracts/limits";\n',
          },
        },
      );
      const { status, stderr } = run(root, { ci: false, args: ["--all"] });
      assert.equal(status, 0, stderr);
    });

    it("a path that stays inside the project from its own folder passes", () => {
      const { status, stderr } = checkAll({
        "apps/runner/src/engine/types.ts": "export {};\n",
        "apps/engine/types.ts": "export {};\n",
        "apps/runner/src/run/a.ts": 'import "../engine/types";\n',
      });
      assert.equal(status, 0, stderr);
    });

    it("a read of a local file that Git does not track passes", () => {
      const { status, stderr } = checkAll({
        "apps/engine/.gitignore": ".env\n",
        "apps/engine/.env": "A=1\n",
        "apps/runner/src/a.mjs": 'readFileSync("../../engine/.env");\n',
      });
      assert.equal(status, 0, stderr);
    });
  });

  describe("the cache key of a project's check", () => {
    const projects = Object.fromEntries(
      ["apps/web", "apps/other", "packages/contracts", "packages/base"].map((dir) => [dir, "node -e 0"]),
    );
    const dependencies = { "apps/web": ["packages/contracts"], "packages/contracts": ["packages/base"] };
    const options = {
      reads: { "apps/web": ["apps/other/shared"] },
      files: { "apps/other/shared/case.json": "{}\n", "apps/other/own.ts": "export {};\n" },
    };
    const keyOf = (root) => {
      const args = ["scripts/check-cache-key.mjs", "apps/web"];
      const { status, stdout, stderr } = spawnSync("node", args, { cwd: root, encoding: "utf8" });
      assert.equal(status, 0, stderr);
      return stdout;
    };

    for (const [name, file, changes] of [
      ["changes with the project's own file", "apps/web/new.ts", true],
      ["changes with a dependency of a dependency", "packages/base/new.ts", true],
      ["changes with a declared read", "apps/other/shared/case.json", true],
      ["changes with the lockfile", "pnpm-lock.yaml", true],
      ["changes with the check scripts", "scripts/check-run.mjs", true],
      ["changes with the workflow", ".github/workflows/check.yml", true],
      ["ignores a file the project does not read", "apps/other/own.ts", false],
      ["ignores the docs", "docs/guide.md", false],
    ]) {
      it(name, () => {
        const root = changedRepo(projects, dependencies, file, options);
        const changed = keyOf(root);
        spawnSync("git", ["checkout", "-q", "main~1"], { cwd: root });
        assert.equal(keyOf(root) !== changed, changes);
      });
    }
  });

  describe("oracle skill pointers", () => {
    const projects = { "apps/engine": "node -e 0", "apps/web": "node -e 0", "apps/site": "node -e 0" };
    const dependsOnOracles = JSON.stringify({
      scripts: { check: "node -e 0" },
      devDependencies: { "@tanstack/oracles": "0.0.1" },
    });
    const installed = (app) => `${app}/node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`;
    const complete = {
      "apps/engine/package.json": dependsOnOracles,
      "apps/web/package.json": dependsOnOracles,
      [installed("apps/engine")]: "skill\n",
      [installed("apps/web")]: "skill\n",
      ".claude/skills/oracles-design/SKILL.md": "pointer\n",
      ".agents/skills/oracles-design/SKILL.md": "pointer\n",
    };
    const without = (file) => Object.fromEntries(Object.entries(complete).filter(([name]) => name !== file));

    for (const [name, files, problems] of [
      ["every pointer in both folders and in each dependent app's install passes", complete, []],
      [
        "a skill that a dependent app's install lacks fails",
        without(installed("apps/web")),
        [`oracle skills: pointer oracles-design has no skill in apps/web: ${installed("apps/web")} is missing`],
      ],
      [
        "a pointer in only one skills folder fails",
        without(".agents/skills/oracles-design/SKILL.md"),
        ["oracle skills: pointer oracles-design is missing .agents/skills/oracles-design/SKILL.md"],
      ],
    ]) {
      it(name, () => {
        const { status, stderr } = run(makeFixture(projects, {}, { files }), { ci: false });
        const reported = stderr.split("\n").filter((line) => line.startsWith("oracle skills:"));
        assert.deepEqual(
          reported.map((line) => line.split(". Fix:")[0]),
          problems,
          stderr,
        );
        assert.equal(status, problems.length ? 1 : 0, stderr);
      });
    }
  });
});
