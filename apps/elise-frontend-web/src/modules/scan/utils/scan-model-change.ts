import { SCAN_MODEL_NAMES } from "../constants/scan-option-copy";

const nameOf = (model: string) => SCAN_MODEL_NAMES.find((option) => option.value === model)?.label ?? model;

export function scanModelChange(model: string, previous: string | undefined) {
  if (previous === undefined || previous === model) return null;
  return `The model changed, from ${nameOf(previous)} to ${nameOf(model)}. Some differences can come from that.`;
}
