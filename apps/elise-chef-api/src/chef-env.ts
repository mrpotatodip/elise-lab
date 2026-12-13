import { createDb } from "@repo/db-elise/client";
import { createChefApp } from "#/app";
import type { HelperLines, SessionLines } from "#/deps";
import type { ChefHelperObject } from "#/line/chef-helper-object";
import type { ChefSessionObject } from "#/line/chef-session-object";

export type ChefEnv = {
  DATABASE_URL: string;
  CHEF_OWNER_PARTY_ID: string;
  CHEF_WEB_URL: string;
  CHEF_SESSION: DurableObjectNamespace<ChefSessionObject>;
  CHEF_HELPER: DurableObjectNamespace<ChefHelperObject>;
};

const ASK_ROUND_WAIT_MS = 45_000;
const ACTION_PICKUP_MS = 10_000;

export const lineOf = (env: ChefEnv, sessionId: string) => env.CHEF_SESSION.get(env.CHEF_SESSION.idFromName(sessionId));

const helperOf = (env: ChefEnv, helperId: string) => env.CHEF_HELPER.get(env.CHEF_HELPER.idFromName(helperId));

export const chefApp = (env: ChefEnv) => {
  const lines: SessionLines = {
    next: async (sessionId, timeoutMs) => {
      await lineOf(env, sessionId).next(timeoutMs);
    },
    changed: async (sessionId) => {
      await lineOf(env, sessionId).changed();
    },
  };
  const helpers: HelperLines = {
    accept: (request, { helperId, ownerPartyId }) => {
      const headers = new Headers({ upgrade: request.headers.get("upgrade") ?? "" });
      headers.set("x-chef-helper", helperId);
      headers.set("x-chef-owner", ownerPartyId);
      return helperOf(env, helperId).fetch(new Request(request, { headers }));
    },
    connected: async (helperId) => await helperOf(env, helperId).connected(),
    protocol: async (helperId) => await helperOf(env, helperId).protocol(),
    send: async (helperId, job) => await helperOf(env, helperId).send(job),
    drop: async (helperId) => {
      await helperOf(env, helperId).drop();
    },
  };
  return createChefApp({
    db: createDb(env.DATABASE_URL),
    ownerPartyId: env.CHEF_OWNER_PARTY_ID,
    webUrl: env.CHEF_WEB_URL,
    lines,
    helpers,
    waitMs: ASK_ROUND_WAIT_MS,
    pickupMs: ACTION_PICKUP_MS,
  });
};
