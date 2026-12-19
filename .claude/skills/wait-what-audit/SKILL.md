---
name: wait-what-audit
description: "Re-pitch an explanation as short, simple bullets (ADHD-friendly): goal, idea, one tiny worked example, one-line summary. Use when the user is lost (\"wait what\", \"I don't follow\", \"explain simply\"), asks how something works for a beginner, or your last message leaned on terms they have not seen."
---

# Wait what (audit)

The last explanation did not land. Re-pitch it as short bullets for a reader who knows how to code, does not know this codebase or this conversation, and has ADHD: the page must be easy to scan and easy to hold in mind.

## Rules

- Output is bullets only. No paragraphs.
- One fact per bullet. Max 12 words per bullet.
- Max 5 bullets per section. Max 4 sections.
- Plain words. Active voice. No filler, no hedging, no backstory.
- Define each glossary term (`GLOSSARY.md`, via `GLOSSARY-MAP.md`) in a few words the first time it appears.
- Bold the one key word in a bullet only if it helps the eye land. Do not bold more.
- Name real things (file, function, route, table). Link the file.
- No nested bullets deeper than one level.

## Steps

1. **Goal.** 1-2 bullets: what we are working on, and why this idea matters to it.
2. **Idea.** 3-5 bullets: what the idea is, in plain words. Order: what it is, what it does, why.
3. **Example.** The smallest real example, as bullets:
   - First bullet: the file or function, linked.
   - Then one bullet per step: `input → what happens → output`.
   - Max 5 steps. Code max 5 lines, only if bullets cannot say it.
4. **So.** One bullet that starts with "So:" and states the idea in one sentence.

Done when the reader could say the idea back in one breath and point to where it lives in the code.

## Shape

```markdown
**Goal**
- We are adding X.
- It helps because Y.

**Idea**
- A Scan is one run of the audit on one Branch.
- ...

**Example** — [file.ts](path/file.ts) `fn()`
- Input: `{ ... }`
- Step 1: ...
- Step 2: ...
- Output: `{ ... }`

**So:** <one sentence>
```
