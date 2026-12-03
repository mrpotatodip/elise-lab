import { FINDING_SEVERITY_VALUES } from "@repo/contracts/elise";
import type { HeldFinding, NewFindingRow } from "#/modules/scan-records/types";
import { CANNOT_READ, type Sealer } from "#/modules/sealed-data";

const firstReadableId = async (sealer: Sealer, held: readonly HeldFinding[]) => {
  for (const finding of held) {
    const id = await sealer.open.text(finding.findingId);
    if (id !== CANNOT_READ) return id;
  }
  return null;
};

const isElsewhere = async (sealer: Sealer, row: NewFindingRow, held: readonly HeldFinding[]) => {
  const files = await Promise.all(held.map((finding) => sealer.open.textOrNull(finding.file)));
  return !files.some((file) => file !== null && file === row.file);
};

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

const identify = async (sealer: Sealer, row: NewFindingRow, heldBy: ReadonlyMap<string, HeldFinding[]>) => {
  const held = heldBy.get(row.findingId);
  const dismissed = held?.some((finding) => finding.decision !== null) ?? false;
  if (held && !(dismissed && (await isElsewhere(sealer, row, held)))) return asHeld(sealer, row, held);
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
  rows: readonly NewFindingRow[],
  held: readonly HeldFinding[],
): Promise<NewFindingRow[]> => {
  const heldBy = Map.groupBy(held, (finding) => finding.fingerprint);
  const identified = await Promise.all(rows.map((row) => identify(sealer, row, heldBy)));
  const strongest = new Map<string, NewFindingRow>();
  for (const row of identified) {
    const kept = strongest.get(row.fingerprint);
    if (!kept || weaknessOf(row) < weaknessOf(kept)) strongest.set(row.fingerprint, row);
  }
  return [...strongest.values()];
};
