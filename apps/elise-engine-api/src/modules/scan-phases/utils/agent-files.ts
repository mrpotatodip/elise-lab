import {
  SCAN_PHASES_AGENT_ERR,
  SCAN_PHASES_AGENT_EXIT,
  SCAN_PHASES_AGENT_LOCK,
  SCAN_PHASES_AGENT_LOG,
  SCAN_PHASES_PROMPT_PATH,
  SCAN_PHASES_WORK_DIR,
} from "#/modules/scan-phases/constants";
import type { AgentFiles, FullPhase } from "#/modules/scan-phases/types";

export const DEFAULT_AGENT_FILES: AgentFiles = {
  prompt: SCAN_PHASES_PROMPT_PATH,
  log: SCAN_PHASES_AGENT_LOG,
  err: SCAN_PHASES_AGENT_ERR,
  exit: SCAN_PHASES_AGENT_EXIT,
  lock: SCAN_PHASES_AGENT_LOCK,
};

// -----
// A Phase has files of its own, so a later Phase never reads the exit
// code of an earlier one and each Phase's log stays to read.
// -----
export const phaseAgentFiles = (phase: FullPhase): AgentFiles => ({
  prompt: `${SCAN_PHASES_WORK_DIR}/prompt-${phase}.txt`,
  log: `${SCAN_PHASES_WORK_DIR}/agent-${phase}.log`,
  err: `${SCAN_PHASES_WORK_DIR}/agent-${phase}.err`,
  exit: `${SCAN_PHASES_WORK_DIR}/agent-${phase}.exit`,
  lock: `${SCAN_PHASES_WORK_DIR}/agent-${phase}.lock`,
});
