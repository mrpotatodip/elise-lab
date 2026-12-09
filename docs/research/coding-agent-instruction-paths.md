# Where coding agents read installed instructions and skills

Research for #827, checked 2026-12-09. Every row comes from the vendor's own documentation (links below). "Linked file" means the agent can read a file such as `commands.md` that sits beside `SKILL.md` and is named in its body.

## Summary

- The Agent Skills format (a folder with `SKILL.md`, YAML front matter with `name` and `description`) is read natively by every agent below that has a skills feature.
- `.agents/skills/` (project) and `~/.agents/skills/` (global) is the one path read by Codex CLI, opencode, Gemini CLI, GitHub Copilot, Windsurf, Amp, and Cursor/Grok Build. Cline is the exception (see the table).
- Claude Code's `.claude/skills/` is also read by opencode, Copilot, Amp, Cline and Grok Build, but not documented for Codex, Gemini CLI or Windsurf.
- Every agent documents supporting files in the skill folder, read when `SKILL.md` points to them. None needs special syntax; a relative path in the body is enough.
- `AGENTS.md` is the shared fallback for project rules (agents.md lists Codex, Gemini CLI, opencode, Amp, Cursor, Copilot, Windsurf and others). Gemini CLI needs a setting to read it.

## Skills (SKILL.md folders)

