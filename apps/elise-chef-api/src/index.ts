import { createDb } from "@repo/db-elise/client";
import { WorkerEntrypoint } from "cloudflare:workers";
import { createChefApp } from "#/app";
import type { SessionLines } from "#/deps";
import type { ChefSessionObject } from "#/line/chef-session-object";

export { ChefSessionObject } from "#/line/chef-session-object";

type ChefEnv = {
  DATABASE_URL: string;
  CHEF_OWNER_PARTY_ID: string;
  CHEF_WEB_URL: string;
  CHEF_SESSION: DurableObjectNamespace<ChefSessionObject>;
};

const ASK_ROUND_WAIT_MS = 45_000;
const LINE_PATH = /^\/sessions\/([0-9a-f-]{36})\/line$/;

const lineOf = (env: ChefEnv, sessionId: string) => env.CHEF_SESSION.get(env.CHEF_SESSION.idFromName(sessionId));

const chefApp = (env: ChefEnv) => {
  const lines: SessionLines = {
    next: async (sessionId, timeoutMs) => {
      await lineOf(env, sessionId).next(timeoutMs);
    },
    changed: async (sessionId) => {
      await lineOf(env, sessionId).changed();
    },
  };
  return createChefApp({
    db: createDb(env.DATABASE_URL),
    ownerPartyId: env.CHEF_OWNER_PARTY_ID,
    webUrl: env.CHEF_WEB_URL,
    lines,
    waitMs: ASK_ROUND_WAIT_MS,
  });
};

// -----
// What only the Chef page may reach: it has no public
// address, only elise-chef-web's service binding.
// -----
export class ChefPageEntrypoint extends WorkerEntrypoint<ChefEnv> {
  override async fetch(request: Request) {
    const line = LINE_PATH.exec(new URL(request.url).pathname);
    if (line) return lineOf(this.env, line[1]).fetch(request);
    return chefApp(this.env).page(request);
  }
}

export default {
  fetch(request: Request, env: ChefEnv) {
    if (new URL(request.url).pathname !== "/mcp") return new Response("Not found", { status: 404 });
    return chefApp(env).mcp(request);
  },
} satisfies ExportedHandler<ChefEnv>;
