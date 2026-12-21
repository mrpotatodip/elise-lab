import { z } from "zod";
import { FINDING_SEVERITY_VALUES } from "@repo/contracts/elise";
import type { HeldFinding, NewFindingRow, ReportedFindingRow } from "#/modules/scan-records/types";
import { CANNOT_READ, type Sealer } from "#/modules/sealed-data";

const firstReadableId = async (sealer: Sealer, held: readonly HeldFinding[]) => {
  for (const finding of held) {
    const id = await sealer.open.text(finding.findingId);
    if (id !== CANNOT_READ) return id;
  }
  return null;
};

const FilesJson = z.array(z.string());

const listedFiles = (text: string) => {
  try {
    return FilesJson.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
};

const filesOf = async (sealer: Sealer, finding: HeldFinding): Promise<string[]> => {
  const stored = await sealer.open.textOrNull(finding.evidenceFilesJson);
  const listed = stored === null ? undefined : listedFiles(stored);
  if (listed) return listed;
  const first = await sealer.open.textOrNull(finding.file);
  return first === null ? [] : [first];
};

const isElsewhere = async (sealer: Sealer, reported: readonly string[], held: readonly HeldFinding[]) => {
  const heldFiles = (await Promise.all(held.map((finding) => filesOf(sealer, finding)))).flat();
  if (heldFiles.length === 0 && reported.length === 0) return false;
  return !reported.some((file) => heldFiles.includes(file));
};

const changedCode = (reported: string | null | undefined, held: string | null) =>
  !!reported && !!held && reported !== held;

const asHeld = async (sealer: Sealer, row: NewFindingRow, held: readonly HeldFinding[]) => {
  const id = await firstReadableId(sealer, held);
  const stored = held.find((finding) => finding.fingerprintHmac !== null)?.fingerprintHmac;
  const fingerprintHmac = stored ?? (id === null ? null : await sealer.fingerprint(id));
  return { ...row, findingId: id ?? row.findingId, fingerprint: held[0].fingerprint, fingerprintHmac };
};

const asReported = async (sealer: Sealer, row: NewFindingRow, isLegacy: boolean) => {
  const hmac = await sealer.fingerprint(row.findingId);
  return { ...row, fingerprint: isLegacy ? row.fingerprint : hmac, fingerprintHmac: hmac };
};

const identify = async (
  sealer: Sealer,
  { evidenceFiles, ...reportedRow }: ReportedFindingRow,
  heldBy: ReadonlyMap<string, HeldFinding[]>,
  heldByIdentity: ReadonlyMap<string, HeldFinding[]>,
) => {
  const byIdentity = reportedRow.identityHmac ? heldByIdentity.get(reportedRow.identityHmac) : undefined;
  const held = heldBy.get(reportedRow.findingId) ?? byIdentity;
  const decided = held?.find((finding) => finding.decision !== null);
  const reported = evidenceFiles ?? (reportedRow.file ? [reportedRow.file] : []);
  const row = { ...reportedRow, evidenceFilesJson: JSON.stringify(reported) };
  if (held && decided && changedCode(reportedRow.codeHmac, decided.codeHmac)) {
    return { ...(await asReported(sealer, row, false)), earlierFingerprint: decided.fingerprint };
  }
  if (held && !(decided && (await isElsewhere(sealer, reported, held)))) return asHeld(sealer, row, held);
  return asReported(sealer, row, heldBy.has(row.fingerprint));
};

const weaknessOf = (row: NewFindingRow) =>
  row.severity ? FINDING_SEVERITY_VALUES.indexOf(row.severity) : FINDING_SEVERITY_VALUES.length;

export const withOrigin = (row: NewFindingRow, seen: ReadonlySet<string>): NewFindingRow => ({
  ...row,
  origin: seen.has(row.fingerprint) ? "carried" : "new",
});

export const identifiedRowsOf = async (
  sealer: Sealer,
  rows: readonly ReportedFindingRow[],
  held: readonly HeldFinding[],
): Promise<NewFindingRow[]> => {
  const heldBy = Map.groupBy(held, (finding) => finding.fingerprint);
  const heldByIdentity = Map.groupBy(
    held.filter((finding) => finding.identityHmac !== null),
    (finding) => finding.identityHmac ?? "",
  );
  const identified = await Promise.all(rows.map((row) => identify(sealer, row, heldBy, heldByIdentity)));
  const strongest = new Map<string, NewFindingRow>();
  for (const row of identified) {
    const kept = strongest.get(row.fingerprint);
    if (!kept || weaknessOf(row) < weaknessOf(kept)) strongest.set(row.fingerprint, row);
  }
  return [...strongest.values()];
};
