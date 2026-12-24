import type { RepoFinding } from "../schemas";

export function RepoWhatToCheck({ finding }: { finding: RepoFinding }) {
  if (finding.severity !== null) return null;
  return (
    <p className="mt-1 line-clamp-2 text-sm leading-relaxed">
      <span className="font-medium">What to check:</span>{" "}
      {finding.plain?.check ??
        finding.needs ??
        "The scan did not say what to check. Open the row and read the evidence."}
    </p>
  );
}
