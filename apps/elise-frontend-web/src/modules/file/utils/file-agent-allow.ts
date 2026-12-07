import type { AgentAction } from "@ui-sdk/react/agent";
import { z } from "zod";
import { FILE_FILTER_LABELS, FILE_TABS_LABEL } from "../constants";

const DateFieldValueSchema = z.union([z.iso.date(), z.literal("")]);

const ALLOWED = [
  { component: "tabs", label: FILE_TABS_LABEL, action: "setValue" },
  { component: "select", label: FILE_FILTER_LABELS.repo, action: "setValue" },
  { component: "select", label: FILE_FILTER_LABELS.branch, action: "setValue" },
  { component: "input", label: FILE_FILTER_LABELS.from, action: "setValue", value: DateFieldValueSchema },
  { component: "input", label: FILE_FILTER_LABELS.to, action: "setValue", value: DateFieldValueSchema },
  { component: "input", label: FILE_FILTER_LABELS.search, action: "setValue" },
  { component: "button", label: FILE_FILTER_LABELS.clear, action: "press" },
];

export function fileAgentAllows({ component, label, action, args, confirm }: AgentAction): boolean {
  if (confirm) return false;
  const rule = ALLOWED.find((item) => item.component === component && item.label === label && item.action === action);
  return rule !== undefined && (rule.value?.safeParse(args[0]).success ?? true);
}
