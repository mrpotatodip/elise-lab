const UUID_SOURCE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(UUID_SOURCE, "gi");

const QUERY_PARAMS = /\bparams:[\s\S]*?(?=\n\s+at |(?![\s\S]))/g;
const HIDDEN_PARAMS = "params <redacted>";

const TEXT_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [QUERY_PARAMS, HIDDEN_PARAMS],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, "<url>"],
  [/\bgithub\.com[/:][^\s"'<>)]+/gi, "<url>"],
  [/\bBearer\s+[^\s"']+/gi, "Bearer <token>"],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<token>"],
  [/\b(?:sk|elc|ghp|gho|ghs|github_pat|whsec|rk|pk|xox[a-z])[_-][\w-]{6,}/g, "<token>"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>"],
  [UUID, "<id>"],
  [/[A-Za-z]:\\[^\s"'<>]+/g, "<path>"],
  [/(?<![\w.)>-])(?:\/[\w.@+~-]+){2,}\/?/g, "<path>"],
  [/\b[\w.-]+(?:\/[\w.-]+)+\.\w{1,6}\b/g, "<path>"],
];

const MAX_TEXT = 500;
const MAX_CAUSE = 8000;
const MAX_DEPTH = 3;
const MAX_CHAIN = 8;
const REDACTED = "<redacted>";

const KEPT_ID_FORMATS: ReadonlyMap<string, RegExp> = new Map([
  ["scanId", new RegExp(`^(?:[0-9a-z]{9}-)?${UUID_SOURCE}$`, "i")],
  ["accountId", new RegExp(`^${UUID_SOURCE}$`, "i")],
]);

const SECRET_WORDS: ReadonlySet<string> = new Set([
  "url",
  "uri",
  "email",
  "token",
  "secret",
  "secrets",
  "password",
  "path",
  "file",
  "files",
  "prompt",
  "prompts",
  "finding",
  "findings",
  "authorization",
  "cookie",
  "key",
  "keys",
  "content",
  "body",
  "branch",
]);
const SECRET_NAMES: ReadonlySet<string> = new Set(["ref", "repo", "repoName"]);

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());

const HARMLESS_NAMES: ReadonlySet<string> = new Set(["contentType", "contentLength"]);

const isSecretFieldName = (name: string): boolean =>
  !HARMLESS_NAMES.has(name) && (SECRET_NAMES.has(name) || wordsOf(name).some((word) => SECRET_WORDS.has(word)));

const redactForLog = (text: string, max: number = MAX_TEXT): string => {
  const redacted = TEXT_RULES.reduce((acc, [pattern, to]) => acc.replace(pattern, to), text);
  return redacted.length > max ? `${redacted.slice(0, max)}...` : redacted;
};

function errorChainForLog(error: Error): string {
  const lines: string[] = [];
  let current: Error | undefined = error;
  while (current && lines.length < MAX_CHAIN) {
    lines.push(`${current.name}: ${current.message}`.replace(QUERY_PARAMS, HIDDEN_PARAMS));
    current = current.cause instanceof Error ? current.cause : undefined;
  }
  return redactForLog(lines.join("\n"));
}

const valueForLog = (value: unknown, depth: number): unknown => {
  if (value === undefined) return undefined;
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return redactForLog(value);
  if (value instanceof Error) return errorChainForLog(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? REDACTED : value.toISOString();
  if (value instanceof Map || value instanceof Set) return REDACTED;
  if (depth >= MAX_DEPTH) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => valueForLog(item, depth + 1));
  if (typeof value === "object") return fieldsForLog(Object.entries(value), depth + 1, "info");
  return REDACTED;
};

const topLevelValueForLog = (name: string, value: unknown, level: LogLevel): unknown => {
  const idFormat = KEPT_ID_FORMATS.get(name);
  if (idFormat !== undefined && typeof value === "string" && idFormat.test(value)) return value;
  if (level === "error" && name === "cause" && typeof value === "string") return redactForLog(value, MAX_CAUSE);
  return valueForLog(value, 0);
};

const fieldsForLog = (entries: ReadonlyArray<readonly [string, unknown]>, depth: number, level: LogLevel) =>
  Object.fromEntries(
    entries
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => {
        if (isSecretFieldName(name)) return [name, REDACTED];
        return [name, depth === 0 ? topLevelValueForLog(name, value, level) : valueForLog(value, depth)];
      }),
  );

export type LogFields = { readonly [name: string]: unknown };
type LogLevel = "error" | "warn" | "info";

const logLine = (level: LogLevel, message: string, fields: LogFields = {}): string =>
  JSON.stringify({ ...fieldsForLog(Object.entries(fields), 0, level), level, message: redactForLog(message) });

export const log = {
  error: (message: string, fields?: LogFields) => console.error(logLine("error", message, fields)),
  warn: (message: string, fields?: LogFields) => console.warn(logLine("warn", message, fields)),
  info: (message: string, fields?: LogFields) => console.info(logLine("info", message, fields)),
};
