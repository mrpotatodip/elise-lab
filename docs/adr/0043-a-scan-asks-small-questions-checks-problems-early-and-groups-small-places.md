---
status: accepted
---

# A Scan asks small questions, checks problems early and groups small places

Decided 2026-12-27. The First look was built, measured and removed the same day, and early leads replaced it.

A Runner Scan maps the whole Repo, then gives each hunter up to 15 Coverage units, then checks every problem. In one measured Scan of about 15 minutes, no Agent reported any step for 533 seconds of the hunt, and the first Finding could not show before minute 14. The time of a Scan is mostly the text its Agents write one after the other, so we decided to write less, and to write it at the same time:

- **Early leads.** A short Agent run reads the code beside `recon` and names likely problems: a file, a line, a class and one sentence each. Each goes straight to its Independent check. Nobody sees a lead before that check confirms it.
- **Short hunter answers.** A hunter gets whole places with their code already in the prompt, and answers with a short entry for each Coverage unit and a short pointer for each new problem. The checker writes the only full record.
- **Repair, not redo.** The Runner keeps the good units of a hunter's answer and asks again only for the refused ones. Before, one wrong quote threw away 14 units.
- **Compare while the critic reads.** Candidates in the same files are compared beside the coverage critic, and the check Phase uses that answer when nothing changed.

Terms: `apps/elise-engine-api/GLOSSARY.md` (Coverage unit, Early lead, Independent check, Live finding).

This changes how ADR 0006 groups units and how ADR 0028 orders the Phases. It doesn't change what must be covered or checked.

## Measured

One Scan each of the same 14-unit app, same model. One Scan is a sample, not an average.

| Build | First Finding after the code is ready | Whole Scan | Cost |
| --- | --- | --- | --- |
| Before this work | 199 s | 258 s | $1.15 |
| First look | 108 s | 278 s | $2.88 |
| Small places together, no First look | 108 s | 492 s | $2.02 |
| Early leads, short answers, repair | 41 s | 197 s | $1.50 |
| The same, and the comparison beside the critic | 39 s | 126 s | $1.16 |
| The same, with the code review's fixes | 39 s | 126 s | $1.15 |

The fourth Scan was incomplete: a checker rejected a candidate but gave an empty record twice, so the candidate counted as not checked. The Runner now completes such a rejection from its facts. The fifth Scan met its Profile, but no checker gave an empty record in it, so only tests cover that fix. The code review after the fifth Scan changed the leads, the hunt and that fix again. The sixth Scan measured the result and met its Profile too.

Most of the time between the fourth and the fifth Scan is the coverage critic: it opened a second wave in the fourth and none in the fifth. In the sixth it opened a second wave for one unit, and the Scan took no longer than the fifth. The comparison itself takes about 10 seconds.

## Considered options

- **Finish the whole Scan 100 times faster:** rejected. A Scan of that length writes about 149,000 tokens, so it would need over 100 Agents at once or far less checking.
- **Show problems before the Independent check:** rejected. It is faster, but people would see false alarms, and ADR 0013 lets only checked Findings leave the Runner early.
- **Return the old Report for the same commit:** rejected again, as in ADR 0040. A missed problem would stay missed.
- **A First look at the riskiest places while `recon` runs:** built, measured and removed. The Runner picked places and asked full hunter questions about them. It cost much, saved no hunter work and delayed the hunt.
- **One hunter for each place, however small:** replaced. Many small places meant many hunters that each read little.
- **One question for each Coverage unit:** rejected. Several units share the same code, so it would be read, and paid for, more than once.

## Consequences

- `recon`, `hunt` and `check` can overlap in time. A Phase says what an Agent run does, no longer when it runs. The run that names leads counts as `check`.
- Leads do not replace the hunt. A hunter sees the problems already found, so it does not describe them again, and still judges every unit.
- When no hunted Coverage unit covers the file of a confirmed lead, the Runner adds a unit for that file, owned by the run that read it. A rejected lead leaves no unit: nobody hunted that file, so it must not count as covered.
- The Runner drops a lead that a person already decided about, and one outside the folders of a limited Scan. The prompt says so too, but the code holds the rule.
- The first reading takes at most four parts of 120 KB, the riskiest files first. `leads_left_out` in `run-metadata.json` names the files that did not fit and the leads that were refused. This is no gap in the coverage, because the hunt still judges every unit.
- One ID can name problems in two places. Each place is checked, and a rejection of one never hides the other.
- Early checks spend only the 30% of the Budget cap that the hunt leaves for `check`. While they run, `recon` may use at most 40% of the cap.
- A Finding shown early can be folded into another at the end, when close problems are merged.
- A hunter gets whole places in one group while the group has at most 10 units and its code still fits the hunter's prompt. A place is split only when it alone has more than 10 units. A group whose code would not fit the prompt becomes one group for each place again.
- A diff Scan and a Fix check keep their own way of working: no leads, up to 15 units for each hunter, whole records from the hunter, and a refused answer asked for again as a whole.
