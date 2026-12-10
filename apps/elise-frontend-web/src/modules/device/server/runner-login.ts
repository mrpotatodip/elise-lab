import { Effect } from "effect";
import { z } from "zod";
import { MeSchema } from "@repo/contracts/elise";
import { jsonPost } from "#/lib/engine-client";
import { engineJsonEffect, EngineRefused, type Engine, type EngineFailureTag } from "#/lib/engine-effect";
import { DEVICE_COPY } from "../constants";
import {
  ApprovedRunnerLoginSchema,
  DeniedRunnerLoginSchema,
  PendingRunnerLoginSchema,
  type DeviceApproveInputSchema,
  type DeviceDenyInputSchema,
  type DeviceLoginView,
  type PendingRunnerLogin,
  type RunnerLoginLookupQuerySchema,
} from "../schemas";
import { approvalBody, clampChoices, deviceAccounts, devicePlans } from "../utils";

const UNUSABLE_CODE_STATUSES = new Set([400, 403, 404]);

const refusedHere = (message: string) => new EngineRefused({ message, status: 403 });

const lookupLogin = (token: string, code: string): Effect.Effect<PendingRunnerLogin | null, EngineFailureTag, Engine> =>
  engineJsonEffect(
    PendingRunnerLoginSchema,
    `/runners/login/lookup?code=${encodeURIComponent(code)}`,
    {},
    { token },
  ).pipe(
    Effect.catchTag("EngineRefused", (refused) =>
      UNUSABLE_CODE_STATUSES.has(refused.status) ? Effect.succeed(null) : Effect.fail(refused),
    ),
  );

export const fetchDeviceLoginEffect = (
  token: string,
  input: z.infer<typeof RunnerLoginLookupQuerySchema>,
  yourIp: string | null,
): Effect.Effect<DeviceLoginView, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const me = yield* engineJsonEffect(MeSchema, "/me", {}, { token });
    const login = yield* lookupLogin(token, input.code);
    return { login, accounts: deviceAccounts(me.accounts), plans: devicePlans(me.accounts), yourIp };
  });

export const approveDeviceLoginEffect = (
  token: string,
  input: z.infer<typeof DeviceApproveInputSchema>,
): Effect.Effect<z.infer<typeof ApprovedRunnerLoginSchema>, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const me = yield* engineJsonEffect(MeSchema, "/me", {}, { token });
    const account = deviceAccounts(me.accounts).find((listed) => listed.id === input.accountId);
    if (!account) return yield* refusedHere("You can't approve a login for this account.");
    const { runScans, cliScope, mayRecordDecisions } = input;
    const sent = clampChoices(account, { runScans, cli: cliScope ?? "none", mayRecordDecisions });
    if (sent.runScans !== input.runScans || sent.cli !== (input.cliScope ?? "none"))
      return yield* refusedHere(DEVICE_COPY.roleLimit);
    const body = JSON.stringify(approvalBody({ userCode: input.userCode, name: input.name, ...sent }));
    return yield* engineJsonEffect(ApprovedRunnerLoginSchema, "/runners/login/approve", jsonPost(body), {
      token,
      accountId: input.accountId,
    });
  });

export const denyDeviceLoginEffect = (
  token: string,
  input: z.infer<typeof DeviceDenyInputSchema>,
): Effect.Effect<z.infer<typeof DeniedRunnerLoginSchema>, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const me = yield* engineJsonEffect(MeSchema, "/me", {}, { token });
    if (!deviceAccounts(me.accounts).some((account) => account.id === input.accountId))
      return yield* refusedHere("You can't deny a login for this account.");
    const body = JSON.stringify({ userCode: input.userCode });
    return yield* engineJsonEffect(DeniedRunnerLoginSchema, "/runners/login/deny", jsonPost(body), {
      token,
      accountId: input.accountId,
    });
  });
