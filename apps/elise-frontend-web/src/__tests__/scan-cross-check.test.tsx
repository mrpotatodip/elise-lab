import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CrossCheckVerdict } from "@repo/contracts/elise";
import { ScanCrossCheck } from "#/modules/scan/components/scan-cross-check";

const REPO = "6f1c1f0e-5d0e-4f43-9d52-0d1f6f1c1f0e";

const verdict = (patch: Partial<CrossCheckVerdict> = {}): CrossCheckVerdict => ({
  verdict: "mitigated",
  citations: [{ repoId: REPO, file: "src/auth/guard.ts", line: 42 }],
  note: "The API checks the owner on every write.",
  commits: [{ repoId: REPO, branch: "main", commit: "0123456789abcdef0123456789abcdef01234567" }],
  outOfDate: false,
  judgedAt: "2026-12-16T10:00:00.000Z",
  ...patch,
});

describe("the Cross-check verdict in the Finding sheet", () => {
  it("shows the verdict, its cited file and line, the commit and the note", () => {
    const html = renderToStaticMarkup(<ScanCrossCheck crossCheck={verdict()} />);
    expect(html).toContain("Covered by another repository");
    expect(html).toContain("src/auth/guard.ts:42");
    expect(html).toContain("main");
    expect(html).toContain("0123456");
    expect(html).toContain("The API checks the owner on every write.");
    expect(html).not.toContain("Out of date");
  });

  it("names the repository of the cited file and of each commit", () => {
    const html = renderToStaticMarkup(
      <ScanCrossCheck crossCheck={verdict({ repos: [{ repoId: REPO, repo: "https://github.com/acme/api" }] })} />,
    );
    expect(html).toContain("acme/api src/auth/guard.ts:42");
    expect(html).toContain("acme/api main at 0123456");
  });

  it("flags a verdict whose branch has a newer scan, and keeps it visible", () => {
    const html = renderToStaticMarkup(<ScanCrossCheck crossCheck={verdict({ outOfDate: true })} />);
    expect(html).toContain("Out of date");
    expect(html).toContain("src/auth/guard.ts:42");
  });

  it.each([
    ["newer_scan", "a newer scan exists"],
    ["not_judged_again", "a later cross-check did not judge this finding again"],
  ] as const)("says why a verdict is out of date: %s", (outOfDateReason, words) => {
    const html = renderToStaticMarkup(<ScanCrossCheck crossCheck={verdict({ outOfDate: true, outOfDateReason })} />);
    expect(html).toContain(words);
  });

  it.each([null, undefined])("shows nothing for a Finding with no verdict (%s)", (none) => {
    expect(renderToStaticMarkup(<ScanCrossCheck crossCheck={none} />)).toBe("");
  });
});
