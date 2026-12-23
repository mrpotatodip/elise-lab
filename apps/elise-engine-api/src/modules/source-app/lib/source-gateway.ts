import { Effect } from "effect";
import { Invalid, toExternalError } from "#/lib/effect-query";
import {
  SOURCE_API_BASE_URL,
  SOURCE_APP_SETUP_CODE_INVALID,
  SOURCE_REQUEST_TIMEOUT_MS,
  SOURCE_SETUP_CODE_REFUSED_STATUSES,
} from "#/modules/source-app/constants";
import { PullHeadSchema, RedeemResponseSchema, TokenResponseSchema } from "#/modules/source-app/schemas";
import type { SourceAppGateway } from "#/modules/source-app/types";

export class SourceStatusError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Source answered ${status}`);
    this.status = status;
  }
}

const sourceFetch = (url: string, init: RequestInit) =>
  Effect.tryPromise({
    try: () => fetch(url, { ...init, signal: AbortSignal.timeout(SOURCE_REQUEST_TIMEOUT_MS) }),
    catch: toExternalError,
  });

const sourceRequest = (url: string, init: RequestInit) =>
  sourceFetch(url, init).pipe(
    Effect.flatMap((response) =>
      response.ok ? Effect.succeed(response) : Effect.fail(toExternalError(new SourceStatusError(response.status))),
    ),
  );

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
  pullHead: ({ installId, repo, prNumber }) =>
    Effect.gen(function* () {
      const { token } = yield* installToken(appSecret, installId);
      const response = yield* sourceRequest(`${SOURCE_API_BASE_URL}/repos/${repo}/pulls/${prNumber}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const body = yield* Effect.tryPromise({ try: () => response.json(), catch: toExternalError });
      const { headSha, headRepo, base } = yield* Effect.try({
        try: () => PullHeadSchema.parse(body),
        catch: toExternalError,
      });
      return { headSha, headRepo: headRepo ?? null, baseRef: base };
    }),
  redeemSetupCode: (code) =>
    Effect.gen(function* () {
      const response = yield* sourceFetch(`${SOURCE_API_BASE_URL}/app/setup-codes/redeem`, {
        method: "POST",
        headers: { authorization: `Bearer ${appSecret}`, "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (SOURCE_SETUP_CODE_REFUSED_STATUSES.includes(response.status)) {
        return yield* new Invalid({ message: SOURCE_APP_SETUP_CODE_INVALID });
      }
      if (!response.ok) return yield* toExternalError(new SourceStatusError(response.status));
      const body = yield* Effect.tryPromise({ try: () => response.json(), catch: toExternalError });
      return yield* Effect.try({ try: () => RedeemResponseSchema.parse(body), catch: toExternalError });
    }),
});
