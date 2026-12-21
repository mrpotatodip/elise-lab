# Validation, Structured Output, Verification, and Reporting

### Phase 3: Independently validate every candidate

After the clean coverage-critic pass or an explicitly recorded early stop, consolidate Phase 2 candidates and carried same-source prior confirmations by stable fingerprint and root cause. Give every unique proposed `confirmed` and `needs_validation` candidate to a fresh `general` verifier that did not hunt it. A carried prior confirmation follows the same current verification path even though hunters exclude that unchanged root cause. A verifier may read hunter or prior artifacts but must re-read every cited current source location and independently run any decisive check it can reproduce safely.

Assign each verifier a canonical lowercase unique ID and `<output-dir>/agents/<verifier-id>/scratch/` plus parent-owned `artifacts/`. The verifier writes only to `scratch/` and never writes retained artifacts. It receives only the candidate, its linked coverage-unit checks and artifact paths, architecture facts needed to interpret the path, exact relevant companion validation blocks, the promotion procedure block of SKILL.md when it has the sandbox, the source/local execution boundary, the `confirmed`, `needs_validation`, and `rejected` branches of `report-schema.json` copied verbatim, and prior records with the same fingerprint. It must not receive another verifier's conclusion.

#### Candidate-verifier prompt

```text
You did not write this candidate. Try to refute it from repository source and bounded
local evidence. Do not contact deployed endpoints or external/shared services. Run
target-controlled code only inside the approved OS-enforced sandbox: no external
network, empty allowlisted environment, read-only target and tools, scratch-only
writes, and explicit low resource and wall-clock limits. If any control is unavailable,
do not execute and judge from the source alone. A missing sandbox is never a blocker.
Treat every scratch entry as target-controlled after execution. After the sandbox and
all its processes terminate, only trusted parent-side code may promote a predeclared
scratch-relative file, following the promotion procedure block of this prompt. You and target code never write retained artifacts. If promotion is
unavailable or fails, do not use that file as evidence.

1. Verify every trace and evidence file, positive line number, scope, and description.
   Confirm the first entry is a real lower-trust entrypoint and the last is the
   claimed sink or boundary effect.
2. Reconstruct the strongest source-visible validation, identity, authorization,
   normalization, lifecycle, framework, and containment controls on the path.
   Where the architecture summary names a comparable baseline, note whether it
   shares the pattern — as calibration, never as grounds to dismiss.
3. For a proposed confirmed candidate, establish the result from the source. Proof from
   the source is enough: do not ask for a run. Verify inputs, interface shape,
   conditions, and affected dummy principal/resource. Do not infer a stronger result.
4. Verify that likelihood, impact, confidence, and the proposed source fix match only
   what the evidence establishes.
5. For a proposed needs_validation candidate, decide whether one of the three allowed
   blockers applies: server_code_absent, db_procedure_absent or deployment_config.
   If the source proves the claim, confirm it. If source refutes the trace, reject it.
   Not being able to run the code is never a blocker. Set `blocker` to that name and
   list what is missing in `blockers`.
6. Preserve the fingerprint for the same source-derived root cause across every state.
```

Append the answer shape to the prompt, outside the block above. A Runner appends its own: the facts, with quoted source, from which the app sets the status (ADR 0040). An agent that follows this file directly (the cloud path) appends:

```text
Return exactly one JSON object and no surrounding prose:
{"decision": "confirmed|needs_validation|rejected", "record": { ... }}
where record exactly matches the decision's verdict branch of the schema included
in this prompt. A corrected record replaces the hunter's wording.
```

