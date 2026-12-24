---
layout: ../../layouts/Docs.astro
title: Read your first scan
description: What to open first, how to read a finding, and what Clear to ship, Blocked and Needs review mean.
intro: Your scan finished. Start with the worst finding, then check whether the commit can ship. The dashboard and the Elise CLI show the same results, so use whichever you have open.
order: 1
---

## Open the scan

In the dashboard, open **Scans** and pick the scan. In a terminal, run:

```bash
elise report latest
```

`latest` is the newest scan in your whole account, which may not be the repository you have in mind. If you scan more than one, find the scan's ID first:

```bash
elise scans --repo acme/notes
elise report SCAN_ID
```

Look at the status before anything else. **Succeeded** means the scan finished. It does not mean the code is safe. If the scan failed or someone stopped it, an empty list of findings tells you nothing about the code.

## Look at the counts

The top of the scan page shows what the scan found, how that compares with earlier scans and what it would cost.

![The summary on a scan page. What it found: 3 findings, 1 Critical and 2 High, all confirmed by the scan. Compared with earlier scans: none yet. What it would cost: $2.09.](../../assets/docs/read-your-first-scan/scan-summary.png)

`elise report` prints the same counts. This example is shortened:

```text
Status: succeeded  Profile: standard  Commit: 77827e2
Cost: $2.09, estimated at list price. It ran on my-laptop, so nothing was billed.
Findings: 3 findings (critical 1, high 2, medium 0, low 0, informational 0)
  3 confirmed by the Scan, 0 need a person to check by hand
  3 new, 0 carried over from earlier Scans and seen again
```

You handle the two kinds of finding differently.

- **Confirmed.** The audit verified the problem in the code and gave it a severity.
- **Needs a person.** The problem is likely, but the audit could not prove it. It has no severity. The CLI calls this `needs_validation`.

The cost line is what the scan's AI usage would cost at list price. EliseLAB does not charge you for it, because the scan ran on your own AI login.

On a repository's first scan, every finding is new. From the second scan on, the comparison shows what is new and what Elise already knew about.

## Start with the worst finding

Take Critical first, then High. Either one blocks the commit. Up to three Medium findings can wait, and Low and Informational never block. The FAQ says [what each severity means](/faq#severities).

In the dashboard, select the finding's row to open its side panel.

![The side panel of a Critical, confirmed finding named User list with sign-in tokens is open to anyone. It shows Who could do it, What would happen, How it happens as numbered steps with a green Fix goes here card, How to fix it and the Copy for coding agent button.](../../assets/docs/read-your-first-scan/finding-panel.png)

In a terminal, copy the ID from the last column of the report:

```bash
elise finding de694876
```

![The same finding in a terminal. How it happens is a line of steps: the fix is green at the first step, the next two steps are marked Stopped, and What goes wrong is red at the end.](../../assets/docs/read-your-first-scan/finding-terminal.png)

Read it in this order:

1. **Who could do it.** A problem that any visitor can reach is more urgent than one that needs an admin login.
2. **What would happen.** This is the harm, such as "a stranger can sign in as any user".
3. **How it happens.** These are the steps through your code, from where the attack starts to where the harm happens. For a confirmed finding, they can also show where the fix goes.
4. **How to fix it.** The **Copy for coding agent** button under it copies a prompt you can paste.

The quoted code is under **Details for developers**. Open that part and read the code yourself before you change anything. The audit can be wrong.

Findings from older scans may lack some of these parts. The CLI uses shorter labels: `Who`, `How it happens`, `Impact`, `Evidence` and `Fix`.

## Check the ones that need a person

These findings have **What to check** where the fix would be. It names what the audit could not see, such as a server setting or code in another repository. Go and look.

If the problem is real, fix it. If it is not, mark it as a false positive and write down what you checked. Elise keeps the decision for the next scan, so nobody repeats the check.

## See if the commit can ship

The scan page lists what one scan found. Whether the commit can ship is on the branch page, because that answer also counts other scans of the commit and the decisions your team made. Select the branch name at the top of the scan page and look for **Ready to ship?**

![The top of a branch page. Ready to ship? says Blocked for commit 77827e2, with a Review 3 problems button and a Why? button. What is open says 3 proven problems, 1 Critical and 2 High, and 0 to check.](../../assets/docs/read-your-first-scan/ready-to-ship.png)

In a terminal, run this inside the repository:

```bash
elise verdict . --commit "$(git rev-parse HEAD)"
```

Keep the `--commit` part. Without it, you get the answer for the last commit Elise scanned on that branch, which may be older than the code in front of you.

| Dashboard | CLI | What to do |
| --- | --- | --- |
| Clear to ship | `pass` | Nothing open is over the limits. You can ship. |
| Blocked | `fail` | Fix the confirmed problems that are over the limits, or have an admin accept the risk. |
| Needs review | `needs_review` | Don't ship yet. Check each finding that needs a person. |
| Needs more scans | `cannot_tell` | Elise has no answer yet. Scan this exact commit. |

The limits are no open Critical, no open High and up to three open Medium findings. Select **Why?** next to the answer to see what is missing.

Clear to ship is advice. An audit can miss a vulnerability.

## After you fix something

Push the fix and [check it](/docs/check-a-fix) before you merge. Then scan again. A new commit starts with no answer, even if the one before it was Clear to ship.

A finding does not close because a later scan missed it. It stays open until someone records a decision, so mark it fixed once the fix is merged. [Decide on a finding](/docs/decide-on-a-finding) explains that decision and the other three.
