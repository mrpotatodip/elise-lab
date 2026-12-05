import { describe, expect, it } from "vitest";
import { scanFindingNeighbours } from "#/modules/scan/utils/scan-finding-neighbours";

describe("scanFindingNeighbours", () => {
  const ids = ["a", "b", "c", "d"];

  it.each([
    ["first row", "a", { previous: undefined, next: "b", position: 1 }],
    ["middle row", "c", { previous: "b", next: "d", position: 3 }],
    ["last row", "d", { previous: "c", next: undefined, position: 4 }],
  ])("steps from a visible Finding: %s", (_, open, expected) => {
    expect(scanFindingNeighbours(ids, open, 0)).toEqual(expected);
  });

  it("steps from the slot of a hidden Finding and shows no position", () => {
    expect(scanFindingNeighbours(["a", "b", "d"], "c", 2)).toEqual({ previous: "b", next: "d", position: undefined });
  });

  it("has no next when the hidden Finding was past the last row", () => {
    expect(scanFindingNeighbours(["a", "b"], "z", 5)).toEqual({ previous: "b", next: undefined, position: undefined });
  });

  it("has no neighbours in an empty list", () => {
    expect(scanFindingNeighbours([], "z", 1)).toEqual({ previous: undefined, next: undefined, position: undefined });
  });
});