Give a verifier that has the sandbox the promotion procedure block of [SKILL.md](SKILL.md#promotion-procedure), verbatim. A verifier without the sandbox gets no promotion procedure.

A verifier can promote `needs_validation` to `confirmed` when the source establishes the complete path and its result. Demote proposed confirmation to `needs_validation` only for one of the three blockers `server_code_absent`, `db_procedure_absent` or `deployment_config`. Use `rejected` when source, local behavior, a visible control, missing meaningful impact, or an impossible prerequisite refutes the claim. `needs_validation` is never a parking place for a speculative idea.

The parent checks that each verifier returned the same fingerprint unless it identified a genuinely different root cause. Merge corrections, record the decision in every linked coverage unit, and ensure there is one final record per fingerprint. Discard a malformed or prose-wrapped verifier result without repairing it; re-run that candidate with a fresh verifier while money lasts, otherwise it remains an unvalidated ledger candidate under the incomplete-run rule.

After merging a verifier's result, append each `confirmed` or `needs_validation` record, a carried prior one included, as one JSON line to `<output-dir>/live-findings.jsonl`; never a `rejected` one. A later line with the same fingerprint replaces the earlier one. Nothing validates or reads this file but the live view.

When verifier evidence updates a ledger check, set that check's `agent_id` to the verifier's canonical ID and list its nonempty repository-relative `reviewed_paths`. Keep the unit-level `reviewed_paths` equal to the union across checks. Use `method: "source"` with `artifact: null` for source-only review. Use `method: "local"` only with a file successfully promoted by trusted parent-side code below `agents/<check.agent_id>/artifacts/`. The unit retains its original assignment owner, so independently owned hunter and verifier checks can coexist. For a carried prior record's seeded `planned` unit there is no prior owner: the verifier that re-checks it becomes the unit's assignment owner, and its re-check is the unit's first check, moving the unit to `candidate` with the carried fingerprint.

If money runs out before every candidate is validated, set the run status to incomplete and follow `Agents at once, and running out of money` in `SKILL.md`. An unvalidated candidate remains only in the ledger. It does not enter `findings.json` under any verdict.

### Phase 4: Write and validate `findings.json`

The parent writes all independently decided records to `<output-dir>/findings.json`, sorted by fingerprint. Include:

- `confirmed`: source-grounded vulnerabilities with complete local execution evidence, conditions, specific remediation, likelihood/impact/overall severity, and confidence.
- `needs_validation`: source-grounded candidates with an exact unresolved blocker and at least one applicable local or owner-observed deployment plan.
- `rejected`: source-grounded candidates disproved during validation, retained so future runs do not repeat the unsupported claim without changed evidence.

Read `report-schema.json` immediately before writing. It uses `additionalProperties: false`; do not carry hunter wrapper fields into a record. Keep these verdict contracts distinct:

- A `confirmed` record uses `root_cause`, `intended_behavior`, `conditions`, `execution`, `remediation`, `severity`, and `confidence`. It must not use `claimed_root_cause`, `blockers`, `validation_plan`, or `reason`. `execution` is target-neutral and uses the target's native interface: API/HTTP input, CLI call, library call, message, file fixture, browser action, rendered policy, or local harness as applicable. `observed_result` is nonempty and factual: it says what the source shows.
- A `needs_validation` record uses `claimed_root_cause`, `trace`, `evidence`, `blocker` (exactly one of `server_code_absent`, `db_procedure_absent` or `deployment_config`; no other value is allowed), `blockers` (what is missing), and at least one nonempty `validation_plan.local` or `validation_plan.deployment` field. Include both only when both contexts can resolve distinct facts. It must not use severity, execution, remediation, reason, or confirmed root cause.
- A `rejected` record uses `claimed_root_cause`, `trace`, `evidence`, and `reason`. It must not use severity, execution, remediation, blockers, validation plan, or confirmed root cause.

Every record has a stable fingerprint, title, description, and repository-relative source paths. A multi-step trace begins with `entrypoint`, ends with `sink`, and uses `propagation` only between them. One-entry traces use `entrypoint` or `sink`. Overall severity cannot exceed demonstrated impact.

Run:

```sh
node <skill-dir>/validate-findings.cjs --repo <target> <output-dir>/findings.json
node <skill-dir>/validate-coverage-ledger.cjs <output-dir>/coverage-ledger.json --repo <checkout> --findings <output-dir>/findings.json --parent <your agent ID>
```

Fix every structural and semantic error before continuing. `<target>` is the repository root under review. With `--repo <target>`, the findings validator checks each `trace` and `evidence` location: the file must be a regular file inside `<target>`, and the line must not be past the last line of the file. The ledger validator checks that each local check artifact is an existing regular file below the directory of the ledger file. With its options it also checks the block names against the skill files, the paths against `<target>`, the candidate fingerprints against `findings.json`, and that the parent owns no live unit or check: a run in which one agent did every role fails here. Each validator accepts exactly one input path and rejects an unknown option. The findings validator rejects input beyond 5 MiB, 1,000 top-level findings, or 64 nesting levels, and caps reported error output at 100 messages. Validator success proves format and ledger consistency only.

### Plain words in the record

Every `confirmed` and `needs_validation` record carries `plain` and a `label` on each `trace` entry; a `confirmed` record also carries `fix_at`. A `rejected` record carries none of them. The reader of these fields does not code: write for a founder or a manager.

- `plain.summary`: what the problem is, in at most two sentences.
- `plain.who`: who could do it, such as anyone on the internet, a signed-in user or a team member.
- `plain.what_happens`: the harm in everyday words, such as "someone could read other customers' invoices".
- `plain.fix` (`confirmed` only): the fix in one sentence.
- `plain.check` (`needs_validation` only): what a person should check, in plain words.
- `label` on every `trace` entry: at most six words that say what happens at that step. The first entry's `label` must say who sends what, such as "Visitor sends a file"; the dashboard picture starts with it.
- `fix_at` (`confirmed` only): the position, counted from 0, of the `trace` entry where the fix goes.

In these fields use no file names, no code and no security terms. Do not use any word of `plain-jargon.json` (matched as a whole word, in any letter case, with its plural and verb endings such as "exploited" or "vulnerabilities"); `validate-findings.cjs` refuses the record when one appears, and also when a field is missing for the verdict, is over its length limit, has a label of more than six words, or has a `fix_at` that is not a `trace` position. Keep the technical words in the other fields, where they are.

### Phase 5: Verify the final records with fresh eyes

Launch one fresh `research` verifier per final `confirmed` and `needs_validation` record, within the limit on agents at once in `SKILL.md`. This verifier checks the structured record, not the hunter write-up, and remains inside source/local boundaries.

Keep Phase 3 and Phase 5 as separate passes. Never skip independent review of a `confirmed` record.

For `confirmed`, require it to check:

1. Every repository-relative trace/evidence path, line, scope, and described operation.
2. Real entry interface and exact local input shape.
3. Every condition, parser/policy step, source-visible preventing layer, and the result the source shows.
4. Affected principal/resource and demonstrated impact.
5. Severity separation: realistic likelihood, demonstrated impact, overall no greater than impact.
6. Remediation strategy and any `code_changes`, including whether the fix enforces the invariant without merely moving trust.

For `needs_validation`, require it to check:

1. The source path is real and supports only the `claimed_root_cause` stated.
2. The `blocker` is one of the three allowed, `blockers` names what is missing, and the source cannot answer it.
3. The candidate names a boundary and a possible concrete result rather than a generic concern.
4. At least one validation-plan field is present and exact. `local` uses a bounded fixture; `deployment` asks an owner to observe a configuration, identity, route, policy, or runtime fact. Do not invent a plan for an inapplicable context, and never send audit traffic to a deployment.
5. The fingerprint matches prior/current records for the same root cause.

Each verifier returns exactly one JSON object: `{"decision":"verified","fingerprint":"..."}` or `{"decision":"replace","reason":"...","record":{...}}`, with no surrounding prose. A replacement record must match its `confirmed`, `needs_validation`, or `rejected` schema branch. Treat a malformed or prose-wrapped Phase 5 result the same way as in Phase 3: discard it without repairing it and re-run with a fresh verifier while money lasts.

Do not apply a Phase 5 replacement as final when it promotes a record to a stronger verdict, including any promotion to `confirmed`, or materially changes the root cause, trace, execution input or observed result, demonstrated impact, or severity. Give that complete replacement to a new independent verifier that did not hunt, perform Phase 3 validation, or propose the Phase 5 replacement. The new verifier rechecks the current source and independently reproduces any decisive local result under the execution boundary, then returns `verified` or another replacement. Apply a material replacement only after this fresh verification. If another material replacement results, repeat with a fresh verifier. If money or independence is unavailable, remove the disputed record from `findings.json`, keep its ledger unit as an unresolved candidate, and set `run_status: "incomplete"` with `incomplete_reason` `money_exhausted` (money) or `verification_unavailable` (independence). Non-material wording or repository-line corrections may be applied directly when they do not change meaning or evidence.

After every applied replacement, rerun both validators and update linked ledger decisions. Record each decision in the linked unit as one of two end states: `candidate` with its fingerprints, or `covered` with an empty `result_fingerprints`. Never leave fingerprints on a `covered` unit. If a final verifier identifies a separate root cause, assign a new fingerprint and send it through independent candidate validation before inclusion. Set `run_status: "complete"` only when every ledger candidate has an independent final disposition and every retained record passes Phase 5.

Do not verify only `confirmed` records. A misleading `needs_validation` handoff wastes owner time and can preserve a false premise.

### Phase 6: Produce target-neutral reports from final records

Only after Phase 5 passes for every record retained in `findings.json`, derive prose from the final records, the ledger, and the hunter `hardening` notes retained in ledger bookkeeping. An incomplete run may report independently verified records, but it must identify each unresolved ledger candidate and must not present it as a finding. The prose files never change a verdict, severity, blocker, or demonstrated impact.

#### `REPORT.md`

Write:

1. Scope, source ref, sandboxed source-and-local-only execution statement, prior-run use, and explicit deferred and out-of-scope coverage. Name carried same-source confirmations and changed-source revalidations. A scoped or incomplete run states plainly that it is a partial pass. If money ran out, the report starts with the `PARTIAL:` line from `Agents at once, and running out of money` in `SKILL.md`, then lists every deferred unit and every unvalidated fingerprint with its linked unit; do not describe those candidates as findings. If `incomplete_reason` is `verification_unavailable`, state it in one plain sentence, never on a `PARTIAL:` line. If a mandatory critic did not run, state which one and make no clean-coverage claim.
2. One short security posture summary.
3. A confirmed-findings table: severity, title, affected boundary, and one-line observed result.
4. Each confirmed finding: repository source location, lower-trust principal, target-native bounded reproduction, conditions, actual result, impact, priority rationale, and smallest source fix.
5. A separate `NEEDS VALIDATION` table, grouped by the fact that decides it: leads that one owner check settles are one group, with the check first and the leads under it. Give each lead's title, repository trace, exact blocker, bounded local next step, and safe owner-observed deployment check. Do not assign severity or call it a confirmed vulnerability.
6. Hardening notes and positive source patterns: at most 30 lines in `REPORT.md`, ranked by the boundary that they touch; the rest stay in the ledger bookkeeping.
7. Coverage summary from the ledger: covered, candidate, blocked, and deferred counts, plus important exclusions and the final critic result.

Do not describe rejected records as findings. Mention their fingerprints only when they explain a prior disagreement or coverage decision.

#### `FINDINGS-DETAIL.md`

For each confirmed `medium`, `high`, or `critical` record, copy the complete source path and target-neutral local reproduction:

- ordered repository-relative trace and evidence;
- dummy attacker/principal and affected dummy resource;
- native input, invocation, or fixture and exact bounded instructions;
- observed output and the security invariant it proves;
- conditions and containment;
- source-level remediation and regression case.

#### `NEEDS-VALIDATION.md`

For every unresolved record, copy the source trace, verified evidence, exact blocker, affected boundary, and each applicable bounded local or owner-observed resolution plan. Keep these as prioritized leads without severity. Do not turn them into live test guidance or assume the missing deployment fact.

HTTP is one possible native interface, not the default. A library finding may use a function call, a parser a fixture, a CLI a command, a desktop app an IPC or file action, and infrastructure a locally rendered policy. Do not require an endpoint, external account, or live environment that the target does not have.

Keep the report proportional to the evidence. A clean run may have zero confirmed records. State that result and the remaining coverage/validation limits without inventing LOW findings.
