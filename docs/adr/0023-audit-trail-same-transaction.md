# The Audit trail: a change and its row commit together

How `apps/elise-engine-api` records who changed what. Terms: `apps/elise-engine-api/GLOSSARY.md` (Audit trail, Account, Party, Finding, Sealed). This ADR holds the rules that every writer of an audit row follows. ADR 0003 holds the Verdict rules for triage decisions and accepted risk, and ADR 0018 holds sealing.

## The rule

**A change and its Audit trail row are saved in one transaction.** Either both exist or neither does. A caller of `insertAuditEntry` passes the `db` of the transaction that makes the change, never a separate connection. If the audit insert fails, the change rolls back with it.

Triage decisions and comment deletes run under `withTenant`, which is one transaction for the whole request, so they follow the rule without opening another one. The team, group and project writers open their own transaction and pass it in.

## What a row holds

- **The facts of the change, and nothing secret.** `AuditDetails` is a fixed list of fields. None of them can hold a token, a hash or a password. An Anthropic key change records only its last four characters.
- **The Account is in `after`.** The table `access_audit_log` has no tenant column, so every row carries `tenantId` inside `after`. A read of one Account's rows filters on it.
- **`subjectId` is the row that changed.** It is not a foreign key, so the trail outlives the row it names.
- **`before` is the state it replaced.** It is empty for a first write.
- **Newest first breaks ties on `xmin`.** Two rows can share a `created_at`, and the table has no column that only grows, so a list of changes orders next by the writing transaction's ID.

## Who is the actor

The actor is the Party behind the signed-in login. The service token names no one, so its rows have no actor.

## Triage decisions

- **Every triage decision is audited, whatever its status.** The action is `finding.triage.set`, or `finding.risk.accepted` for an accepted risk. `before` holds the previous decision of that Finding and `after` the new one.
- **The note is saved Sealed.** The triage row holds the sealed note, and so do the `before` and `after` of its audit row. The thread opens the note when it reads the row back (ADR 0018). A row whose `after` does not parse as a decision is left out of the thread.
- **An accepted risk needs an actor.** The service token is refused, and the request needs a reason and a number of days. The route checks that the login holds the accepted-risk Power (ADR 0003).
- **The thread reads decisions from the trail.** A Finding's thread merges its comments with the audit rows of its triage row, oldest first. Each source gives its latest `FINDING_THREAD_EVENT_LIMIT` events, so the latest events of the merge are always among them. A decision made with the service token has no actor name in the thread.

## Comment deletes

Deleting a Comment empties its body, stamps who deleted it and when, and writes `finding.comment.deleted` in the same transaction. The update only matches a live comment, so a second delete changes nothing and writes no row.
