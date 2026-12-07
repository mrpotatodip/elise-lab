import type { AgentAction } from "@ui-sdk/react/agent";
import { FILE_TABS_LABEL } from "../constants";

export function fileAgentAllows({ component, label, action, confirm }: AgentAction): boolean {
  return !confirm && component === "tabs" && label === FILE_TABS_LABEL && action === "setValue";
}
