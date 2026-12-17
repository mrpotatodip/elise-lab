import { describe, expect, it } from "vitest";
import type { Finding } from "#/modules/scan/schemas";
import { attackPathGraph } from "#/modules/scan/utils/scan-attack-path-graph";

const STEPS = [
  { kind: "entrypoint" as const, label: "Customer asks for an order", file: "src/routes.ts", line: 4 },
  { kind: "propagation" as const, label: "Order number goes on unchecked", file: "src/orders.ts", line: 9 },
  { kind: "sink" as const, label: "Any order is returned", file: "src/orders.ts", line: 21 },
];

const PLAIN = {
  summary: "Any customer can open another customer's orders.",
  who: "Any signed-in customer",
  what_happens: "They could read other customers' orders.",
  fix: "Check the customer on every order lookup.",
  check: "Ask whoever owns orders if the lookup checks the customer.",
};

const withFixAt = (at: number) => STEPS.map((step, index) => (index === at ? { ...step, fix: true as const } : step));

const finding = (state: Finding["state"], attackPath?: Array<(typeof STEPS)[number] & { fix?: true }>): Finding => ({
  title: "Orders are open",
  state,
  severity: "high",
  place: null,
  detail: {
    class: "access",
    actor: null,
    impact: null,
    evidence: null,
    fix: "Add `customerId` to the query.",
    needs: null,
    plain: PLAIN,
    attackPath,
    triage: null,
  },
});

const cardsOf = (input: Finding) => attackPathGraph(input)?.cards ?? [];

describe("the Attack path graph of a Finding", () => {
  it("numbers the steps and ends a confirmed Finding in the harm", () => {
    expect(cardsOf(finding("confirmed", STEPS)).map(({ type, number, label }) => [type, number, label])).toEqual([
      ["step", 1, STEPS[0].label],
      ["step", 2, STEPS[1].label],
      ["step", 3, STEPS[2].label],
      ["end", null, PLAIN.what_happens],
    ]);
  });

  it("joins each card to the next one, so a one-step path has one arrow", () => {
    const graph = attackPathGraph(finding("confirmed", STEPS.slice(0, 1)));

    expect(graph?.arrows.map(({ from, to }) => [from, to])).toEqual([[graph?.cards[0].id, graph?.cards[1].id]]);
  });

  it("gives each step its place and its kind in the details", () => {
    const [first] = cardsOf(finding("confirmed", STEPS));

    expect([first.place, first.details]).toEqual([
      "src/routes.ts:4",
      [{ heading: "Kind of step", text: "Where it starts" }],
    ]);
  });

  it("keeps the full harm text in the details of the end card", () => {
    expect(cardsOf(finding("confirmed", STEPS)).at(-1)?.details).toEqual([
      { heading: "What would happen", text: PLAIN.what_happens },
    ]);
  });

  it("ends a Finding that needs a person in Not proven yet, with no fix card", () => {
    const cards = cardsOf(finding("needs_validation", withFixAt(1)));

    expect(cards.map(({ type, unproven, stopped }) => [type, unproven, stopped])).toEqual([
      ["step", false, false],
      ["step", false, false],
      ["step", false, false],
      ["end", true, false],
    ]);
    expect(cards.at(-1)?.label).toBe("Not proven yet");
  });

  it.each([
    [
      "the first step",
      0,
      [
        ["step", 1, false],
        ["fix", 2, false],
        ["step", 3, true],
        ["step", 4, true],
        ["end", null, true],
      ],
    ],
    [
      "the last step",
      2,
      [
        ["step", 1, false],
        ["step", 2, false],
        ["step", 3, false],
        ["fix", 4, false],
        ["end", null, true],
      ],
    ],
  ])("puts the fix card after %s and stops what follows", (_name, at, expected) => {
    const cards = cardsOf(finding("confirmed", withFixAt(at)));

    expect(cards.map(({ type, number, stopped }) => [type, number, stopped])).toEqual(expected);
  });

  it("gives the fix card the fix sentence, the detailed fix and the place of the step it belongs to", () => {
    const fix = cardsOf(finding("confirmed", withFixAt(1))).find((card) => card.type === "fix");

    expect([fix?.label, fix?.place, fix?.details]).toEqual([
      "Fix goes here",
      "src/orders.ts:9",
      [
        { heading: "How to fix it", text: PLAIN.fix },
        { heading: "Fix in detail", text: "Add `customerId` to the query." },
      ],
    ]);
  });

  it("has no fix card when no step is flagged", () => {
    expect(cardsOf(finding("confirmed", STEPS)).map((card) => card.type)).not.toContain("fix");
  });

  it.each([
    ["no Attack path", finding("confirmed")],
    ["an empty Attack path", finding("confirmed", [])],
    ["no detail", { ...finding("confirmed", STEPS), detail: undefined }],
  ])("is nothing for %s", (_name, input) => {
    expect(attackPathGraph(input)).toBeNull();
  });
});
