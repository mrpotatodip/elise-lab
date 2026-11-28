import { createServerFn } from "@tanstack/react-start";
import { DemoSchema } from "@repo/contracts/elise";
import { engineJson } from "#/lib/engine-client";
import { engineAuth } from "#/modules/auth/server/session";

export const openDemo = createServerFn({ method: "POST" }).handler(async () =>
  engineJson(DemoSchema, "/repos/demo", { method: "POST" }, await engineAuth()),
);
