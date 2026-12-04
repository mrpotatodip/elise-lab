import { env } from "cloudflare:workers";
import { z } from "zod";
import { EngineFailure, isFreeLimitCode } from "#/lib/engine-failure";
import { READ_TIMEOUT_MESSAGE, WRITE_TIMEOUT_MESSAGE } from "#/lib/engine-timeout";
import { tryCatch } from "#/lib/try-catch";

// -----
// Server-only. The engine has no CORS, so the browser never calls it:
// server functions do, with the session token kept in an httpOnly cookie.
// -----

export class EngineError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

// -----
// The engine's own routes answer { data, error: { code, message } };
// Better Auth answers { code, message }.
// -----
const ErrorBodySchema = z.union([
  z.object({ error: z.object({ code: z.string(), message: z.string() }) }).transform((b) => b.error),
  z.object({ code: z.string().optional(), message: z.string() }),
]);

// -----
// What a failed schema parse carries, whichever zod copy threw it.
// -----
const ParseFailureSchema = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })),
});

const EXTERNAL_SERVICE_CODE = "EXTERNAL_SERVICE_ERROR";
const EXTERNAL_SERVICE_MESSAGE =
  "An outside service did not answer. Try again, and contact support if it keeps failing.";

const ENGINE_TIMEOUT_MS = 45_000;
export const ENGINE_UPLOAD_TIMEOUT_MS = 120_000;

export type EngineAuth = { token?: string; accountId?: string };
export type EngineInit = RequestInit & { timeoutMs?: number; changesState?: boolean };

async function fetchBuffered(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  return res.body ? new Response(await res.arrayBuffer(), res) : res;
}

export async function engineFetch(path: string, init: EngineInit = {}, auth: EngineAuth = {}) {
  const { timeoutMs = ENGINE_TIMEOUT_MS, changesState, ...request } = init;
  const method = request.method ?? "GET";
  const headers = new Headers(request.headers);
  if (auth.token) headers.set("Authorization", `Bearer ${auth.token}`);
  if (auth.accountId) headers.set("x-account-id", auth.accountId);

  const limit = AbortSignal.timeout(timeoutMs);
  const signal = request.signal ? AbortSignal.any([request.signal, limit]) : limit;
  const { data: res, error } = await tryCatch(
    fetchBuffered(`${env.ELISE_ENGINE_URL}${path}`, { ...request, headers, signal }),
  );
  if (error) {
    if (!limit.aborted || signal.reason !== limit.reason) throw error;
    console.error(`engine: ${method} ${path.split("?")[0]} did not answer within ${timeoutMs / 1000} s`);
    const write = changesState ?? method !== "GET";
    throw new EngineError(write ? WRITE_TIMEOUT_MESSAGE : READ_TIMEOUT_MESSAGE, 504);
  }
  if (!res.ok) {
    console.error(`engine: ${method} ${path} answered ${res.status}`);
    const body = ErrorBodySchema.safeParse(await res.json().catch(() => null));
    const code = body.success ? body.data.code : undefined;
    const message =
      code === EXTERNAL_SERVICE_CODE
        ? EXTERNAL_SERVICE_MESSAGE
        : body.success
          ? body.data.message
          : `Engine error ${res.status}`;
    if (isFreeLimitCode(code)) throw new EngineFailure("EngineRefused", message, { status: res.status, code });
    throw new EngineError(message, res.status, code);
  }
  return res;
}

// -----
// Structural, not z.ZodType: @repo/contracts may resolve a different zod
// copy than this app, and their types do not mix.
// -----
type Parser<T> = Pick<z.ZodType<T>, "parse">;

export async function engineJson<T>(
  schema: Parser<T>,
  path: string,
  init: EngineInit = {},
  auth: EngineAuth = {},
): Promise<T> {
  const res = await engineFetch(path, init, auth);
  const body = z.object({ data: z.unknown() }).parse(await res.json());
  try {
    return schema.parse(body.data);
  } catch (error) {
    const broken = ParseFailureSchema.safeParse(error);
    if (!broken.success || broken.data.issues.length === 0) throw error;
    const [first] = broken.data.issues;
    const more = broken.data.issues.length > 1 ? ` (and ${broken.data.issues.length - 1} more)` : "";
    console.error(`engine: ${path} broke the contract`, JSON.stringify(broken.data.issues));
    throw new EngineError(
      `The engine sent an unexpected response for ${path}: ${first?.path.join(".") || "body"} ${first?.message}${more}. The engine may be older than this dashboard.`,
      502,
    );
  }
}

export const jsonPost = (body: string): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body,
});
