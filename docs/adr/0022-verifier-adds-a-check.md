# A verifier adds a check to a unit and never takes it

How a Runner Scan records the check Phase in the coverage ledger (#623 follow-up). Terms: `apps/elise-engine-api/GLOSSARY.md` (Coverage unit, Candidate unit, Owner, Independent check, Profile check).

## The rule

**A hunted unit keeps its hunter as Owner. A verifier adds its check to the unit's checks and changes nothing else.** A Candidate unit ends with the hunter's check and at least one Independent check. The one exception is a prior record carried into a new Scan, whose verifier becomes the Owner, as the skill already says.

The Runner holds the rule in its types: a check-Phase update has no `agent_id` and no `wave`, and it can only add checks. An update that tries to set either is refused with the unit named, and the unit gets one more verification run while money lasts. If that run still adds no Independent check, the unit stays a Candidate unit and the Profile check reports the Scan as it is. Only a unit that was never verified for lack of money becomes `deferred`.

## Why

- A Scan found five real problems and was still marked as having done none of its Profile's work. The verifier had overwritten each unit's Owner and the hunter's check, so no unit showed an Independent check. The skill's validator accepted that ledger, so only the engine's Profile check noticed.
- A prompt sentence cannot hold this alone: the model's habit decided the result. The same shape as the fix for leftover fingerprints applies: the app decides, not the model.
- The reopening of a unit by the critic (a fresh Owner, a higher wave, the old attempt archived) belongs to the hunt Phase and is unchanged.

## What it keeps

- **One shared set of fixture ledgers** in `packages/contracts/fixtures/profile-check/`, each with its expected outcome. The engine's Profile check and the Runner's typed reader must both agree with every fixture, as the Trace classifier does (ADR 0009).
- **The Profile check stays the authority** for what `met`, `lesser` and `unmet` mean. The Runner's types only stop a ledger the check would misread from being written.
- **Runner only.** A cloud Scan is not offered.

## What would change it

Letting a verifier take over a unit in general (not only a carried prior record) is a new decision, because the Profile check's independence rule would then have nothing to measure.
