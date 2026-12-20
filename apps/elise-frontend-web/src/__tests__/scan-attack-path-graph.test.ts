import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DETAIL_HEADINGS,
  FIX_BADGE_LABEL,
  GRAPH_TITLE,
  HARM_END_LABEL,
  STOPPED_BADGE_LABEL,
} from "#/modules/scan/constants";
import type { Finding } from "#/modules/scan/schemas";
import { attackPathGraph } from "#/modules/scan/utils/scan-attack-path-graph";

type FixtureCard = {
  type: string;
  number: number | null;
  label: string;
  place: string | null;
  stopped: boolean;
  kindLabel?: string;
  fixText?: string | null;
};

type FixtureCase = {
  name: string;
  input: {
    state: Finding["state"];
    plain: { what_happens?: string; fix?: string } | null;
    attackPath: NonNullable<NonNullable<Finding["detail"]>["attackPath"]> | null;
  };
  cards: FixtureCard[];
};

const FIXTURE_PATH = "../../../../packages/contracts/fixtures/attack-path-cards/cases.json";
// SAFETY: the fixture file is checked in with this shape.
const FIXTURE = JSON.parse(readFileSync(resolve(__dirname, FIXTURE_PATH), "utf8")) as {
  words: { heading: string; harmLabel: string; fixBadge: string; stoppedBadge: string };
  cases: FixtureCase[];
};
const CASES = FIXTURE.cases;
const CASES_WITH_CARDS = CASES.filter(({ cards }) => cards.length > 0);
const CASES_WITHOUT_CARDS = CASES.filter(({ cards }) => cards.length === 0);

const findingOf = ({ state, plain, attackPath }: FixtureCase["input"]): Finding => ({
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
    plain: plain ? { summary: "s", who: "w", what_happens: "h", fix: "f", check: "c", ...plain } : undefined,
    attackPath: attackPath ?? undefined,
    triage: null,
  },
});

const detailText = (details: { heading: string; text: string }[], heading: string) =>
  details.find((detail) => detail.heading === heading)?.text;

const asFixtureCard = ({
  type,
  number,
  label,
  place,
  stopped,
  details,
}: NonNullable<ReturnType<typeof attackPathGraph>>["cards"][number]): FixtureCard => ({
  type,
  number,
  label,
  place,
  stopped,
  ...(type === "step" && { kindLabel: detailText(details, DETAIL_HEADINGS.kind) }),
  ...(type === "fix" && { fixText: detailText(details, DETAIL_HEADINGS.fix) ?? null }),
});

describe("the Attack path cards shared with the Runner CLI", () => {
  it.each(CASES_WITH_CARDS.map((fixture) => [fixture.name, fixture] as const))("%s", (_name, { input, cards }) => {
    const drawn = attackPathGraph(findingOf(input))?.cards ?? [];

    expect(drawn.map(asFixtureCard)).toEqual(cards);
  });

  it.each(CASES_WITHOUT_CARDS.map((fixture) => [fixture.name, fixture] as const))("%s", (_name, { input }) => {
    expect(attackPathGraph(findingOf(input))).toBeNull();
  });

  it("uses the words the Runner CLI prints", () => {
    expect(FIXTURE.words).toEqual({
      heading: GRAPH_TITLE,
      harmLabel: HARM_END_LABEL,
      fixBadge: FIX_BADGE_LABEL,
      stoppedBadge: STOPPED_BADGE_LABEL,
    });
  });
});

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

  it("is nothing for a Finding with no detail", () => {
    expect(attackPathGraph({ ...finding("confirmed", STEPS), detail: undefined })).toBeNull();
  });
});