| Agent | Project path | Global path | Linked files beside SKILL.md | Source |
| --- | --- | --- | --- | --- |
| Claude Code (reference) | `.claude/skills/<name>/` | `~/.claude/skills/<name>/` | yes | Claude Code docs |
| Codex CLI | `.agents/skills/` in the cwd and each parent up to the repo root | `~/.agents/skills/`; admin `/etc/codex/skills` | Folder may hold `scripts/`, `references/`, `assets/`, `agents/openai.yaml`. The page does not say whether links are followed. | [Codex skills](https://learn.chatgpt.com/docs/build-skills) (redirect from developers.openai.com/codex/skills) |
| Cursor | `.agents/skills/`, `.cursor/skills/` | `~/.agents/skills/`, `~/.cursor/skills/` | yes, relative path from the skill root; `scripts/`, `references/`, `assets/` | See the Cursor note below |
| opencode | `.opencode/skills/`, `.claude/skills/`, `.agents/skills/` (walks up to the filesystem root) | `~/.config/opencode/skills`, `~/.claude/skills`, `~/.agents/skills` | yes; relative paths resolve from the `SKILL.md` folder; files are not preloaded, the agent reads them when told to (it is shown the base directory and up to 10 file paths) | [opencode skills](https://opencode.ai/docs/skills/) |
| Gemini CLI | `.gemini/skills/` or alias `.agents/skills/` (alias wins) | `~/.gemini/skills/` or alias `~/.agents/skills/` | yes; on activation the skill folder is added to the allowed paths, and the body can point at `scripts/`, `references/`, `assets/` | [Gemini skills](https://geminicli.com/docs/cli/skills/), [creating skills](https://geminicli.com/docs/cli/creating-skills/) |
| GitHub Copilot (VS Code, Copilot CLI, coding agent) | `.github/skills/`, `.claude/skills/`, `.agents/skills/` | `~/.copilot/skills/`, `~/.agents/skills/` (VS Code harness table also lists `~/.claude/skills/`) | yes; other files in the folder load when the skill is invoked; link by Markdown link, `#file:` reference or script name | [About agent skills](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills), [Copilot CLI skills](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills), [VS Code skills](https://code.visualstudio.com/docs/copilot/customization/agent-skills), [VS Code reference](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference) |
| Windsurf (docs now on docs.devin.ai) | `.devin/skills/<name>/`, also `.agents/skills/`, legacy `.windsurf/skills/` | `~/.config/devin/skills/<name>/`, also `~/.agents/skills/` | yes; files in the skill folder become available on invocation; no link syntax documented | [Windsurf skills](https://docs.devin.ai/desktop/cascade/skills) (redirect from docs.windsurf.com) |
| Amp | `.agents/skills/` (parents searched), `.claude/skills/` | `~/.config/agents/skills/`, `~/.agents/skills/`, `~/.config/amp/skills/`, `~/.claude/skills/` | yes; relative to the skill folder; `AMP_SKILL_DIR` for bundled MCP scripts | [Amp skills](https://ampcode.com/docs/customize/skills) |
| Cline | `.cline/skills/` (recommended), `.clinerules/skills/`, `.claude/skills/` | `~/.cline/skills/` | yes; `docs/`, `templates/`, `scripts/` read when referenced | [Cline skills](https://docs.cline.bot/customization/skills) |

Front matter: `name` (must match the folder name) and `description` are required everywhere. The open spec adds optional `license`, `compatibility`, `metadata`, `allowed-tools` ([agentskills.io specification](https://agentskills.io/specification)). It says to reference files with relative paths from the skill root, one level deep. Copilot, opencode and Cursor also accept `disable-model-invocation`.

## Rules and AGENTS.md

| Agent | Project | Global | Source |
| --- | --- | --- | --- |
| Codex CLI | `AGENTS.override.md`, then `AGENTS.md`, then configured fallback names, one file per directory from the repo root down | `~/.codex/AGENTS.md` (or `AGENTS.override.md`; `CODEX_HOME` moves it) | [Codex AGENTS.md guide](https://developers.openai.com/codex/guides/agents-md) (found by search; the page itself was not fetched) |
| Cursor | `.cursor/rules/*.mdc` (front matter `description`, `globs`, `alwaysApply`; plain `.md` ignored), `AGENTS.md` at root or in subfolders | user rules are set in the app, no file path documented | See the Cursor note below |
| opencode | `AGENTS.md` from the workspace up to the project root, nested ones load on read; `CLAUDE.md` if no `AGENTS.md` | `~/.config/opencode/AGENTS.md`, else `~/.claude/CLAUDE.md`; extra files via `instructions` in `opencode.jsonc` | [opencode rules](https://opencode.ai/docs/rules/) |
| Gemini CLI | `GEMINI.md` in the workspace and its parents, and on demand in subdirectories; `AGENTS.md` only if added with `context.fileName` in `settings.json` | `~/.gemini/GEMINI.md` | [GEMINI.md](https://geminicli.com/docs/cli/gemini-md/) |
| GitHub Copilot in VS Code | `.github/copilot-instructions.md` or `AGENTS.md`; `.github/instructions/*.instructions.md` with `applyTo` globs; no `CLAUDE.md` in the Copilot harness | not covered in the page read | [VS Code custom instructions](https://code.visualstudio.com/docs/copilot/customization/custom-instructions) |
| Windsurf | `AGENTS.md` at the root and each directory down to the working directory; `.devin/rules/*.md`, legacy `.windsurf/rules/*.md` and `.windsurfrules` | `~/.devin/rules/*.md`, `~/.devin/global_rules.md`; no global `AGENTS.md` | [Windsurf AGENTS.md](https://docs.devin.ai/desktop/cascade/agents-md) |
| Amp | `AGENTS.md` in the cwd and parents up to `$HOME`, subtree files on demand; falls back to `AGENT.md` or `CLAUDE.md`; reads `.claude/rules/` | `~/.config/amp/AGENTS.md`, `~/.config/AGENTS.md`, system paths such as `/Library/Application Support/ampcode/AGENTS.md` | [Amp AGENTS.md](https://ampcode.com/docs/customize/agents-md) |
| Cline | `.clinerules/` (format page not read) | not read | [Cline skills page](https://docs.cline.bot/customization/skills) mentions rules only to contrast them |

AGENTS.md itself: plain Markdown, no required fields, at the repo root and optionally in subprojects; the closest file wins ([agents.md](https://agents.md)).

## Cursor note

cursor.com/docs (all paths tried: `/docs`, `/docs/skills`, `/docs/rules`, `/docs/context/skills`) answers with a 308 redirect to docs.grok.com/build/agents-window/..., the Grok Build "Agents Window" pages. Those pages list `.cursor/skills/`, `~/.cursor/skills/` and `.cursor/rules/` as locations and name no separate Cursor-only page. The Cursor rows therefore come from [Grok Build skills](https://docs.grok.com/build/agents-window/skills) and [Grok Build rules](https://docs.grok.com/build/agents-window/rules), reached from cursor.com. I could not confirm from a page on cursor.com itself that these are the same product. Treat the Cursor rows as likely, not verified. The same Grok page says its Terminal UI reads `./.grok/skills/` and `~/.grok/skills/`, and loads `.claude/skills/` and `.codex/skills/` too.

## Gaps

- Codex: whether it follows a link from `SKILL.md` to a sibling file is not stated. `references/` is a named folder, so a `commands.md` inside it is the safe layout.
- Copilot global `AGENTS.md`, Cline rules format and Cursor global rule files were not found in the pages read.
- Third-party claims (a Codex bug about `~/.codex/AGENTS.md`, a 32 KiB size cap) were not verified against official docs and are left out of the table.

## What this means for `elise skill`

`.agents/skills/elise/` and `~/.agents/skills/elise/` reach Codex, opencode, Gemini CLI, Copilot, Windsurf, Amp and Cursor in one install. Claude Code and Cline need their own folder (`.claude/skills/`, `.cline/skills/`), although opencode, Copilot and Amp also read `.claude/skills/`.
