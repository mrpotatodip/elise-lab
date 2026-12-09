import type { createDb } from "@repo/db-elise/client";
import type { HelperJob } from "#/modules/helper/helper-messages";

export type ChefDb = ReturnType<typeof createDb>;

export type SessionLines = {
  next: (sessionId: string, timeoutMs: number) => Promise<void>;
  changed: (sessionId: string) => Promise<void>;
};

export type HelperLine = { helperId: string; ownerPartyId: string };

// One line per helper. A Session reaches a Mac only through these.
export type HelperLines = {
  accept: (request: Request, line: HelperLine) => Promise<Response>;
  connected: (helperId: string) => Promise<boolean>;
  send: (helperId: string, job: HelperJob) => Promise<boolean>;
  drop: (helperId: string) => Promise<void>;
};

export type ChefDeps = {
  db: ChefDb;
  ownerPartyId: string;
  webUrl: string;
  lines: SessionLines;
  helpers: HelperLines;
  waitMs: number;
  // How long an Action waits for a waiting agent to take it before it is refused.
  pickupMs: number;
};
