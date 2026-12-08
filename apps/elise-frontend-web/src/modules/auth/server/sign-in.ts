import { Effect } from "effect";
import { z } from "zod";
import type { ResendVerificationBodySchema } from "@repo/contracts/elise";
import { jsonPost } from "#/lib/engine-client";
import {
  engineBodyEffect,
  engineFetchEffect,
  EngineRefused,
  type Engine,
  type EngineFailureTag,
} from "#/lib/engine-effect";
import { AUTH_COPY, EMAIL_NOT_VERIFIED_CODE } from "../constants";
import type {
  ForgotPasswordSchema,
  ResetPasswordSchema,
  SignInSchema,
  SignUpInputSchema,
  VerifyEmailSchema,
} from "../schemas";
import { findSessionEffect, sessionFor } from "./session";
import type { SessionUser } from "../types";

const SIGN_IN_PATH = "/auth/sign-in/email";

const SignInResponseSchema = z.union([
  z.object({ twoFactorRedirect: z.literal(true) }),
  z.object({ token: z.string() }),
]);

export type SignInResult =
  | { outcome: "unverified" }
  | { outcome: "challenge"; challengeCookies: string[] }
  | { outcome: "session"; token: string; setupRequired: boolean };

const setupRequiredFor = (token: string) =>
  sessionFor(token).pipe(
    Effect.map((session) => session.user.twoFactorSetupRequired),
    Effect.catchTag("NotSignedIn", () => Effect.succeed(false)),
  );

export const signInEffect = (
  input: z.infer<typeof SignInSchema>,
): Effect.Effect<SignInResult, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const res = yield* engineFetchEffect(SIGN_IN_PATH, jsonPost(JSON.stringify(input))).pipe(
      Effect.catchTag("EngineRefused", (refused) =>
        refused.code === EMAIL_NOT_VERIFIED_CODE ? Effect.succeed(null) : Effect.fail(refused),
      ),
    );
    if (!res) return { outcome: "unverified" } as const;
    const body = yield* engineBodyEffect(SignInResponseSchema, res, SIGN_IN_PATH);
    if ("twoFactorRedirect" in body) {
      return { outcome: "challenge", challengeCookies: res.headers.getSetCookie() } as const;
    }
    const setupRequired = yield* setupRequiredFor(body.token);
    return { outcome: "session", token: body.token, setupRequired } as const;
  });

export const fetchSessionEffect: Effect.Effect<SessionUser | null, EngineFailureTag, Engine> = findSessionEffect.pipe(
  Effect.map((session) => session?.user ?? null),
);

export const signUpEffect = (input: z.infer<typeof SignUpInputSchema>): Effect.Effect<void, EngineFailureTag, Engine> =>
  Effect.asVoid(engineFetchEffect("/sign-up", jsonPost(JSON.stringify(input))));

export const resendVerificationEffect = (
  input: z.infer<typeof ResendVerificationBodySchema>,
): Effect.Effect<void, EngineFailureTag, Engine> =>
  engineFetchEffect("/sign-up/resend-verification", jsonPost(JSON.stringify(input))).pipe(
    Effect.asVoid,
    Effect.catchTag("EngineRefused", (refused) =>
      refused.status === 429
        ? Effect.fail(new EngineRefused({ message: AUTH_COPY.verify.wait, status: 429, code: refused.code }))
        : Effect.fail(refused),
    ),
  );

export type VerifyEmailResult = { verified: false } | { verified: true; token: string };

export const verifyEmailEffect = (
  input: z.infer<typeof VerifyEmailSchema>,
): Effect.Effect<VerifyEmailResult, EngineFailureTag, Engine> =>
  Effect.gen(function* () {
    const res = yield* engineFetchEffect(`/auth/verify-email?token=${encodeURIComponent(input.token)}`, {
      changesState: true,
    }).pipe(
      Effect.catchTag("EngineRefused", (refused) =>
        refused.status < 500 ? Effect.succeed(null) : Effect.fail(refused),
      ),
    );
    const token = res?.headers.get("set-auth-token");
    return token ? ({ verified: true, token } as const) : ({ verified: false } as const);
  });

export const requestPasswordResetEffect = (
  input: z.infer<typeof ForgotPasswordSchema>,
): Effect.Effect<void, EngineFailureTag, Engine> =>
  Effect.asVoid(engineFetchEffect("/auth/request-password-reset", jsonPost(JSON.stringify(input))));

export const resetPasswordEffect = (
  input: z.infer<typeof ResetPasswordSchema>,
): Effect.Effect<void, EngineFailureTag, Engine> =>
  engineFetchEffect(
    "/auth/reset-password",
    jsonPost(JSON.stringify({ token: input.token, newPassword: input.password })),
  ).pipe(
    Effect.asVoid,
    Effect.catchTag("EngineRefused", (refused) =>
      refused.status === 400
        ? Effect.fail(new EngineRefused({ message: AUTH_COPY.reset.expired, status: 400, code: refused.code }))
        : Effect.fail(refused),
    ),
  );

export const signOutEffect = (token: string | undefined): Effect.Effect<void, never, Engine> =>
  token ? engineFetchEffect("/auth/sign-out", { method: "POST" }, { token }).pipe(Effect.ignore) : Effect.void;
