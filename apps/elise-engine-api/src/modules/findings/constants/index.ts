export const FINDINGS_ACCEPT_RISK_POWER = "company:findings:accepted_risk:update";
export const UNPROVEN_DISMISSAL_MESSAGE = "Say what you checked before marking an unproven Finding a false positive";
export const LIVE_RISK_MESSAGE = "An admin accepted this risk. Only an admin can change it before its end date";
export const FINDINGS_VERIFY_ONLY_MESSAGE = (scanId: string) =>
  `scanId: this Scan is a fix check, which records no findings. Run \`elise diff ${scanId}\` to see each answer.`;
