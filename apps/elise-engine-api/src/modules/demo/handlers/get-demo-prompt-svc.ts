import { Effect } from "effect";
import type { DemoPrompt } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { demoPromptAnsweredEffect } from "#/modules/demo/queries";

export const getDemoPromptSvc = (db: AppDbType, accountId: string): Effect.Effect<DemoPrompt, DbError> =>
  demoPromptAnsweredEffect(db, accountId).pipe(Effect.map((answered) => ({ answered })));
