import { SCAN_CAP_USD, SCAN_MODEL_UNREPORTED } from "@repo/contracts/elise";
import type { CreateScanInput, ScanStatus } from "../schemas";

export type ScanOption<T extends string> = {
  value: T;
  label: string;
  description: string;
};

// -----
// Names for showing a stored scan's Skill. Nobody picks a Skill any more:
// a new scan always runs the full one, and only an older scan can be lite.
// -----
export const SCAN_SKILL_OPTIONS: readonly ScanOption<ScanStatus["skill"]>[] = [
  {
    value: "lite",
    label: "Quick review",
    description: "A fast first look for common security mistakes. Good for small projects or a quick check.",
  },
  {
    value: "full",
    label: "Full audit",
    description:
      "A deeper, multi-step review where every confirmed finding is independently verified. Takes longer and uses more budget.",
  },
];

// -----
// Names for showing a stored scan's profile and effort. Nobody picks
// either any more.
// -----
export const SCAN_PROFILE_NAMES: readonly { value: ScanStatus["profile"]; label: string }[] = [
  { value: "quick", label: "Focused" },
  { value: "standard", label: "Balanced" },
  { value: "deep", label: "Exhaustive" },
];

export const SCAN_EFFORT_NAMES: readonly { value: ScanStatus["effort"]; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Maximum" },
];

export const SCAN_MODEL_OPTIONS: readonly ScanOption<NonNullable<CreateScanInput["model"]>>[] = [
  { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", description: "Balanced speed and quality." },
  {
    value: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    description: "Fastest and lowest cost, with a lighter touch.",
  },
];

// -----
// What the form offers. `none` names no model and is not sent.
// -----
export const SCAN_MODEL_PICK_OPTIONS: readonly ScanOption<NonNullable<CreateScanInput["model"]> | "none">[] = [
  { value: "none", label: "No model named", description: "Leaves the choice to your Runner. See the note below." },
  ...SCAN_MODEL_OPTIONS,
];

export const SCAN_MODEL_RULE =
  "If you name no model, the audit uses the one set in Claude Code on your Runner. A Runner that can't read it yet uses Claude Sonnet 5.5.";

export const SCAN_SPEND_LIMIT_DEFAULT_USD = SCAN_CAP_USD;

// -----
// Names for showing a scan's model. A model this build does not list is
// shown by its ID.
// -----
export const SCAN_MODEL_NAMES: readonly { value: string; label: string }[] = [
  ...SCAN_MODEL_OPTIONS,
  { value: "claude-sonnet-5-6", label: "Claude Sonnet 5.6" },
  { value: "claude-opus-5-6", label: "Claude Opus 5.6" },
  { value: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { value: "claude-fable-5-2", label: "Claude Fable 5.2" },
  { value: SCAN_MODEL_UNREPORTED, label: "Not reported" },
];
