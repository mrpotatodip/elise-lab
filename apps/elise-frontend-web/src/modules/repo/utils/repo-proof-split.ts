export function repoProofSplit<T extends { severity: string | null }>(findings: readonly T[]) {
  return {
    proven: findings.filter((finding) => finding.severity !== null),
    toCheck: findings.filter((finding) => finding.severity === null),
  };
}
