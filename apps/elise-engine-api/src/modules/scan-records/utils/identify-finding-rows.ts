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

const changedCode = (reported: string | null | undefined, held: readonly HeldFinding[]) => {
  const codes = held.flatMap((finding) => finding.codeHmac ?? []);
  return !!reported && codes.length > 0 && !codes.includes(reported);
};

const judge = async (
  sealer: Sealer,
  row: ReportedFindingRow,
  files: readonly string[],
  held: readonly HeldFinding[],
) => {
  if (!held.some((finding) => finding.decision !== null)) return "same";
  if (await isElsewhere(sealer, files, held)) return "elsewhere";
  return changedCode(row.codeHmac, held) ? "changed" : "same";
};

const asHeld = async (sealer: Sealer, row: NewFindingRow, held: readonly HeldFinding[]) => {
  const id = await firstReadableId(sealer, held);
  const stored = held.find((finding) => finding.fingerprintHmac !== null)?.fingerprintHmac;
  const fingerprintHmac = stored ?? (id === null ? null : await sealer.fingerprint(id));
  return { ...row, findingId: id ?? row.findingId, fingerprint: held[0].fingerprint, fingerprintHmac };
};

const identify = async (
  sealer: Sealer,
  { evidenceFiles, ...reportedRow }: ReportedFindingRow,
  heldBy: ReadonlyMap<string, HeldFinding[]>,
  heldByIdentity: ReadonlyMap<string, HeldFinding[]>,
) => {
  const files = evidenceFiles ?? (reportedRow.file ? [reportedRow.file] : []);
  const row = { ...reportedRow, evidenceFilesJson: JSON.stringify(files) };
  const named = heldBy.get(row.findingId);
  const sameIdentity = row.identityHmac ? (heldByIdentity.get(row.identityHmac) ?? []) : [];
  const identityPrints = new Set(sameIdentity.map((finding) => finding.fingerprint));
  const matches = [named, ...[...identityPrints].map((print) => heldBy.get(print))].filter((held) => !!held);
  let earlierFingerprint: string | undefined;
  for (const held of matches) {
    const answer = await judge(sealer, row, files, held);
    if (answer === "same") {
      const isLinked = held.some((finding) => finding.earlierFingerprint === earlierFingerprint);
      return {
        ...(await asHeld(sealer, row, held)),
        earlierFingerprint: isLinked ? earlierFingerprint : undefined,
      };
    }
    if (answer === "changed") earlierFingerprint = held[0].fingerprint;
  }
  const ownHmac = await sealer.fingerprint(row.findingId);
  let fingerprint = heldBy.has(row.fingerprint) ? row.fingerprint : ownHmac;
  let fingerprintHmac = ownHmac;
  for (let held = heldBy.get(fingerprint); held; held = heldBy.get(fingerprint)) {
    const answer = await judge(sealer, row, files, held);
    if (answer === "same") break;
    if (answer === "changed") earlierFingerprint = fingerprint;
    fingerprint = await sealer.fingerprint(fingerprint);
    fingerprintHmac = fingerprint;
  }
  return { ...row, fingerprint, fingerprintHmac, earlierFingerprint };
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
