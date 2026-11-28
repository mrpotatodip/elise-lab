import { Effect } from "effect";
import type { DemoPrompt } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { answerDemoPromptEffect } from "#/modules/demo/queries";

export const skipDemoPromptSvc = (db: AppDbType, accountId: string): Effect.Effect<DemoPrompt, DbError> =>
  answerDemoPromptEffect(db, accountId).pipe(Effect.as({ answered: true }));
