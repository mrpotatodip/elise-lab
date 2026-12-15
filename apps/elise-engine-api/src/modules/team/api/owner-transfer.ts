import { Hono } from "hono";
import { StartOwnerTransferBodySchema } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { requirePower, userIdOf } from "#/lib/require-power";
import { zValidator } from "#/lib/zod-validator";
import { AccountHeaderSchema } from "#/schemas";
import {
  answerOwnerTransferSvc,
  cancelOwnerTransferSvc,
  readOwnerTransferSvc,
  startOwnerTransferSvc,
} from "#/modules/team/handlers";
import { requireAccountMember } from "#/modules/team/lib";
import {
  acceptOwnerTransferDoc,
  cancelOwnerTransferDoc,
  declineOwnerTransferDoc,
  readOwnerTransferDoc,
  startOwnerTransferDoc,
} from "#/modules/team/openapi";
import type { AppEnv } from "#/types/variables";

const app = new Hono<AppEnv>();

app.get(
  "/owner-transfer",
  readOwnerTransferDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(readOwnerTransferSvc(db, accountId, userId)));
    return c.json({ data, error: null });
  },
);

app.post(
  "/owner-transfer",
  startOwnerTransferDoc,
  requirePower("company:team:members:update"),
  zValidator("header", AccountHeaderSchema),
  zValidator("json", StartOwnerTransferBodySchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const body = c.req.valid("json");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(startOwnerTransferSvc(db, accountId, userId, body)));
    return c.json({ data, error: null }, 201);
  },
);

app.delete(
  "/owner-transfer",
  cancelOwnerTransferDoc,
  requirePower("company:team:members:update"),
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(cancelOwnerTransferSvc(db, accountId, userId)));
    return c.json({ data, error: null });
  },
);

app.post(
  "/owner-transfer/accept",
  acceptOwnerTransferDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(answerOwnerTransferSvc(db, accountId, userId, true)));
    return c.json({ data, error: null });
  },
);

app.post(
  "/owner-transfer/decline",
  declineOwnerTransferDoc,
  requireAccountMember,
  zValidator("header", AccountHeaderSchema),
  async (c) => {
    const { "x-account-id": accountId } = c.req.valid("header");
    const userId = userIdOf(c);
    const data = await c
      .get("deps")
      .withTenant(c, accountId, (db) => runEffect(answerOwnerTransferSvc(db, accountId, userId, false)));
    return c.json({ data, error: null });
  },
);

export default app;
