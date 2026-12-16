# Scan model ID fixtures

One rule both sides apply: a model ID reaches a command line, so it starts with a letter or digit, holds only letters, digits and `. _ - : @ / [ ]`, and is at most 100 characters. `accepted` and `refused` list IDs on each side of the rule.

The engine's test (`apps/elise-engine-api/src/modules/scans/__tests__/scan-model-id.test.ts`, against `ScanModelIdSchema`) and the Runner's test (`core/src/scan_start.rs`, against `model_of`, which also trims what a person typed) read every case.
