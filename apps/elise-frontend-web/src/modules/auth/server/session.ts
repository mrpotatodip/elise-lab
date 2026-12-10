import { deleteCookie, getCookie, setCookie } from "@tanstack/react-start/server";
import { MeSchema } from "@repo/contracts/elise";
import { Effect } from "effect";
import { runLegacy } from "#/lib/engine-client";
import {
  engineJsonEffect,
  NotSignedIn,
  type Engine,
  type EngineAuth,
  type EngineCallFailure,
  type EngineFailureTag,
  type EngineRefused,
} from "#/lib/engine-effect";
import { SIGNED_OUT_COOKIE } from "../constants";
import type { SessionUser } from "../types";

const SESSION_COOKIE = "elise_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export function saveSessionToken(token: string) {
  setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export const readSessionToken = (): string | undefined => getCookie(SESSION_COOKIE) || undefined;

export function clearSessionToken() {
  deleteCookie(SESSION_COOKIE, { path: "/" });
}

export type ServerSession = { token: string; accountId: string; user: SessionUser };

// -----
// Asks the engine who a token belongs to. The first account is the one
// scans run under. A rejected token surfaces as `EngineRefused` 401.
// -----
export const sessionFor = (
  token: string | undefined,
): Effect.Effect<ServerSession, EngineCallFailure | NotSignedIn, Engine> =>
  Effect.gen(function* () {
    if (!token) return yield* new NotSignedIn();
    const me = yield* engineJsonEffect(MeSchema, "/me", {}, { token });
    const account = me.accounts[0];
    if (!account) return yield* new NotSignedIn();
    const session: ServerSession = {
      token,
      accountId: account.id,
      user: {
        id: me.user.id,
        accountId: account.id,
        partyId: me.user.partyId,
        email: me.user.email,
        name: me.user.name,
        accountName: account.name,
        role: account.role,
        powers: account.powers ?? [],
        twoFactorEnabled: me.twoFactorEnabled ?? false,
        twoFactorSetupRequired: me.twoFactorSetupRequired ?? false,
      },
    };
    return session;
  });

const dropRejectedToken = () => {
  clearSessionToken();
  setCookie(SIGNED_OUT_COOKIE, "1", {
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 300,
  });
};

const isRejectedToken = (failure: EngineFailureTag): failure is EngineRefused =>
  failure._tag === "EngineRefused" && failure.status === 401;

export const requireSessionEffect: Effect.Effect<ServerSession, EngineFailureTag, Engine> = Effect.suspend(() =>
  sessionFor(readSessionToken()),
).pipe(
  Effect.catchIf(isRejectedToken, () =>
    Effect.sync(dropRejectedToken).pipe(Effect.zipRight(Effect.fail(new NotSignedIn()))),
  ),
);

export const findSessionEffect: Effect.Effect<ServerSession | null, EngineCallFailure, Engine> =
  requireSessionEffect.pipe(Effect.catchTag("NotSignedIn", () => Effect.succeed(null)));

// -----
// The token and account every engine call sends. Take the account from
// the session, never from input.
// -----
export const engineAuthEffect: Effect.Effect<EngineAuth, EngineFailureTag, Engine> = requireSessionEffect.pipe(
  Effect.map(({ token, accountId }): EngineAuth => ({ token, accountId })),
);

export const withSession = <A, E, R>(
  use: (session: ServerSession) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | EngineFailureTag, R | Engine> => Effect.flatMap(requireSessionEffect, use);

export const findSession = () => runLegacy(findSessionEffect);

export const requireSession = () => runLegacy(requireSessionEffect);

export const engineAuth = () => runLegacy(engineAuthEffect);
