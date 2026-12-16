import { describe, expect, it } from "vitest";
import type { ScanOptions } from "#/schemas";
import { phaseAgentFiles } from "#/modules/scan-phases";
import { buildAgentScript, buildCloneScript } from "#/modules/scan-sandbox/utils";

const options: ScanOptions = {
  skill: "full",
  model: "claude-haiku-5-5",
  effort: "low",
  profile: "quick",
  maxBudgetUsd: 1,
};

describe("buildAgentScript", () => {
  it("takes an atomic lock first, so a retry starts no second agent", () => {
    const script = buildAgentScript(options);

    expect(script.startsWith("mkdir /workspace/agent.lock 2>/dev/null || exit 0")).toBe(true);
  });

  it("writes the exit code to a temp file, then renames it", () => {
    const script = buildAgentScript(options);

    expect(script).toContain(
      "echo $? > /workspace/agent.exit.tmp && mv /workspace/agent.exit.tmp /workspace/agent.exit",
    );
  });

  it("passes the model, the effort and the dollar cap", () => {
    const script = buildAgentScript(options);

    expect(script).toContain('--model "claude-haiku-5-5" --effort low --max-budget-usd 1');
  });

  it("gives a Phase its own prompt, log, exit file and lock, and what the pool still holds as the cap", () => {
    const script = buildAgentScript({ ...options, skill: "full" }, phaseAgentFiles("hunt"), 1.25);

    expect(script.startsWith("mkdir /workspace/agent-hunt.lock 2>/dev/null || exit 0")).toBe(true);
    expect(script).toContain("--max-budget-usd 1.25");
    expect(script).toContain('"$(cat /workspace/prompt-hunt.txt)"');
    expect(script).toContain("> /workspace/agent-hunt.log 2> /workspace/agent-hunt.err");
    expect(script).toContain(
      "echo $? > /workspace/agent-hunt.exit.tmp && mv /workspace/agent-hunt.exit.tmp /workspace/agent-hunt.exit",
    );
    expect(script).not.toContain("/workspace/agent.");
  });

  it("ignores the clone's own Claude config", () => {
    const script = buildAgentScript(options);

    expect(script).toContain("--setting-sources user");
    expect(script).toContain("rm -rf /workspace/repo/.claude /workspace/repo/CLAUDE.md");
  });
});

describe("buildCloneScript", () => {
  it("kills a slow clone and takes the URL as an argument, not as script text", () => {
    const script = buildCloneScript();

    expect(script).toContain('timeout --kill-after=5 300 git clone --depth 1 -- "$1"');
    expect(script).not.toContain("github.com");
  });

  it("fetches a ref given as the second argument, never as script text, and writes the commit it read", () => {
    const script = buildCloneScript();

    expect(script).toContain('git fetch --depth 1 origin "$2"');
    expect(script).toContain('git fetch --depth 1 origin "refs/heads/$2"');
    expect(script).toContain("echo branch > /workspace/repo.kind");
    expect(script).toContain("echo other > /workspace/repo.kind");
    expect(script).toContain("rev-parse --abbrev-ref HEAD > /workspace/repo.branch");
    expect(script).toContain("rev-parse HEAD > /workspace/repo.sha");
    expect(script.startsWith("set -e;")).toBe(true);
  });
});
