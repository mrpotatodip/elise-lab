import { createServerFn } from "@tanstack/react-start";
import { DemoPromptSchema, DemoSchema } from "@repo/contracts/elise";
import { engineJson } from "#/lib/engine-client";
import { engineAuth } from "#/modules/auth/server/session";

export const openDemo = createServerFn({ method: "POST" }).handler(async () =>
  engineJson(DemoSchema, "/repos/demo", { method: "POST" }, await engineAuth()),
);

export const fetchDemoPrompt = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(DemoPromptSchema, "/repos/demo/prompt", {}, await engineAuth()),
);

export const skipDemoPrompt = createServerFn({ method: "POST" }).handler(async () =>
  engineJson(DemoPromptSchema, "/repos/demo/prompt", { method: "PUT" }, await engineAuth()),
);
