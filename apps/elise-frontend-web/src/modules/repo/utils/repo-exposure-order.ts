const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3, informational: 4 } as const;

type Ranked = { fingerprint: string; severity: keyof typeof SEVERITY_RANK | null; needsLogin?: boolean | null };

const exposureRank = ({ needsLogin }: Ranked) => (needsLogin === false ? 0 : needsLogin === true ? 2 : 1);
const severityRank = ({ severity }: Ranked) => (severity === null ? 5 : SEVERITY_RANK[severity]);

export const byExposureSeverityIdentity = (a: Ranked, b: Ranked) =>
  exposureRank(a) - exposureRank(b) ||
  severityRank(a) - severityRank(b) ||
  (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0);
