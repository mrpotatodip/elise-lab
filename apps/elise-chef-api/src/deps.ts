import type { createDb } from "@repo/db-elise/client";
import type { HelperRequest } from "#/modules/helper/helper-messages";

export type ChefDb = ReturnType<typeof createDb>;

export type SessionLines = {
  next: (sessionId: string, timeoutMs: number) => Promise<void>;
  changed: (sessionId: string) => Promise<void>;
};

export type HelperLine = { helperId: string; ownerPartyId: string };

export type HelperLines = {
  accept: (request: Request, line: HelperLine) => Promise<Response>;
  connected: (helperId: string) => Promise<boolean>;
  protocol: (helperId: string) => Promise<number>;
  send: (helperId: string, request: HelperRequest) => Promise<boolean>;
  drop: (helperId: string) => Promise<void>;
};

export type ChefDeps = {
  db: ChefDb;
  ownerPartyId: string;
  webUrl: string;
  lines: SessionLines;
  helpers: HelperLines;
  waitMs: number;
  pickupMs: number;
};
