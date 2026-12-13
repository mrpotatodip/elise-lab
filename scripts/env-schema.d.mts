export function schemaItems(projectDir: string): Array<{ key: string; optional: boolean; sensitive: boolean }>;
export function localValues(projectDir: string): Record<string, string>;
export function checkValues(projectDir: string, values: Record<string, string>): { ok: boolean; output: string };
