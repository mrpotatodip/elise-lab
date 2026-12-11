import { describe, expect, it } from "vitest";
import type { Finding } from "#/modules/scan/schemas";
import { scanProblemPicture } from "#/modules/scan/utils/scan-problem-picture";

const STEPS = [
  { kind: "entrypoint", label: "Customer asks for an order", file: "src/routes.ts", line: 4 },
  { kind: "propagation", label: "Order number goes on unchecked", file: "src/orders.ts", line: 9 },
  { kind: "sink", label: "Any order is returned", file: "src/orders.ts", line: 21 },
];

const PLAIN = {
  summary: "Any customer can open another customer's orders.",
  who: "Any signed-in customer",
  what_happens: "They could read other customers' orders.",
  fix: "Check the customer on every order lookup.",
  check: "Ask whoever owns orders if the lookup checks the customer.",
};

const finding = (state: Finding["state"], attackPath?: typeof STEPS): Finding => ({
  title: "Orders are open",
  state,
  severity: "high",
  place: null,
  detail: {
    class: "access",
    actor: null,
    impact: null,
    evidence: null,
    fix: null,
    needs: null,
    plain: PLAIN,
    attackPath,
    triage: null,
  },
});

describe("the problem picture of a Finding", () => {
  it.each([
    [
      "a confirmed Finding: its steps, then a red harm end",
      finding("confirmed", STEPS),
      STEPS.map((step) => step.label),
      { tone: "harm", text: PLAIN.what_happens },
    ],
    [
      "a needs_validation Finding: its steps, then the not proven yet end",
      finding("needs_validation", STEPS),
      STEPS.map((step) => step.label),
      { tone: "unproven", text: "Not proven yet" },
    ],
    [
      "a one-step path: one step, then the end",
      finding("confirmed", STEPS.slice(0, 1)),
      [STEPS[0].label],
      { tone: "harm", text: PLAIN.what_happens },
    ],
  ])("%s", (_name, input, labels, end) => {
    const picture = scanProblemPicture(input);

    expect([picture?.steps.map((step) => step.label), picture?.end]).toEqual([labels, end]);
  });

  it("gives each step its place as file and line", () => {
    expect(scanProblemPicture(finding("confirmed", STEPS))?.steps.map((step) => step.place)).toEqual([
      "src/routes.ts:4",
      "src/orders.ts:9",
      "src/orders.ts:21",
    ]);
  });

  it.each([
    ["no Attack path", finding("confirmed")],
    ["an empty Attack path", finding("confirmed", [])],
    ["no detail", { ...finding("confirmed", STEPS), detail: undefined }],
  ])("is nothing for %s", (_name, input) => {
    expect(scanProblemPicture(input)).toBeNull();
  });
});
