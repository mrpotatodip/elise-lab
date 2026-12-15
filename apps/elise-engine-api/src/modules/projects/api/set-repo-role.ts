import { Hono } from "hono";
import { RepoParamSchema, SetRepoRoleBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { setRepoRoleSvc } from "#/modules/projects/handlers";
import { setRepoRoleDoc } from "#/modules/projects/openapi";
import { AccountHeaderSchema } from "#/schemas";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.put(
  "/:repoId/project-role",
  setRepoRoleDoc,
  requirePower("company:repos:delete"),
  zValidator("header", AccountHeaderSchema),
  zValidator("param", RepoParamSchema),
  zValidator("json", SetRepoRoleBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const { repoId } = c.req.valid("param");
    const { role } = c.req.valid("json");
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(setRepoRoleSvc(db, accountId, userIdOf(c), repoId, role)));
    return c.json({ data, error: null });
  },
);

export default app;
