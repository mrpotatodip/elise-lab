import { Effect } from "effect";
import { z } from "zod";
import { TWO_FACTOR_LOCKED_CODE } from "@repo/contracts/elise";
import {
  engineBodyEffect,
  engineFetchEffect,
  jsonPost,
  withRefusalMessage,
  type Engine,
  type EngineFailureTag,
} from "#/lib/engine-effect";
import { AUTH_COPY, TWO_FACTOR_REQUIRED_CODE, WRONG_PASSWORD_CODE } from "../constants";
import {
  BackupCodesResponseSchema,
  EnableResponseSchema,
  type CodeSchema,
  type PasswordAndCodeSchema,
  type PasswordSchema,
} from "../schemas";
import { codeInput, secondStepFailure, type SecondStepFailure } from "../utils";

type Failed = { ok: false; failure: SecondStepFailure };

export type VerifiedStep = { ok: true; token: string } | Failed;
export type ConfirmedStep = { ok: true; renewedToken: string | null } | Failed;

const renewedToken = (res: Response): string | null => res.headers.get("set-auth-token");

const asFailedStep = <A>(effect: Effect.Effect<A, EngineFailureTag, Engine>) =>
  effect.pipe(
    Effect.catchTags({
      EngineRefused: (refused) =>
        Effect.succeed<Failed>({ ok: false, failure: secondStepFailure(refused.status, refused.code) }),
      ContractBroken: () => Effect.succeed<Failed>({ ok: false, failure: "other" }),
    }),
  );

const passwordAndCodePost = ({ password, code }: z.infer<typeof PasswordAndCodeSchema>) =>
  jsonPost(JSON.stringify({ password, code: codeInput(code).code }));

const CODE_CODE = "INVALID_CODE";

const withPlainMessage = withRefusalMessage((refused) => {
  if (refused.code === WRONG_PASSWORD_CODE) return AUTH_COPY.twoFactor.wrongPassword;
  if (refused.code === CODE_CODE) return AUTH_COPY.twoFactor.wrong;
  if (refused.code === TWO_FACTOR_LOCKED_CODE) return AUTH_COPY.twoFactor.lockedSignedIn;
  return undefined;
});

export const verifySecondStepEffect = (input: {
  code: string;
  challenge: string | undefined;
  origin: string;
}): Effect.Effect<VerifiedStep, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    if (!input.challenge) return { ok: false, failure: "expired" } as const;
    const { kind, code } = codeInput(input.code);
    const path = kind === "totp" ? "/auth/two-factor/verify-totp" : "/auth/two-factor/verify-backup-code";
    const headers = { "Content-Type": "application/json", Cookie: input.challenge, Origin: input.origin };
    const res = yield* engineFetchEffect(path, { ...jsonPost(JSON.stringify({ code })), headers });
    const token = renewedToken(res);
    return token ? ({ ok: true, token } as const) : ({ ok: false, failure: "other" } as const);
  }).pipe(asFailedStep);

export const startTwoFactorEffect = (
  token: string,
  input: z.infer<typeof PasswordSchema>,
): Effect.Effect<z.infer<typeof EnableResponseSchema>, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const path = "/auth/two-factor/enable";
    const res = yield* engineFetchEffect(path, jsonPost(JSON.stringify(input)), { token });
    return yield* engineBodyEffect(EnableResponseSchema, res, path);
  }).pipe(withPlainMessage);

export const confirmTwoFactorEffect = (
  token: string,
  input: z.infer<typeof CodeSchema>,
): Effect.Effect<ConfirmedStep, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const res = yield* engineFetchEffect(
      "/auth/two-factor/verify-totp",
      jsonPost(JSON.stringify({ code: codeInput(input.code).code })),
      { token },
    );
    return { ok: true, renewedToken: renewedToken(res) } as const;
  }).pipe(asFailedStep);

export type DisabledTwoFactor = { accountRequires: true } | { accountRequires: false; renewedToken: string | null };

export const disableTwoFactorEffect = (
  token: string,
  input: z.infer<typeof PasswordAndCodeSchema>,
): Effect.Effect<DisabledTwoFactor, EngineFailureTag, Engine> =>
  engineFetchEffect("/auth/two-factor/disable", passwordAndCodePost(input), { token }).pipe(
    Effect.map((res): DisabledTwoFactor => ({ accountRequires: false, renewedToken: renewedToken(res) })),
    Effect.catchTag("EngineRefused", (refused) =>
      refused.status === 403 && refused.code === TWO_FACTOR_REQUIRED_CODE
        ? Effect.succeed<DisabledTwoFactor>({ accountRequires: true })
        : Effect.fail(refused),
    ),
    withPlainMessage,
  );

export const regenerateBackupCodesEffect = (
  token: string,
  input: z.infer<typeof PasswordAndCodeSchema>,
): Effect.Effect<{ backupCodes: string[]; renewedToken: string | null }, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const path = "/auth/two-factor/generate-backup-codes";
    const res = yield* engineFetchEffect(path, passwordAndCodePost(input), { token });
    const body = yield* engineBodyEffect(BackupCodesResponseSchema, res, path);
    return { backupCodes: body.backupCodes, renewedToken: renewedToken(res) };
  }).pipe(withPlainMessage);
