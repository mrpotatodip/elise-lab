// -----
// A Demo Repo's address is a github.com one under an owner no
// GitHub account can have (a login holds no dot), so it never
// meets a real Repo, and triage and Comments find it by address
// like any other.
// -----
export const DEMO_REPO_OWNER = "elise.demo";

// -----
// Refusals
// -----
export const DEMO_NOT_SCANNABLE =
  "This is the demo Repo: it holds a stored Scan and cannot be scanned. Add your own repo to run a Scan";
export const DEMO_NOT_ADDABLE = "This address is kept for the demo Repo: open the demo instead, or add your own repo";
export const DEMO_ADDRESS_TAKEN =
  "A Repo of yours already uses the demo's address and holds Scans or decisions, so the demo was not opened";
