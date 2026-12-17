import {
  ATTACK_PATH_KIND_LABELS,
  DETAIL_HEADINGS,
  FIX_BADGE_LABEL,
  FIX_STEP_LABEL,
  HARM_END_LABEL,
  HARM_FALLBACK_TEXT,
  STOPPED_BADGE_LABEL,
  UNPROVEN_END_TEXT,
} from "../constants";
import type { Finding } from "../schemas";

export type AttackPathGraph = { cards: AttackPathCard[]; arrows: AttackPathArrow[] };

export type AttackPathCard = {
  id: string;
  type: "step" | "fix" | "end";
  number: number | null;
  label: string;
  place: string | null;
  stopped: boolean;
  unproven: boolean;
  details: { heading: string; text: string }[];
};

export type AttackPathArrow = { id: string; from: string; to: string };

type Draft = Omit<AttackPathCard, "number" | "stopped">;

export function attackPathCardText({ type, number, label, stopped, unproven }: AttackPathCard) {
  const name = type === "end" && !unproven ? `${HARM_END_LABEL}: ${label}` : label;
  const marks = [type === "fix" && FIX_BADGE_LABEL, stopped && STOPPED_BADGE_LABEL].filter(Boolean);
  return [number === null ? name : `${number}. ${name}`, ...marks].join(", ");
}

const detailsOf = (entries: [string, string | null | undefined][]) =>
  entries.flatMap(([heading, text]) => (text ? [{ heading, text }] : []));

export function attackPathGraph({ state, detail }: Finding): AttackPathGraph | null {
  const path = detail?.attackPath;
  if (!path || path.length === 0) return null;
  const unproven = state === "needs_validation";
  const fixAt = unproven ? -1 : path.findIndex((step) => step.fix);

  const drafts = path.flatMap(({ kind, label, file, line }, index): Draft[] => {
    const place = `${file}:${line}`;
    const step: Draft = {
      id: `step-${index}`,
      type: "step",
      label,
      place,
      unproven: false,
      details: detailsOf([[DETAIL_HEADINGS.kind, ATTACK_PATH_KIND_LABELS[kind]]]),
    };
    if (index !== fixAt) return [step];
    const fix: Draft = {
      id: "fix",
      type: "fix",
      label: FIX_STEP_LABEL,
      place,
      unproven: false,
      details: detailsOf([
        [DETAIL_HEADINGS.fix, detail.plain?.fix],
        [DETAIL_HEADINGS.fixDetail, detail.fix],
      ]),
    };
    return [step, fix];
  });

  const harm = detail.plain?.what_happens ?? HARM_FALLBACK_TEXT;
  drafts.push({
    id: "end",
    type: "end",
    label: unproven ? UNPROVEN_END_TEXT : harm,
    place: null,
    unproven,
    details: detailsOf([[DETAIL_HEADINGS.harm, harm]]),
  });

  const fixCard = drafts.findIndex((card) => card.type === "fix");
  const cards = drafts.map((card, index) => ({
    ...card,
    number: card.type === "end" ? null : index + 1,
    stopped: fixCard >= 0 && index > fixCard,
  }));
  const arrows = cards.slice(1).map(({ id }, index) => ({ id: `to-${id}`, from: cards[index].id, to: id }));
  return { cards, arrows };
}
