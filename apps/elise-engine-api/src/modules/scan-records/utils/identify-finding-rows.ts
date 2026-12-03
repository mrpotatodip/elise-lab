import type { HeldFinding, NewFindingRow } from "#/modules/scan-records/types";
import { CANNOT_READ, type Sealer } from "#/modules/sealed-data";

const asHeld = async (sealer: Sealer, row: NewFindingRow, held: HeldFinding) => {
  const first = await sealer.open.text(held.findingId);
  const findingId = first === CANNOT_READ ? row.findingId : first;
  const fingerprintHmac = held.fingerprintHmac ?? (await sealer.fingerprint(findingId));
  return { ...row, findingId, fingerprint: held.fingerprint, fingerprintHmac };
};

const asReported = async (sealer: Sealer, row: NewFindingRow, legacy: ReadonlySet<string>) => {
  const hmac = await sealer.fingerprint(row.findingId);
  return { ...row, fingerprint: legacy.has(row.fingerprint) ? row.fingerprint : hmac, fingerprintHmac: hmac };
};

export const identifiedRowsOf = async (
  sealer: Sealer,
  rows: readonly NewFindingRow[],
  held: readonly HeldFinding[],
  legacy: ReadonlySet<string>,
): Promise<NewFindingRow[]> => {
  const heldBy = new Map(held.map((finding) => [finding.fingerprint, finding]));
  const identified = await Promise.all(
    rows.map((row) => {
      const finding = heldBy.get(row.findingId);
      return finding ? asHeld(sealer, row, finding) : asReported(sealer, row, legacy);
    }),
  );
  const once = new Map<string, NewFindingRow>();
  for (const row of identified) if (!once.has(row.fingerprint)) once.set(row.fingerprint, row);
  return [...once.values()];
};
