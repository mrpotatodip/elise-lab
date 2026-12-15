# Sealed Account data

Reference for `apps/elise-engine-api` (`src/modules/sealed-data`). Decision and reasons: `docs/adr/0018-sealed-account-data.md`. Read both before any change that reads or writes Account text.

`DATA_MASTER_KEY` (required, 32 random bytes in base64) locks each Account's Data key in `tenant_data_keys`.

- **Read:** a read of Account text goes through the request's `Unsealer` (`unsealerEffect`): plain text passes, a sealed value opens for the session's own Account or shows "cannot be read".
- **Format:** a sealed text is `sealed:v1:` + base64 `iv.ciphertext`; a sealed R2 file is the 12-byte iv then the ciphertext, with the custom metadata `sealed=v1`. The fingerprint HMAC key is derived from the Data key (HKDF, info `fingerprint`).
- **Write:** a write of Account text goes through the Account's `Sealer` (`sealerEffect`: makes the Data key on first use, fails with no usable master key, never writes plain as a fallback).
- **What is sealed:** Finding fields and finding id, triage notes (also in the audit row), Comments, Runner job text, a Scan's error (not the fixed stall text), upload labels, ledger notes, Archives and Scan files in R2 (`scan_files.size_bytes` stays the plain size).
- **Fingerprints:** written as the Account's HMAC of the readable finding id, except when the Repo already holds that Finding by its old SHA-256 fingerprint: the row keeps the old one until the backfill (`heldFindingsEffect`). A Scan is handed open and decided problems by their fingerprints, so a finding id that is a fingerprint the Repo holds keeps it and takes back the first id, unless the problem was dismissed and the finding shares no file with the held records (any evidence file counts; no file on both sides counts as shared: ADR 0018); of two records of one problem in a Scan the stronger is saved (`identifiedRowsOf`).
- **Never** match, order or compare sealed values in SQL (they differ on every write): open first.
- **Backfill** (`sealBackfillEffect`, `tools/seal-backfill.mjs`, README "Seal old data"): a person runs `pnpm --filter elise-engine-api seal:backfill`, never an agent and never against live without the owner's say. The sealed marker is the resume state (no run table); it writes `fingerprint_hmac` (migration 0116) beside the old fingerprint and leaves indexes to #507. A new table or column of Account text joins `BACKFILL_STEPS` (`sealed-data/utils/backfill-steps.ts`).
