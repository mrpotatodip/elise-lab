import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { z } from "zod";
import { runEngine } from "#/lib/run-engine";
import { clearChallenge, readChallenge } from "../server/challenge";
import { saveSessionToken, withSession } from "../server/session";
import { CodeSchema, EnableResponseSchema, PasswordAndCodeSchema, PasswordSchema } from "../schemas";
import {
  confirmTwoFactorEffect,
  disableTwoFactorEffect,
  regenerateBackupCodesEffect,
  startTwoFactorEffect,
  verifySecondStepEffect,
} from "../server/two-factor";
import type { SecondStepFailure } from "../utils";

export type StepResult = { ok: true } | { ok: false; failure: SecondStepFailure };

const keepRenewedToken = (token: string | null) => {
  if (token) saveSessionToken(token);
};

export const verifySecondStep = createServerFn({ method: "POST" })
  .validator(CodeSchema)
  .handler(async ({ data }): Promise<StepResult> => {
    const result = await runEngine(
      verifySecondStepEffect({ code: data.code, challenge: readChallenge(), origin: getRequestUrl().origin }),
    );
    if (!result.ok) return result;
    clearChallenge();
    saveSessionToken(result.token);
    return { ok: true };
  });

export const startTwoFactor = createServerFn({ method: "POST" })
  .validator(PasswordSchema)
  .handler(async ({ data }): Promise<z.infer<typeof EnableResponseSchema>> =>
    runEngine(withSession(({ token }) => startTwoFactorEffect(token, data))),
  );

export const confirmTwoFactor = createServerFn({ method: "POST" })
  .validator(CodeSchema)
  .handler(async ({ data }): Promise<StepResult> => {
    const result = await runEngine(withSession(({ token }) => confirmTwoFactorEffect(token, data)));
    if (!result.ok) return result;
    keepRenewedToken(result.renewedToken);
    return { ok: true };
  });

export const disableTwoFactor = createServerFn({ method: "POST" })
  .validator(PasswordAndCodeSchema)
  .handler(async ({ data }): Promise<{ accountRequires: boolean }> => {
    const result = await runEngine(withSession(({ token }) => disableTwoFactorEffect(token, data)));
    if (result.accountRequires) return { accountRequires: true };
    keepRenewedToken(result.renewedToken);
    return { accountRequires: false };
  });

export const regenerateBackupCodes = createServerFn({ method: "POST" })
  .validator(PasswordAndCodeSchema)
  .handler(async ({ data }): Promise<string[]> => {
    const result = await runEngine(withSession(({ token }) => regenerateBackupCodesEffect(token, data)));
    keepRenewedToken(result.renewedToken);
    return result.backupCodes;
  });
