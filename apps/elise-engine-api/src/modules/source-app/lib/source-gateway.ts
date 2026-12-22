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

const RepoEntrySchema = z.union([
  z.string(),
  z.object({ full_name: z.string() }).transform((entry) => entry.full_name),
  z.object({ fullName: z.string() }).transform((entry) => entry.fullName),
]);
const TokenResponseSchema = z.object({ token: z.string(), repos: z.array(RepoEntrySchema).default([]) });

const sourceRequest = (url: string, init: RequestInit) =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () => fetch(url, { ...init, signal: AbortSignal.timeout(SOURCE_REQUEST_TIMEOUT_MS) }),
      catch: toExternalError,
    });
    if (!response.ok) return yield* toExternalError(new Error(`Source answered ${response.status}`));
    return response;
  });

const installToken = (appSecret: string, installId: string) =>
  Effect.gen(function* () {
    const response = yield* sourceRequest(
      `${SOURCE_API_BASE_URL}/app/installs/${encodeURIComponent(installId)}/token`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${appSecret}` },
      },
    );
    const body = yield* Effect.tryPromise({ try: () => response.json(), catch: toExternalError });
    return yield* Effect.try({ try: () => TokenResponseSchema.parse(body), catch: toExternalError });
  });

export const sourceAppGateway = (appSecret: string, dashboardUrl: string): SourceAppGateway => ({
  dashboardUrl,
  setPullCard: ({ installId, repo, prNumber, key, title, markdown, buttons }) =>
    Effect.gen(function* () {
      const { token } = yield* installToken(appSecret, installId);
      yield* sourceRequest(`${SOURCE_API_BASE_URL}/repos/${repo}/pulls/${prNumber}/app-card/sections/${key}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ title, markdown, buttons }),
      });
    }),
  installRepos: (installId) =>
    installToken(appSecret, installId).pipe(Effect.map(({ repos }) => repos.map((repo) => repo.toLowerCase()))),
  setPullStatus: ({ installId, repo, prNumber, sha, state, text }) =>
    Effect.gen(function* () {
      const { token } = yield* installToken(appSecret, installId);
      yield* sourceRequest(`${SOURCE_API_BASE_URL}/repos/${repo}/pulls/${prNumber}/app-card/status`, {
        method: "PUT",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ sha, state, text }),
      });
    }),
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
