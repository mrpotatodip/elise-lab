import { z } from "zod";
import type { AccessPower } from "@repo/contracts/elise";

export const WEB_URL = "https://github.com/acme/web";
export const API_URL = "https://github.com/acme/api";
export const LONE_URL = "https://github.com/acme/lone";

export const fp = (letter: string) => letter.repeat(64);

export const DASHBOARD: ReadonlySet<AccessPower> = new Set<AccessPower>([
  "company:dashboard:read",
  "company:summary:read",
]);
export const WATCHER: ReadonlySet<AccessPower> = new Set<AccessPower>(["company:summary:read"]);

export const Envelope = z.object({ data: z.unknown(), error: z.unknown() });
