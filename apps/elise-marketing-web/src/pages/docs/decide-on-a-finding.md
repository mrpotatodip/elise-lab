---
layout: ../../layouts/Docs.astro
title: Decide on a finding
description: When to use Fixed, False positive, Accepted risk and Duplicate, and what each one does to the commit's answer.
intro: A finding stays open until a person decides what to do with it. There are four decisions, and they don't all unblock a commit.
order: 2
---

## Pick a decision

| Decision | Use it when | Does it unblock this commit? |
| --- | --- | --- |
| Fixed | You changed the code and the change is merged. | No. Scan the new commit. |
| False positive | You checked, and the problem is not real. | Yes |
| Accepted risk | The problem is real, and you will ship with it for now. | Yes, until the end date |
| Duplicate | Another finding already describes the same problem. | Only if the other finding doesn't block it |

A commit can have several findings that block it. Deciding on one does not clear the others.

## Record it in the dashboard

Open the repository and pick the branch. Under **Findings on this branch**, each row has a **Your decision** menu.

![The Proven problems list on a branch page, with one Critical and two High findings marked Blocks shipping. The Your decision menu of the first one is open and lists Open, Fixed, False positive, Accepted risk and Duplicate.](../../assets/docs/decide-on-a-finding/decision-menu.png)

To talk it over first, select **Discussion** in the same row. Comments stay with the finding, and so does the list of decisions people made on it.

## Record it in the terminal

The Elise CLI cannot record decisions until you allow it. When you run `elise login`, the approval page has a **Let it record decisions** choice, which is off by default. Leave it off on a computer where a coding agent works, or the coding agent can close findings in your name.

`elise status` says whether this computer may record decisions. If it may, use the finding's ID from `elise findings`:

```bash
elise findings --repo . --open
elise triage de694876 --status fixed
```

## Fixed

Mark a finding fixed after the fix is merged. It leaves the branch's list of open problems right away. To test the fix before you merge, [run a fix check](/docs/check-a-fix).

The answer for the commit you scanned does not change. If it was Blocked, it stays Blocked, because that commit still has the bad code in it. Scan the new commit to get a new answer. If that scan finds the problem again, it counts against the new commit too, even though you marked the finding fixed.

## False positive

Use this only after you have read the code. If the finding is under **To check**, Elise asks what you checked. In the terminal, that is `--reason`:

```bash
elise triage de694876 --status false-positive \
  --reason "The gateway strips this header before the request reaches the app"
```

Write the reason for someone who will read it in six months. "Not an issue" won't help them.

## Accepted risk

Only account admins and workspace admins can accept a risk. It needs a reason and an end date, at most 90 days away.

![The Accept this risk? dialog. The reason says the server only runs on the office network until the rewrite ships in March, and the acceptance lasts 30 days.](../../assets/docs/decide-on-a-finding/accept-risk.png)

```bash
elise triage de694876 --status accepted-risk --days 30 \
  --reason "Office network only until the March rewrite"
```

When the time runs out, the finding is open again and blocks as it did before. Pick a date by which you expect to have fixed it.

If your account has [Signals](/faq#signals) turned on, Elise may warn you that the reason looks thin. You can edit it or save it as it is.

## Duplicate

Two scans sometimes describe one problem in different words, and you get two findings. Keep the clearer one and mark the other as its duplicate:

```bash
elise triage 91b0cf92 --status duplicate --of de694876
```

The finding you keep now stands for both. While it is open, the problem still counts, but only once.

## When a decision stops holding

A decision belongs to the code it was made on. If that code changes and a later scan finds the problem there again, the finding is open again. The row says **Open again: the code changed** and shows the earlier decision, so you can check whether it still applies.

If the code is the same and the next scan matches the finding, the decision holds and you don't have to make it again. When a scan can't match it, the problem shows up as a new finding. Mark that one as a duplicate.

## Change your mind

In the dashboard, set **Your decision** back to **Open**. The CLI cannot reopen a finding.

A decided finding leaves the **Needs action** list. To see it again, change the filter above the list to **Decided by a person**, or to **Duplicates**.

Elise saves every decision with the name of the person who made it. Everyone who works on the account's findings can read the reason.
