---
layout: ../../layouts/Docs.astro
title: Check a fix
description: How to run a fix check on your branch before you merge, and what Fix seen, Still there and Can't tell mean.
intro: A fix check reads your fix and tells you whether each open problem is still there. Run it before you merge. It is a smaller job than a full scan because it looks for nothing new.
order: 3
---

## Push the fix

A fix check reads the code on your git host, not the files on your computer. Commit the fix on its own branch and push it first.

## Find the first scan

You need the ID of the scan that found the problems. It is in the list of scans for the repository:

```bash
elise scans --repo acme/notes
```

Use a full scan that succeeded. An earlier fix check won't work, and neither will a row marked `diff Scan`. If the first try at a fix fails and you check again, name the same scan again.

## Start the check

You start a fix check from the terminal. The dashboard shows the results but has no button to start one. Go to your checkout, switch to the branch with the fix and run:

```bash
elise scan . --fix-check SCAN_ID --run --require-pushed
```

`--run` does the work on this computer, with your own AI login. `--require-pushed` stops the command if you have commits you did not push or changes you did not commit. Without it, Elise warns you and then checks the older code.

Elise checks the open problems on the branch that the first scan read. To check only the ones you worked on, name each with its ID from `elise findings`:

```bash
elise scan . --fix-check SCAN_ID --finding de694876 --run --require-pushed
```

On the Free plan, a fix check counts toward your daily scans.

## Read the answers

Open the fix check in the dashboard. Each problem is in one of three groups, and you can open a group to see the problems in it.

![The results of a fix check in three groups. Still there has 5 problems, Can't tell has 4 and Fix seen has 24. Each group has a short note that says what the answer means.](../../assets/docs/check-a-fix/answers.png)

`elise diff` prints the same answers. It takes the ID of the fix check, not of the first scan:

```bash
elise diff FIX_CHECK_ID
```

This example shows one problem from each group, with long titles cut:

```text
Fix seen (24):
  high  JavaScript injection via new Function in GET /search  server/src/index.js:37
      stopped by server/src/index.js:33
Still there (5):
  medium  User and admin credentials are fixed, ...  server/src/data.js:3
Can't tell (4):
  -  Static bearer tokens are accepted on a plain-HTTP ...  server/src/index.js:45
```

| Answer | What it means | What to do |
| --- | --- | --- |
| Fix seen | Elise found the code that stops the problem, and names the file and line. | Read that line. If you agree, go on to the merge. |
| Still there | The problem is still in the code. | Change the fix, push and check again. |
| Can't tell | Elise could not settle it, or did not get to it. | Treat it as open and look at it yourself. |

Moving the bad code to another file does not count as a fix. Can't tell can mean that the answer depends on something outside the repository, such as a server setting.

## After the check

Fix seen does not close a finding. Elise lists it as open until a person decides, so [mark it fixed](/docs/decide-on-a-finding#fixed) once the fix is merged.

A fix check does not say whether a commit can ship, and it won't notice a new problem that your fix caused. Run an ordinary scan of the commit before you ship it:

```bash
elise scan . --run --require-pushed
```

## Check a zip upload

If you upload zips instead of connecting a repository, give the new zip and the same app name as the first scan:

```bash
elise scan --zip ./billing.zip --app billing --fix-check SCAN_ID --run
```

## Use it in a script

Add `--yes`, because a script can't answer the question Elise asks before it starts. Add `--fail-on` to get a failing exit code:

```bash
elise scan . --fix-check SCAN_ID --run --require-pushed --yes --fail-on high
```

This exits with 10 if any High or Critical problem it checked has an answer other than Fix seen. It exits with 9 if the check ran out of time or budget before it finished.
