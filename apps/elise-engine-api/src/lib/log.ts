import { AsyncLocalStorage } from "node:async_hooks";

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

export type LogRecord = { time: Date; level: LogLevel; message: string; fields: LogFields };
export type LogSender = (records: ReadonlyArray<LogRecord>) => Promise<void>;
type WaitUntil = (promise: Promise<unknown>) => void;

const CONSOLE: Record<LogLevel, (line: string) => void> = {
  error: (line) => console.error(line),
  warn: (line) => console.warn(line),
  info: (line) => console.info(line),
};

export type LogScope = {
  readonly requestId: string;
  accountId: string | undefined;
  add: (record: LogRecord) => void;
  run: <A>(work: () => A) => A;
  close: () => Promise<void>;
};

const scopes = new AsyncLocalStorage<LogScope>();

export const currentLogScope = (): LogScope | undefined => scopes.getStore();

const write = (level: LogLevel, message: string, fields: LogFields = {}, routePattern?: string): void => {
  const scope = scopes.getStore();
  const safe = fieldsForLog(Object.entries(fields), 0, level);
  if (routePattern !== undefined) safe["route"] = routePattern;
  if (scope !== undefined) safe["requestId"] = scope.requestId;
  const redacted = redactForLog(message);
  CONSOLE[level](JSON.stringify({ ...safe, level, message: redacted }));
  scope?.add({ time: new Date(), level, message: redacted, fields: safe });
};

export const openLogScope = (
  send: LogSender | null,
  waitUntil: WaitUntil | null,
  requestId: string = crypto.randomUUID().replaceAll("-", ""),
): LogScope => {
  const pending: LogRecord[] = [];
  let closed = false;

  const ship = async (): Promise<void> => {
    if (send === null || pending.length === 0) return;
    const batch = pending.splice(0);
    await scopes.exit(async () => {
      try {
        await send(batch);
      } catch (cause) {
        write("error", "log send failed", { cause });
      }
    });
  };

  const deliver = (): Promise<void> => {
    const sending = ship();
    if (waitUntil === null) return sending;
    waitUntil(sending);
    return Promise.resolve();
  };

  const scope: LogScope = {
    requestId,
    accountId: undefined,
    add: (record) => {
      if (send === null) return;
      pending.push(record);
      if (closed) void deliver();
    },
    run: (work) => scopes.run(scope, work),
    close: () => {
      closed = true;
      return deliver();
    },
  };
  return scope;
};

export const withLogScope = <A>(
  send: LogSender | null,
  waitUntil: WaitUntil | null,
  failure: { message: string; fields?: LogFields } | null,
  work: () => Promise<A>,
): Promise<A> => {
  const scope = openLogScope(send, waitUntil);
  return scope.run(async () => {
    try {
      return await work();
    } catch (cause) {
      if (failure !== null) write("error", failure.message, { ...failure.fields, error: cause });
      throw cause;
    } finally {
      await scope.close();
    }
  });
};

export type RequestDone = {
  route: string;
  method: string;
  status: number;
  durationMs: number;
  action: string | undefined;
  accountId: string | undefined;
  scanId: string | undefined;
};

export const log = {
  error: (message: string, fields?: LogFields) => write("error", message, fields),
  warn: (message: string, fields?: LogFields) => write("warn", message, fields),
  info: (message: string, fields?: LogFields) => write("info", message, fields),
  requestDone: ({ route, scanId, ...fields }: RequestDone) => {
    const known = scanId !== undefined && KEPT_ID_FORMATS.get("scanId")?.test(scanId) === true;
    write("info", "request done", { ...fields, scanId: known ? scanId : undefined }, route);
  },
};
