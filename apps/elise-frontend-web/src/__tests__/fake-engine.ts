import { Effect, Layer } from "effect";
import { Engine, EngineRefused } from "#/lib/engine-effect";

type Answer = {
  status?: number;
  code?: string;
  body?: unknown;
  headers?: Record<string, string>;
  setCookies?: string[];
};

export const answering = (answer: Answer): Response => {
  const headers = new Headers(answer.headers);
  for (const line of answer.setCookies ?? []) headers.append("set-cookie", line);
  return new Response(JSON.stringify(answer.body ?? { data: null, error: null }), {
    status: answer.status ?? 200,
    headers,
  });
};

// -----
// An engine that answers each path from a table, and records what it was asked.
// A status of 400 or more fails the way the real client does: EngineRefused.
// -----
export const fakeEngine = (routes: Record<string, Answer>) => {
  const asked: { path: string; init: RequestInit; token: string | undefined }[] = [];
  const layer = Layer.succeed(Engine, {
    fetch: (path, init, auth) =>
      Effect.suspend(() => {
        asked.push({ path, init, token: auth.token });
        const answer = routes[path.split("?")[0] ?? path];
        if (!answer) return Effect.die(new Error(`fake engine has no route for ${path}`));
        if ((answer.status ?? 200) >= 400)
          return Effect.fail(
            new EngineRefused({ message: "engine said no", status: answer.status ?? 400, code: answer.code }),
          );
        return Effect.succeed(answering(answer));
      }),
  });
  return { layer, asked };
};
