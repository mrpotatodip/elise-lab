---
status: accepted
---

# An agent may set the filters on Files

Agreed 2026-12-08, to try agents on the live Files page. The filters on Files run on UI SDK (`@ui-sdk/react`, a beta pinned to one version), and its agent bridge is on `window.agent` in development and production. The allow list in `apps/elise-frontend-web/src/modules/file/utils/file-agent-allow.ts` is the limit on what the bridge does: set the file type, repository, branch, dates and search text, and clear the filters. It refuses everything else. A new action needs a new line there and a look at what it lets a script do.

## Considered options

- Keep the bridge in development only, as spec #786 first said: rejected, because the owner wants to test on the live page with real data.
- Stop the trial: recommended by the trial result on #786 (12 of 15 agent runs passed, against 15 of 15 with ordinary browser tools) and not taken.
- Move the shared components to UI SDK: not decided. Every other screen stays on Base UI.

## Consequences

- Any script on the Files page can call the bridge. It can only change what the filters show, which the signed-in person can already do.
- Downloads and "Load more files" are not UI SDK controls, so the bridge never lists them.
- The bridge cannot apply the repository search: it sets the text and cannot send Enter.
- A step the bridge cannot find or refuses can leave another file type selected.
- Files loads about 79 KB (gzip) more JavaScript.
