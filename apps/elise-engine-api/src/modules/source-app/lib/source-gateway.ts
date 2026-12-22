import { Effect } from "effect";
import { z } from "zod";
import { Invalid, toExternalError } from "#/lib/effect-query";
import {
  SOURCE_API_BASE_URL,
  SOURCE_APP_SETUP_CODE_INVALID,
  SOURCE_REQUEST_TIMEOUT_MS,
} from "#/modules/source-app/constants";
import type { SourceAppGateway } from "#/modules/source-app/types";

const RedeemResponseSchema = z.object({ installId: z.union([z.string(), z.number()]).transform(String) });

export const sourceAppGateway = (appSecret: string): SourceAppGateway => ({
  redeemSetupCode: (code) =>
    Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(`${SOURCE_API_BASE_URL}/app/setup-codes/redeem`, {
            method: "POST",
            headers: { authorization: `Bearer ${appSecret}`, "content-type": "application/json" },
            body: JSON.stringify({ code }),
            signal: AbortSignal.timeout(SOURCE_REQUEST_TIMEOUT_MS),
          }),
        catch: toExternalError,
      });
      if (response.status === 400 || response.status === 404 || response.status === 410 || response.status === 422) {
        return yield* new Invalid({ message: SOURCE_APP_SETUP_CODE_INVALID });
      }
      if (!response.ok) return yield* toExternalError(new Error(`Source answered ${response.status}`));
      const body = yield* Effect.tryPromise({ try: () => response.json(), catch: toExternalError });
      return yield* Effect.try({ try: () => RedeemResponseSchema.parse(body), catch: toExternalError });
    }),
});
