# Usage line fixtures

The Runner ends `agent.log` with one summed line (`type` plus the cost, turns, duration and four token counts). The engine reads it as the Scan's usage. Each case holds `usage` (what the Runner has summed), `line` (the exact line it must write) and `scanUsage` (what the engine must read from that line). A case with no `usage` is read by the engine only: the Runner never writes such a line.

The Runner's test (`core/src/scan/claude_code/stream.rs`, against `usage_line`) and the engine's test (`apps/elise-engine-api/src/modules/scan-phases/__tests__/parse-agent-usage.test.ts`, against `parseAgentUsage`) read every case. Change a field on one side only and one of them fails.
