import { createServerFn } from "@tanstack/react-start";
import { deleteCookie } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { ResendVerificationBodySchema } from "@repo/contracts/elise";
import { runEngine } from "#/lib/run-engine";
import { saveChallenge } from "../server/challenge";
import type { SignInOutcome } from "../utils";
import { SIGNED_OUT_COOKIE } from "../constants";
import {
  ForgotPasswordSchema,
  ResetPasswordSchema,
  SignInSchema,
  SignUpInputSchema,
  VerifyEmailSchema,
} from "../schemas";
import { clearSessionToken, readSessionToken, saveSessionToken } from "../server/session";
import {
  fetchSessionEffect,
  requestPasswordResetEffect,
  resendVerificationEffect,
  resetPasswordEffect,
  signInEffect,
  signOutEffect,
  signUpEffect,
  verifyEmailEffect,
} from "../server/sign-in";

export const fetchSession = createServerFn({ method: "GET" }).handler(async () => runEngine(fetchSessionEffect));

export const signIn = createServerFn({ method: "POST" })
  .validator(SignInSchema)
  .handler(async ({ data }): Promise<{ outcome: SignInOutcome; setupRequired: boolean }> => {
    const result = await runEngine(signInEffect(data));
    if (result.outcome === "challenge") saveChallenge(result.challengeCookies);
    if (result.outcome === "session") saveSessionToken(result.token);
    return { outcome: result.outcome, setupRequired: result.outcome === "session" && result.setupRequired };
  });

export const fetchTurnstileSiteKey = createServerFn({ method: "GET" }).handler(
  async (): Promise<string | null> => env.TURNSTILE_SITE_KEY || null,
);

export const signUp = createServerFn({ method: "POST" })
  .validator(SignUpInputSchema)
  .handler(async ({ data }) => runEngine(signUpEffect(data)));

export const resendVerification = createServerFn({ method: "POST" })
  .validator(ResendVerificationBodySchema)
  .handler(async ({ data }) => runEngine(resendVerificationEffect(data)));

export const verifyEmail = createServerFn({ method: "POST" })
  .validator(VerifyEmailSchema)
  .handler(async ({ data }): Promise<{ verified: boolean }> => {
    const result = await runEngine(verifyEmailEffect(data));
    if (result.verified) saveSessionToken(result.token);
    return { verified: result.verified };
  });

// -----
// The engine answers the same whether or not the email has an account, so the
// page can say nothing about which ones do.
// -----
export const requestPasswordReset = createServerFn({ method: "POST" })
  .validator(ForgotPasswordSchema)
  .handler(async ({ data }) => runEngine(requestPasswordResetEffect(data)));

// -----
// A token the engine refuses (400) is spent, expired or made up: say that, not
// the engine's "Invalid token".
// -----
export const resetPassword = createServerFn({ method: "POST" })
  .validator(ResetPasswordSchema)
  .handler(async ({ data }) => runEngine(resetPasswordEffect(data)));

export const signOut = createServerFn({ method: "POST" }).handler(async () => {
  await runEngine(signOutEffect(readSessionToken()));
  clearSessionToken();
  deleteCookie(SIGNED_OUT_COOKIE, { path: "/" });
});
