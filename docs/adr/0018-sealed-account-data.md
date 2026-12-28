# An Account's text is Sealed in the database

How the engine keeps the free text of an Account out of a copy of the database. Terms: `apps/elise-engine-api/GLOSSARY.md` (Sealed, Data key, Account, Finding).

## The rule

**The engine seals an Account's free text with that Account's Data key before it writes it, and unseals it only for a signed-in member of that same Account.** The Data key is made on first use, one for each Account. A master key, held only in the Worker as a required secret, locks every Data key. Only the locked Data key is stored.

Sealed: the free text of a Finding (title, class, file, impact, evidence, fix, needs, and the readable `finding_id`), triage notes, Comments, the text of a Runner job (prompt, options, priors, files, error), a Scan's error, upload labels, the ledger note, Archives and the report files in R2. Not sealed: IDs, statuses, severity, Verdict, counts and dates, because the database sorts and filters on them.

**Fingerprints.** The fingerprint that matches a Finding to its earlier self becomes a keyed HMAC with a key of the Account, so it still matches and a thief cannot guess a title from it. The unique indexes move to the HMAC.

**A dismissed Finding found again.** A Finding a Scan reports under a fingerprint the Repo holds keeps that fingerprint, so a decision made on it (false positive, accepted risk, duplicate) carries over. Two rules say when a dismissed one is saved as new instead (decided 2026-12-05, #742): 1) the held and the new records must share a file; any file of the new record's evidence counts, in any order, against any evidence file of any held record. A record stores every evidence file in `scan_findings.evidence_files_json` (a JSON array, sealed like the other text, #744). A row kept before that column holds its first file only, in `file`, and the engine reads that instead; migration 0128 copies a plain `file` into the new column, and the seal backfill covers the column. 2) A problem with no file in both the held and the new records counts as the same file, so its decision carries over. A problem with a file on one side only has no shared file and is saved as new.

The two rules, and the rule that a decision holds only for the quoted code it was made on (ADR 0040), apply however the Finding is matched: by its fingerprint, by its own ID (plain or keyed) or by its identity (#1245). A Finding saved as new under an ID that is taken gets the keyed hash of the taken fingerprint as its own, and later Scans look it up there, so it stays one Finding. It links to the earlier decision only when the file is the same and the quoted code changed.

**Opening.** The engine unwraps the Data key once for each request. A field that does not open shows "cannot be read" and is logged. It never falls back to the sealed text. No path opens one Account's data for another, support included.

**Rollout.** One deploy for each step, and none breaks the one before: 1) schema, key table, and read code that takes sealed or plain values; 2) write sealed values; 3) backfill old rows, one Account at a time, marked per row so it can resume; 4) rebuild the unique indexes on the HMAC and stop reading plain text.

## Why

- **A hash cannot be read again.** The dashboard must show the text, so the text is locked, not hashed.
- **Server-side, not end-to-end.** With a key only the customer holds, the engine could not read a Finding. Dedupe, Signals, "Scans learn", the Verdict, the overview and emails all read Finding text. A lost key would lose the data, and every Team member would need the key. Server-side sealing keeps all of them and stops the leak we are afraid of: a database copy, a backup or an export.
- **One Data key for each Account.** A sealed value copied to another Account's row does not open, and a key can be changed for one Account alone.
- **A new master secret.** `KEY_ENCRYPTION_SECRET` is optional and guards the Anthropic key. Losing or changing it must not touch Findings.
- **The engine seals, the Runner does not.** The Runner sends text over TLS and the engine seals it on arrival, so no Runner release is needed.

## An Account's own Anthropic key

The Anthropic key an Account brings is sealed apart from its other text, with AES-GCM under a key made from `KEY_ENCRYPTION_SECRET`. The Account's ID is bound in as additional data, so a sealed key copied to another Account's row does not open.

Only the sealed key and its last four characters are stored. The dashboard learns whether a key is set and those four characters, never the key. The audit row holds the last four characters too.

The key is tried against Anthropic before it is saved, so a typo fails when the person saves it and not in the middle of a Scan. Anthropic refusing the key (401 or 403) is a bad key. Any other failure, such as an outage or no answer in time, is an external error and says nothing about the key.

Anthropic is asked before the database transaction opens, so the slow call holds no connection.

The sealed key travels with the Scan to the Outbound handler, which opens it for each model call (ADR 0024). A key that will not open is never swapped for the platform's key: the Account chose to pay for its Scans, so the call is refused and the Scan stops.

The Workflow reads the sealed key inside its `prepare` step, which does not return it. So the key is never kept in the Workflow's saved state, and a key set or removed before a retry is the one the retry uses.

## Consequences

- The Worker and its master key are trusted. Someone who holds both reads everything. Keep a copy of the master key in a second secret store: if it is lost, every Account's text is lost. Changing the master key re-wraps the Data keys and leaves the data alone.
- The database cannot search, sort or group by sealed text. A search by words must run in the Worker after unsealing.
- The duplicate and weak-reason Signals still send plain Finding text to the TypeSafe model. Sealing does not cover that call. Decided 2026-11-28 (#508): Signals are off by default for new Accounts and an admin can opt in (ADR 0011); existing Accounts keep their value.
- Claude Code on a Runner still sends repo text to Anthropic. That is out of scope.
- While the backfill runs, a row may hold the old fingerprint. Read code treats it as the same Finding as the new one.
