// -----
// A full Scan runs four Phases, one after the other, each as its own
// run of the agent. They share one pool: the Scan's Budget cap.
// -----
export const SCAN_PHASES_ORDER = ["recon", "hunt", "check", "report"] as const;

// -----
// Which of the skill's six phases each Phase runs. The skill's own
// numbering is its workflow; a Phase here is one run of the agent.
// -----
export const SCAN_PHASES_SKILL_PHASES = {
  recon: "Phase 1 (Reconnaissance)",
  hunt: "Phase 2 (Coverage-led hunting waves)",
  check: "Phases 3, 4 and 5 (Candidate validation, Structured output, Independent record verification)",
  report: "Phase 6 (Target-neutral report)",
} as const;

// -----
// Paths in the container, where a Phase finds the repo and keeps its files
// -----
export const SCAN_PHASES_WORK_DIR = "/workspace";
export const SCAN_PHASES_REPO_DIR = "/workspace/repo";
export const SCAN_PHASES_OUT_DIR = "/workspace/out";
export const SCAN_PHASES_PROMPT_PATH = "/workspace/prompt.txt";
export const SCAN_PHASES_AGENT_LOG = "/workspace/agent.log";
export const SCAN_PHASES_AGENT_ERR = "/workspace/agent.err";
export const SCAN_PHASES_AGENT_EXIT = "/workspace/agent.exit";
export const SCAN_PHASES_AGENT_LOCK = "/workspace/agent.lock";

// -----
// Usage
// -----
export const SCAN_PHASES_COST_TOLERANCE_USD = 0.001;
