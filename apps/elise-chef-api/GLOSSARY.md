# Chef Glossary

The words used by Chef, the planning tool where an agent asks a grilling Session's Rounds and the user answers them in a browser. Chef keeps the Sessions, Decisions and ADRs.

## Parts

**Chef**:
The user's hosted planning tool, a web page plus an api, where they answer the Rounds of a Session.
_Avoid_: grill UI, grilling app

**Helper**:
The hidden `elise chef run` command on the user's Mac. It reports the git checkouts there as Codebases and starts Claude Code in one for each job Chef sends. The page calls it the agent when it says whether one is connected.
_Avoid_: daemon, Runner (the engine's word)

**Chef token**:
What a Helper, or a coding agent started by hand, signs in to Chef with. A helper token opens a Helper's line and the MCP tools; an agent's token opens only the tools. Made and revoked in the page; Chef stores only its hash.
_Avoid_: API key, access token (the engine's word)

**Codebase**:
One source tree the user plans in, known by its git remote, with a local path where Exports are written. Every Session belongs to one Codebase.
_Avoid_: Repo, Project (the engine's words), workspace

**Context**:
A part of a Codebase with its own glossary, such as the EliseLAB engine or Chef. A glossary term belongs to one Context; an ADR belongs to the Codebase and may name one Context. ADR numbers run once per Codebase.
_Avoid_: module, area, domain

**Session**:
One grilling of one topic in one Codebase, from the first Round until Shared understanding. Never a login session (the engine's word).
_Avoid_: interview, conversation, chat, grilling session

**Round**:
The Questions asked together at one time; it ends when the user submits it.
_Avoid_: batch, step, page

**Question**:
One Decision put to the user, always with a Recommendation.
_Avoid_: prompt, item

**Recommendation**:
The answer Claude proposes for a Question, worded so that "yes" accepts it.
_Avoid_: default, suggestion

## Outcomes

**Answer**:
What the user submits for one Question: accept, their own words, or Deferred.
_Avoid_: response, reply

**Deferred**:
An Answer that says "ask me later": it leaves the Decision open and the Question stays on the Frontier. The agent asks it again in the next Round without being told.
_Avoid_: skipped, pending

**Decision**:
A choice an Answer settles. A Question can have an Answer and still leave its Decision open. A settled Decision can be reopened: it goes back on the Frontier, and the Decisions under it are marked "to check".
_Avoid_: resolution, outcome

**ADR**:
A Decision promoted because it is hard to reverse, surprising without context and the result of a real trade-off. It gets a number and a written reason. Chef holds the record; the repo's `docs/adr/` file is an Export of it.
_Avoid_: design doc, decision record (for a plain Decision)

**Export**:
Writing an ADR or a glossary term from Chef into a repo's markdown file. The file is a copy: edit in Chef, not in the file.
_Avoid_: sync, publish

**Import**:
Reading a Codebase's existing ADR and glossary files into Chef, once. Afterwards Chef holds them and the files are Exports.
_Avoid_: migration, seed

**Decision tree**:
All the Decisions of a Session, each under the Decisions it depends on.
_Avoid_: graph, mind map

**Frontier**:
The open Decisions whose prerequisite Decisions are all settled: the Questions that can be asked now.
_Avoid_: backlog, queue, open questions

**Action**:
A step the user starts from a button in Chef, such as Make spec or Make tickets, carried out by the agent that is waiting. It is not a Decision.
_Avoid_: command, job, task

**Spec**:
What a Session's Shared understanding becomes: the plan for the work, kept in Chef. A Session has at most one Spec, with numbered revisions: settling a reopened Decision and pressing Make spec again writes the next one.
_Avoid_: PRD, parent issue

**Ticket**:
One piece of a Spec's work that a coding agent builds. It names the Tickets it waits for, its acceptance criteria as separate items, and the Decisions it carries out. Its status is open, in progress, in review or done; it is ready when it is open and every Ticket it waits for is done, and "affected" when one of its Decisions changed after it was started.
_Avoid_: issue, sub-issue, task

**Shared understanding**:
The end of a Session: the Frontier is empty and the user has confirmed it.
_Avoid_: done, complete, sign-off
