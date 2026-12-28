import { describe, expect, it } from "vitest";
import type { ChangedLines } from "#/modules/source-app/schemas";
import type { ScannedFinding } from "#/modules/source-app/types";
import { introducedFindingsOf } from "#/modules/source-app/utils";

const changes = (files: ChangedLines["files"]): ChangedLines => ({ base: "b", head: "h", files });

const file = (path: string, change: Partial<ChangedLines["files"][number]> = {}) => ({
  path,
  added: [],
  changed: [],
  removed: [],
  ...change,
});

const finding = (id: string, steps: [string, number][]): ScannedFinding => ({
  fingerprint: id,
  status: "confirmed",
  severity: "high",
  estimatedSeverity: null,
  title: id,
  file: steps[0]?.[0] ?? null,
  line: steps[0]?.[1] ?? null,
  path: steps.map(([stepFile, line]) => ({ file: stepFile, line })),
});

const idsOf = (diff: ChangedLines, found: ScannedFinding[]) =>
  introducedFindingsOf(diff, found).map((one) => one.fingerprint);

describe("which findings a pull request introduced", () => {
  const route = finding("route", [
    ["src/route.ts", 10],
    ["src/db.ts", 40],
  ]);

  it("leaves out a finding whose attack path the pull request does not touch", () => {
    const diff = changes([file("src/other.ts", { changed: [[1, 5]] }), file("src/db.ts", { added: [[100, 110]] })]);

    expect(idsOf(diff, [route])).toEqual([]);
  });

  it.each([
    ["a changed line on a step", file("src/db.ts", { changed: [[38, 41]] })],
    ["an added line on a step", file("src/route.ts", { added: [[10, 10]] })],
    ["a changed line between two steps of one file", file("src/db.ts", { changed: [[30, 30]] })],
  ])("counts %s", (_name, touched) => {
    const wide = finding("wide", [
      ["src/db.ts", 20],
      ["src/db.ts", 40],
    ]);

    expect(idsOf(changes([touched]), [route, wide]).length).toBeGreaterThan(0);
  });

  it.each([
    ["the guard sat right above the sink", 39, true],
    ["lines were removed far below the sink", 80, false],
    ["lines were removed far above the first step", 2, false],
  ])("a removed guard counts only on the path: %s", (_name, after, introduced) => {
    const diff = changes([file("src/db.ts", { removed: [{ from: after, to: after + 2, after }] })]);

    expect(idsOf(diff, [route])).toEqual(introduced ? ["route"] : []);
  });

  it("counts a change in a file that was moved, by its new path", () => {
    const diff = changes([file("src/db.ts", { oldPath: "lib/db.ts", changed: [[40, 40]] })]);

    expect(idsOf(diff, [route])).toEqual(["route"]);
  });

  it("introduces nothing for a pure rename, which has no changed lines", () => {
    expect(idsOf(changes([]), [route])).toEqual([]);
  });

  it("falls back to the reported location for a finding with no attack path", () => {
    const lone: ScannedFinding = { ...finding("lone", [["src/a.ts", 7]]), path: [] };

    expect(idsOf(changes([file("src/a.ts", { changed: [[7, 7]] })]), [lone])).toEqual(["lone"]);
  });

  it.each([
    ["an absolute path", "/home/runner/work/app/src/a.ts"],
    ["a backslash path", "src\\a.ts"],
    ["a drive path", "C:/work/src/a.ts"],
    ["a path that leaves the repository", "../outside/a.ts"],
  ])("introduces a finding whose attack path is %s, because no changed line could ever match it", (_name, bad) => {
    const odd = finding("odd", [[bad, 7]]);

    expect(idsOf(changes([file("src/other.ts", { changed: [[1, 5]] })]), [odd])).toEqual(["odd"]);
  });

  it("leaves out a finding with no location at all", () => {
    const nowhere: ScannedFinding = { ...finding("nowhere", []), file: null, line: null };

    expect(idsOf(changes([file("src/a.ts", { changed: [[1, 99]] })]), [nowhere])).toEqual([]);
  });
});
