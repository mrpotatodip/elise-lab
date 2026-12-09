import type { createDb } from "@repo/db-elise/client";

export type ChefDb = ReturnType<typeof createDb>;

export type SessionLines = {
  next: (sessionId: string, timeoutMs: number) => Promise<void>;
  changed: (sessionId: string) => Promise<void>;
};

export type ChefDeps = {
  db: ChefDb;
  ownerPartyId: string;
  webUrl: string;
  lines: SessionLines;
  waitMs: number;
};
