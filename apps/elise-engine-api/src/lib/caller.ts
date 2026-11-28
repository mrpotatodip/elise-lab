import type { CliAccessScope } from "@repo/contracts/elise";
import type { Context } from "hono";
import { ForbiddenError } from "#/lib/errors";
import {
  CLI_ACCESS_OTHER_ACCOUNT,
  CLI_ACCESS_REFUSED,
  CLI_ACCESS_ROUTE_REFUSED,
  CLI_ACCESS_TOKEN_PREFIX,
} from "#/modules/cli-access/constants";
import { scopeCovers } from "#/modules/cli-access/utils";
import { bearerTokenOf } from "#/modules/runners/utils";
import type { AppEnv } from "#/types/variables";

type CliRoute = { method: string; path: RegExp; scope: CliAccessScope };

const CLI_ROUTES: readonly CliRoute[] = [
  { method: "GET", path: /^\/me\/?$/, scope: "read" },
  { method: "GET", path: /^\/repos\/?$/, scope: "read" },
  { method: "GET", path: /^\/repos\/[^/]+\/?$/, scope: "read" },
  { method: "GET", path: /^\/repos\/[^/]+\/(findings|verdict|archives)\/?$/, scope: "read" },
  { method: "GET", path: /^\/projects\/?$/, scope: "read" },
  { method: "GET", path: /^\/runners\/?$/, scope: "read" },
  { method: "GET", path: /^\/scans\/?$/, scope: "read" },
  { method: "GET", path: /^\/scans\/[^/]+\/?$/, scope: "read" },
  { method: "GET", path: /^\/scans\/[^/]+\/(files\/[^/]+|diff|trace)\/?$/, scope: "read" },
  { method: "GET", path: /^\/findings\/?$/, scope: "read" },
  { method: "GET", path: /^\/files\/?$/, scope: "read" },
  { method: "GET", path: /^\/usage\/?$/, scope: "read" },
  { method: "POST", path: /^\/scans\/?$/, scope: "start" },
  { method: "POST", path: /^\/scans\/[^/]+\/(stop|resume)\/?$/, scope: "start" },
  { method: "POST", path: /^\/repos\/?$/, scope: "start" },
  { method: "POST", path: /^\/repos\/[^/]+\/(branches|archives)\/?$/, scope: "start" },
  { method: "DELETE", path: /^\/repos\/[^/]+\/archives\/[^/]+\/?$/, scope: "start" },
  { method: "PUT", path: /^\/findings\/triage\/?$/, scope: "start" },
  { method: "POST", path: /^\/findings\/signals\/weak-reason\/?$/, scope: "start" },
  { method: "GET", path: /^\/findings\/(comments|signals)\/?$/, scope: "start" },
  { method: "POST", path: /^\/findings\/comments\/?$/, scope: "start" },
  { method: "PATCH", path: /^\/findings\/comments\/[^/]+\/?$/, scope: "start" },
  { method: "DELETE", path: /^\/findings\/comments\/[^/]+\/?$/, scope: "start" },
  { method: "POST", path: /^\/findings\/signals\/[^/]+\/dismiss\/?$/, scope: "start" },
  { method: "DELETE", path: /^\/repos\/[^/]+\/?$/, scope: "admin" },
  { method: "POST", path: /^\/repos\/[^/]+\/restore\/?$/, scope: "admin" },
  { method: "PUT", path: /^\/repos\/[^/]+\/project\/?$/, scope: "admin" },
  { method: "POST", path: /^\/projects\/?$/, scope: "admin" },
  { method: "PATCH", path: /^\/projects\/[^/]+\/?$/, scope: "admin" },
  { method: "DELETE", path: /^\/projects\/[^/]+\/?$/, scope: "admin" },
  { method: "PATCH", path: /^\/usage\/budget\/?$/, scope: "admin" },
  { method: "GET", path: /^\/usage\/(anthropic-key|signals)\/?$/, scope: "admin" },
  { method: "PUT", path: /^\/usage\/(anthropic-key|signals)\/?$/, scope: "admin" },
  { method: "DELETE", path: /^\/usage\/anthropic-key\/?$/, scope: "admin" },
];

export const cliRouteScopeOf = (method: string, path: string, removedOnly = false): CliRoute["scope"] | null => {
  if (method === "GET" && removedOnly && /^\/repos\/?$/.test(path)) return "admin";
  return CLI_ROUTES.find((route) => route.method === method && route.path.test(path))?.scope ?? null;
};

const cliAccessUserId = async (c: Context<AppEnv>): Promise<string | undefined> => {
  const token = bearerTokenOf(c.req.header("authorization"));
  if (!token?.startsWith(CLI_ACCESS_TOKEN_PREFIX)) return undefined;
  const needed = cliRouteScopeOf(c.req.method, c.req.path, new URL(c.req.url).searchParams.get("removed") === "true");
  const access = await c.get("deps").cliAccess(c, token, needed);
  if (!access) return undefined;
  if (!needed) throw new ForbiddenError(CLI_ACCESS_ROUTE_REFUSED);
  if (!scopeCovers(access.scope, needed)) throw new ForbiddenError(CLI_ACCESS_REFUSED);
  const accountId = c.req.header("x-account-id");
  if (accountId !== undefined && accountId !== access.accountId) throw new ForbiddenError(CLI_ACCESS_OTHER_ACCOUNT);
  c.set("cliAccountId", access.accountId);
  return access.userId;
};

export const callerUserId = async (c: Context<AppEnv>): Promise<string | undefined> =>
  (await c.get("deps").sessionUserId(c)) ?? (await cliAccessUserId(c));
