# Signals are hints from an outside model, off by default for new Accounts, with a switch

A Signal is a hint from TypeSafe's Jev model about a Finding or a decision (a possible duplicate, a weak accepted-risk reason). We decided that a Signal never changes a Finding, a decision, a fingerprint or the Verdict: a person acts on it or ignores it, so the Verdict stays explainable from fixed rules (ADR 0003). The dashboard may group Findings by a Signal for display only, and grouping never changes a count, a decision or the Verdict. Signals send Finding text, evidence text and decision notes (never source code) to a third party. They were first on for every Account. Since 2026-11-28 a new Account starts with Signals off (`tenants.signals_enabled` defaults to false, migration 0118), because sealed Account text (ADR 0018) must not leave for the TypeSafe model unless an admin opts in; a `tenant_admin` turns them on in the settings. Existing Accounts keep their current value: no data migration changed it. A privacy page that lists the sub-processors (Anthropic and TypeSafe) ships before Stripe live mode. The Account settings show a switch with text that names TypeSafe and lists what is sent, a `tenant_admin` may turn them off, and the change is in the Audit trail. Turning them off stops new requests and hides stored Signals without deleting them. The platform pays for the model calls; they never count against a Scan's Budget or credit.

A Signal reads the model's raw probability against two thresholds. A possible duplicate shows at or above 0.7 (`SIGNAL_YES_THRESHOLD`). A weak reason shows at or below 0.3 (`SIGNAL_NO_THRESHOLD`), where the answer counts as no. A probability between them shows nothing. Both are starting values from TypeSafe's guidance.

The model is one pinned Jev version (`TYPESAFE_MODEL`), never an alias, so thresholds tuned on it do not drift.

A slow answer is no answer. A call that passes `TYPESAFE_TIMEOUT_MS` fails like any other failure of the service, and no Signal is made.

## Considered Options

- Let a confident answer change state (auto-merge duplicates, auto-confirm Findings): rejected, a model answer would then decide what ships.
- Off until an admin turns them on: first rejected; the switch, its text and the privacy page kept customers informed and able to say no. Reversed on 2026-11-28 for new Accounts only, since sealing makes the plain-text call to TypeSafe the one place Account text leaves unsealed.
- Always on with no switch, disclosed only in a privacy policy: rejected, a customer whose rules forbid an unapproved outside service would have no way to say no.
- A bring-your-own TypeSafe key, or charging the Scan's meter: rejected, the cost is a fraction of a cent per Scan.
