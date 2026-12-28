import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { accessAuditLog, ensureTenantRoles, findTenantRole } from "@repo/db-elise";
import {
  authAccount,
  authSession,
  authTwoFactor,
  authUser,
  authVerification,
  partyRoles,
  tenants,
} from "@repo/db-elise/schema";
import { hashPassword, makeSignature } from "better-auth/crypto";
import { buildAuth } from "#/lib/auth";
import type { QueuedEmail } from "#/modules/email";
import { claimFailureWindow, countAttempt } from "#/modules/two-factor";
import { MAX_SESSIONS_PER_LOGIN } from "#/constants";
import { openTestDb, seedTenant, type TestDb } from "./test-db";

let db: TestDb;
const queued: QueuedEmail[] = [];
const PASSWORD = "old-password-1";

const auth = () =>
  buildAuth({
    db: db.pool,
    secret: "s".repeat(32),
    baseUrl: "http://localhost:8787",
    trustedOrigins: ["http://localhost:3100"],
    dashboardUrl: "http://localhost:3100",
    enqueueEmail: async (mail) => {
      queued.push(mail);
    },
  });

const seedLogin = async (id: string) => {
  const { partyId } = await seedTenant(db, `acct-${id}`);
  const now = new Date();
  await db.raw.insert(authUser).values({
    id,
    partyId,
    name: "Bo",
    email: `${id}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.raw.insert(authAccount).values({
    id: `a-${id}`,
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(PASSWORD),
    createdAt: now,
    updatedAt: now,
  });
  return `${id}@example.com`;
};

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const base32Bytes = (text: string) => {
  const bits = [...text.replace(/=+$/, "")].map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0")).join("");
  return Uint8Array.from({ length: Math.floor(bits.length / 8) }, (_, index) =>
    Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2),
  );
};

const rfc6238CodeAt = async (secret: string, atMs: number) => {
  const key = await crypto.subtle.importKey("raw", base32Bytes(secret), { name: "HMAC", hash: "SHA-1" }, false, [
    "sign",
  ]);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(atMs / 30_000)));
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter));
  const offset = mac.getUint8(19) & 0x0f;
  const value = mac.getUint32(offset) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, "0");
};

const secretOf = (totpURI: string) => new URL(totpURI).searchParams.get("secret") ?? "";
const codeNow = (secret: string) => rfc6238CodeAt(secret, Date.now());

const cookiesOf = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .filter((pair) => !pair.endsWith("="))
    .join("; ");

const signIn = async (email: string) => {
  const { headers, response } = await auth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return { cookie: cookiesOf(headers), response };
};

const challengeOf = async (email: string) => {
  const { cookie, response } = await signIn(email);
  return { cookie, redirect: "twoFactorRedirect" in response && response.twoFactorRedirect === true };
};

const enrol = async (email: string) => {
  const { cookie } = await signIn(email);
  const enabled = await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers: { cookie } });
  const secret = secretOf(enabled.totpURI);
  const verified = await auth().api.verifyTOTP({
    body: { code: await codeNow(secret) },
    headers: { cookie },
    returnHeaders: true,
  });
  return { secret, backupCodes: enabled.backupCodes, cookie: cookiesOf(verified.headers) || cookie };
};

const joinAs = async (tenant: { id: string; partyId: string }, roleKey: string) => {
  await ensureTenantRoles(db.raw, tenant.id);
  const role = await findTenantRole(db.raw, tenant.id, roleKey);
  if (!role) throw new Error(`${roleKey} role missing`);
  await db.raw
    .insert(partyRoles)
    .values({ partyId: tenant.partyId, tenantId: tenant.id, roleId: role.id, roleScope: "tenant" });
};

const bearerOf = (cookie: string) => `Bearer ${decodeURIComponent(/session_token=([^;]+)/.exec(cookie)?.[1] ?? "")}`;
const withCode = (body: { password: string; code?: string }): { password: string } => body;
const flagOf = async (id: string) =>
  (await db.raw.select().from(authUser).where(eq(authUser.id, id)))[0]?.twoFactorEnabled;
const sessionsOf = async (id: string) =>
  (await db.raw.select().from(authSession).where(eq(authSession.userId, id))).length;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(() => db.close());

describe("enrolment", () => {
  it("turns Two-factor on only after one valid code, and shows ten Backup codes", async () => {
    const email = await seedLogin("enrol");
    const { cookie } = await signIn(email);
    const enabled = await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers: { cookie } });

    expect(enabled.backupCodes).toHaveLength(10);
    expect(await flagOf("enrol")).toBe(false);

    await auth().api.verifyTOTP({ body: { code: await codeNow(secretOf(enabled.totpURI)) }, headers: { cookie } });
    expect(await flagOf("enrol")).toBe(true);
  });

  it("refuses to start enrolment with a wrong password", async () => {
    const email = await seedLogin("enrol-pw");
    const { cookie } = await signIn(email);
    await expect(
      auth().api.enableTwoFactor({ body: { password: "not-the-password" }, headers: { cookie } }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
  });

  it("leaves Two-factor off when setup is abandoned, so the next sign-in has no challenge", async () => {
    const email = await seedLogin("abandoned");
    const { cookie } = await signIn(email);
    await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers: { cookie } });

    expect((await challengeOf(email)).redirect).toBe(false);
    expect(await flagOf("abandoned")).toBe(false);
  });
});

describe("the sign-in challenge", () => {
  it("asks for a second step after the password and signs in with a valid code", async () => {
    const email = await seedLogin("challenge");
    const { secret } = await enrol(email);
    const challenge = await challengeOf(email);

    expect(challenge.redirect).toBe(true);
    const done = await auth().api.verifyTOTP({
      body: { code: await codeNow(secret) },
      headers: { cookie: challenge.cookie },
      returnHeaders: true,
    });
    expect(done.response.token).toEqual(expect.any(String));
    expect(cookiesOf(done.headers)).toContain("session_token");
  });

  it("holds no session before the second step", async () => {
    const email = await seedLogin("nosession");
    await enrol(email);
    const before = await sessionsOf("nosession");
    await challengeOf(email);

    expect(await sessionsOf("nosession")).toBe(before);
  });

  it("accepts each Backup code once only", async () => {
    const email = await seedLogin("backup");
    const { backupCodes } = await enrol(email);
    const [first, second] = backupCodes;

    const one = await challengeOf(email);
    await auth().api.verifyBackupCode({ body: { code: first }, headers: { cookie: one.cookie } });

    const again = await challengeOf(email);
    await expect(
      auth().api.verifyBackupCode({ body: { code: first }, headers: { cookie: again.cookie } }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });

    const other = await challengeOf(email);
    await expect(
      auth().api.verifyBackupCode({ body: { code: second }, headers: { cookie: other.cookie } }),
    ).resolves.toBeDefined();
  });
});

describe("the lock", () => {
  it("locks the second step after 5 wrong codes, even for the right code, until the lock ends", async () => {
    const email = await seedLogin("lock");
    const { secret } = await enrol(email);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const challenge = await challengeOf(email);
      await expect(
        auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie: challenge.cookie } }),
      ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    }

    const locked = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: locked.cookie } }),
    ).rejects.toMatchObject({ status: "TOO_MANY_REQUESTS" });

    await db.raw
      .update(authTwoFactor)
      .set({ lockedUntil: new Date(Date.now() - 1000) })
      .where(eq(authTwoFactor.userId, "lock"));
    const open = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: open.cookie } }),
    ).resolves.toBeDefined();
  });

  it("forgets failures older than 15 minutes, so 4 old plus 1 new does not lock", async () => {
    const email = await seedLogin("lock-window");
    const { secret } = await enrol(email);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const challenge = await challengeOf(email);
      await expect(
        auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie: challenge.cookie } }),
      ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    }
    await db.raw
      .update(authVerification)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(authVerification.identifier, "two-factor-window:lock-window"));

    const late = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie: late.cookie } }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    const [row] = await db.raw
      .select({ count: authTwoFactor.failedVerificationCount, lockedUntil: authTwoFactor.lockedUntil })
      .from(authTwoFactor)
      .where(eq(authTwoFactor.userId, "lock-window"));
    expect(row).toEqual({ count: 1, lockedUntil: null });

    const open = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: open.cookie } }),
    ).resolves.toBeDefined();
  });

  it("locks a Backup code attempt the same way", async () => {
    const email = await seedLogin("lock-backup");
    const { backupCodes } = await enrol(email);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const challenge = await challengeOf(email);
      await expect(
        auth().api.verifyBackupCode({ body: { code: "wrong-code" }, headers: { cookie: challenge.cookie } }),
      ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    }

    const locked = await challengeOf(email);
    await expect(
      auth().api.verifyBackupCode({ body: { code: backupCodes[0] }, headers: { cookie: locked.cookie } }),
    ).rejects.toMatchObject({ status: "TOO_MANY_REQUESTS" });
  });
});

describe("the lock for a signed-in Login", () => {
  const countOf = async (id: string) =>
    (await db.raw.select().from(authTwoFactor).where(eq(authTwoFactor.userId, id)))[0]?.failedVerificationCount;

  it("counts wrong codes sent with a session, and then refuses the right one", async () => {
    const { cookie, secret } = await enrol(await seedLogin("lock-session"));
    const wrong = { body: { code: "000000" }, headers: { cookie } };
    const change = { body: withCode({ password: PASSWORD, code: "000000" }), headers: { cookie } };

    await expect(auth().api.verifyTOTP(wrong)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(auth().api.disableTwoFactor(change)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(auth().api.enableTwoFactor(change)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(auth().api.generateBackupCodes(change)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(auth().api.verifyTOTP(wrong)).rejects.toMatchObject({ status: "UNAUTHORIZED" });

    await expect(
      auth().api.disableTwoFactor({
        body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toMatchObject({ status: "TOO_MANY_REQUESTS" });
    expect(await flagOf("lock-session")).toBe(true);

    await db.raw
      .update(authTwoFactor)
      .set({ lockedUntil: new Date(Date.now() - 1000) })
      .where(eq(authTwoFactor.userId, "lock-session"));
    await expect(auth().api.verifyTOTP(wrong)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(await countOf("lock-session")).toBe(1);
    await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie } });
    expect(await countOf("lock-session")).toBe(0);
  });

  it("checks no more than 5 codes when many arrive together", async () => {
    const { cookie } = await enrol(await seedLogin("lock-burst"));
    const answers = await Promise.allSettled(
      Array.from({ length: 12 }, () => auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie } })),
    );
    const statuses = answers.map((answer) => (answer.status === "rejected" ? answer.reason.status : "passed"));

    expect(statuses.filter((status) => status === "UNAUTHORIZED")).toHaveLength(5);
    expect(statuses.filter((status) => status === "TOO_MANY_REQUESTS")).toHaveLength(7);
  });

  it("checks no more than 5 codes when many sign-ins send one together, and writes one Audit row", async () => {
    const email = await seedLogin("lock-sign-in-burst");
    await enrol(email);
    const challenges: string[] = [];
    for (let index = 0; index < 12; index += 1) challenges.push((await challengeOf(email)).cookie);
    const [tenant] = await db.raw.select().from(tenants).where(eq(tenants.slug, "acct-lock-sign-in-burst"));
    await joinAs(tenant, "workspace_member");
    const answers = await Promise.allSettled(
      challenges.map((cookie) => auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie } })),
    );
    const statuses = answers.map((answer) => (answer.status === "rejected" ? answer.reason.status : "passed"));

    expect(statuses.filter((status) => status === "UNAUTHORIZED")).toHaveLength(5);
    expect(statuses.filter((status) => status === "TOO_MANY_REQUESTS")).toHaveLength(7);
    const locks = await db.raw.select().from(accessAuditLog).where(eq(accessAuditLog.subjectId, tenant.partyId));
    expect(locks.map((row) => row.action)).toEqual(["two_factor.locked"]);
  });

  it("accepts a right code on the fifth attempt, and starts the count again", async () => {
    const email = await seedLogin("lock-fifth");
    const { secret } = await enrol(email);
    const { cookie } = await challengeOf(email);
    for (let attempt = 0; attempt < 4; attempt += 1)
      await expect(auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie } })).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });

    await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie } });
    expect(await countOf("lock-fifth")).toBe(0);
  });

  it.each([
    { id: "lock-order-turns", steps: ["claim", "count", "claim", "count"] },
    { id: "lock-order-overlap", steps: ["claim", "claim", "count", "count"] },
  ])("counts both of two attempts in the order $steps", async ({ id, steps }) => {
    await enrol(await seedLogin(id));
    for (const step of steps) await (step === "claim" ? claimFailureWindow(db.pool, id) : countAttempt(db.pool, id));

    expect(await countOf(id)).toBe(2);
  });

  it("counts a wrong password on a change, so a session cannot be used to guess it", async () => {
    const { cookie, secret } = await enrol(await seedLogin("lock-password"));
    for (let attempt = 0; attempt < 5; attempt += 1)
      await expect(
        auth().api.disableTwoFactor({
          body: withCode({ password: "not-the-password", code: "000000" }),
          headers: { cookie },
        }),
      ).rejects.toMatchObject({ status: "BAD_REQUEST" });

    await expect(
      auth().api.disableTwoFactor({
        body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toMatchObject({ status: "TOO_MANY_REQUESTS" });
  });

  it("counts against the challenged Login when the bearer token is stale and the cookie is another Login's", async () => {
    const other = await enrol(await seedLogin("lock-stale-cookie"));
    const email = await seedLogin("lock-stale-target");
    const old = await enrol(email);
    await db.raw.delete(authSession).where(eq(authSession.userId, "lock-stale-target"));
    const challenge = await challengeOf(email);
    const headers = { cookie: `${other.cookie}; ${challenge.cookie}`, authorization: bearerOf(old.cookie) };
    await expect(auth().api.verifyTOTP({ body: { code: "000000" }, headers })).rejects.toMatchObject({
      status: "UNAUTHORIZED",
    });

    expect(await countOf("lock-stale-target")).toBe(1);
    expect(await countOf("lock-stale-cookie")).toBe(0);
    const windows = await db.raw
      .select()
      .from(authVerification)
      .where(eq(authVerification.identifier, "two-factor-window:lock-stale-cookie"));
    expect(windows).toEqual([]);
  });

  it("counts against the bearer token's Login when a request also carries another Login's cookie", async () => {
    const other = await enrol(await seedLogin("lock-mixed-cookie"));
    const target = await enrol(await seedLogin("lock-mixed-bearer"));
    const headers = { cookie: other.cookie, authorization: bearerOf(target.cookie) };
    await expect(auth().api.verifyTOTP({ body: { code: "000000" }, headers })).rejects.toBeDefined();

    expect(await countOf("lock-mixed-bearer")).toBe(1);
    expect(await countOf("lock-mixed-cookie")).toBe(0);
  });
});

describe("a remembered device", () => {
  it("is never remembered, even when the code check asks for it", async () => {
    const email = await seedLogin("trust-ask");
    const { secret } = await enrol(email);
    const challenge = await challengeOf(email);
    const done = await auth().api.verifyTOTP({
      body: { code: await codeNow(secret), trustDevice: true },
      headers: { cookie: challenge.cookie },
      returnHeaders: true,
    });

    expect(cookiesOf(done.headers)).not.toContain("trust_device");
  });

  it("from before this rule is asked for a code again", async () => {
    const email = await seedLogin("trust-old");
    await enrol(email);
    const identifier = "trust-device-old";
    await db.raw.insert(authVerification).values({
      id: identifier,
      identifier,
      value: "trust-old",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const secret = "s".repeat(32);
    const token = (await makeSignature(`trust-old!${identifier}`, secret))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const value = `${token}!${identifier}`;
    const signed = encodeURIComponent(`${value}.${await makeSignature(value, secret)}`);
    const { response } = await auth().api.signInEmail({
      body: { email, password: PASSWORD },
      headers: { cookie: `better-auth.trust_device=${signed}` },
      returnHeaders: true,
    });

    expect(response).toMatchObject({ twoFactorRedirect: true });
  });
});

describe("other sessions", () => {
  const extraSession = async (email: string) => (await signIn(email)).cookie;

  it("ends the other sessions when Two-factor is turned on and keeps the one that enrolled", async () => {
    const email = await seedLogin("revoke-on");
    await extraSession(email);
    const { cookie } = await signIn(email);
    expect(await sessionsOf("revoke-on")).toBe(2);

    const enabled = await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers: { cookie } });
    const done = await auth().api.verifyTOTP({
      body: { code: await codeNow(secretOf(enabled.totpURI)) },
      headers: { cookie },
      returnHeaders: true,
    });

    expect(await sessionsOf("revoke-on")).toBe(1);
    const kept = cookiesOf(done.headers);
    await expect(auth().api.getSession({ headers: { cookie: kept } })).resolves.toMatchObject({
      user: { id: "revoke-on" },
    });
  });

  it("does not end other sessions when a sign-in completes its second step", async () => {
    const email = await seedLogin("revoke-not");
    const { secret, cookie } = await enrol(email);
    expect(cookie).not.toBe("");
    const before = await sessionsOf("revoke-not");

    const challenge = await challengeOf(email);
    await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: challenge.cookie } });

    expect(await sessionsOf("revoke-not")).toBe(before + 1);
  });

  it("ends the other sessions when Backup codes are regenerated, and voids the old ten", async () => {
    const email = await seedLogin("revoke-regen");
    const { cookie, backupCodes } = await enrol(email);
    const challenge = await challengeOf(email);
    await auth().api.verifyBackupCode({ body: { code: backupCodes[0] }, headers: { cookie: challenge.cookie } });
    expect(await sessionsOf("revoke-regen")).toBe(2);

    const fresh = await auth().api.generateBackupCodes({
      body: withCode({ password: PASSWORD, code: backupCodes[2] }),
      headers: { cookie },
    });

    expect(fresh.backupCodes).toHaveLength(10);
    expect(await sessionsOf("revoke-regen")).toBe(1);
    const next = await challengeOf(email);
    await expect(
      auth().api.verifyBackupCode({ body: { code: backupCodes[1] }, headers: { cookie: next.cookie } }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
  });

  it("refuses to regenerate Backup codes without the password", async () => {
    const email = await seedLogin("regen-pw");
    const { cookie, secret } = await enrol(email);
    await expect(
      auth().api.generateBackupCodes({
        body: withCode({ password: "not-the-password", code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
  });

  it.each([
    { what: "no code", id: "replace-none", code: undefined, status: "BAD_REQUEST" },
    { what: "a wrong code", id: "replace-wrong", code: "000000", status: "UNAUTHORIZED" },
  ])("keeps the Authenticator and the Backup codes when a change comes with $what", async ({ id, code, status }) => {
    const email = await seedLogin(id);
    const { cookie, secret, backupCodes } = await enrol(email);
    const change = { body: withCode({ password: PASSWORD, code }), headers: { cookie } };

    await expect(auth().api.enableTwoFactor(change)).rejects.toMatchObject({ status });
    await expect(auth().api.generateBackupCodes(change)).rejects.toMatchObject({ status });

    const byCode = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: byCode.cookie } }),
    ).resolves.toBeDefined();
    const byBackup = await challengeOf(email);
    await expect(
      auth().api.verifyBackupCode({ body: { code: backupCodes[0] }, headers: { cookie: byBackup.cookie } }),
    ).resolves.toBeDefined();
  });

  it("replaces the Authenticator with a valid code, and ends the other sessions", async () => {
    const email = await seedLogin("replace");
    const { cookie, secret } = await enrol(email);
    const other = await challengeOf(email);
    await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: other.cookie } });
    expect(await sessionsOf("replace")).toBe(2);

    const replaced = await auth().api.enableTwoFactor({
      body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
      headers: { cookie },
    });

    expect(await sessionsOf("replace")).toBe(1);
    const next = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({
        body: { code: await codeNow(secretOf(replaced.totpURI)) },
        headers: { cookie: next.cookie },
      }),
    ).resolves.toBeDefined();
  });

  it.each([
    { by: "cookie", id: "restart-cookie" },
    { by: "bearer token", id: "restart-bearer" },
  ])("starts an abandoned setup again without a code, by $by", async ({ by, id }) => {
    const { cookie } = await signIn(await seedLogin(id));
    const headers = new Headers(by === "cookie" ? { cookie } : { authorization: bearerOf(cookie) });
    await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers });
    const again = await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers });
    await auth().api.verifyTOTP({ body: { code: await codeNow(secretOf(again.totpURI)) }, headers });

    expect(await flagOf(id)).toBe(true);
  });

  it("keeps only the newest sessions when sign-ins complete with a code", async () => {
    const email = await seedLogin("session-limit");
    const { secret } = await enrol(email);
    for (let index = 0; index <= MAX_SESSIONS_PER_LOGIN; index += 1) {
      const { cookie } = await challengeOf(email);
      await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie } });
    }

    expect(await sessionsOf("session-limit")).toBe(MAX_SESSIONS_PER_LOGIN);
  });

  it.each([
    { path: "enable", id: "keep-code-enable" },
    { path: "regenerate", id: "keep-code-regenerate" },
    { path: "disable", id: "keep-code-disable" },
  ])("does not use up a Backup code when the password is wrong: $path", async ({ path, id }) => {
    const { cookie, backupCodes } = await enrol(await seedLogin(id));
    const change = {
      body: withCode({ password: "not-the-password", code: backupCodes[0] }),
      headers: { cookie },
    };
    const calls = {
      enable: () => auth().api.enableTwoFactor(change),
      regenerate: () => auth().api.generateBackupCodes(change),
      disable: () => auth().api.disableTwoFactor(change),
    };
    const call = path === "enable" ? calls.enable : path === "regenerate" ? calls.regenerate : calls.disable;
    await expect(call()).rejects.toMatchObject({ status: "BAD_REQUEST" });

    await expect(
      auth().api.verifyBackupCode({ body: { code: backupCodes[0], disableSession: true }, headers: { cookie } }),
    ).resolves.toBeDefined();
  });

  it("applies the code rule to the bearer token's Login when a request also carries another Login's cookie", async () => {
    const plain = await signIn(await seedLogin("mixed-plain"));
    const email = await seedLogin("mixed-enrolled");
    const { cookie, secret } = await enrol(email);
    const headers = { cookie: plain.cookie, authorization: bearerOf(cookie) };

    await expect(auth().api.getSession({ headers })).resolves.toMatchObject({ user: { id: "mixed-enrolled" } });
    await expect(auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers })).rejects.toMatchObject({
      status: "BAD_REQUEST",
    });
    await expect(auth().api.generateBackupCodes({ body: { password: PASSWORD }, headers })).rejects.toMatchObject({
      status: "BAD_REQUEST",
    });
    const next = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: next.cookie } }),
    ).resolves.toBeDefined();
  });

  it("refuses a bearer token of an admin whose request also carries another Login's cookie", async () => {
    const plain = await signIn(await seedLogin("mixed-other"));
    const { cookie, secret } = await enrol(await seedLogin("mixed-admin"));
    const [tenant] = await db.raw
      .select({ id: tenants.id, partyId: tenants.partyId })
      .from(tenants)
      .where(eq(tenants.slug, "acct-mixed-admin"));
    await joinAs(tenant, "tenant_admin");

    await expect(
      auth().api.disableTwoFactor({
        body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
        headers: { cookie: plain.cookie, authorization: bearerOf(cookie) },
      }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    expect(await flagOf("mixed-admin")).toBe(true);
  });

  it("ends the other sessions when Two-factor is turned off, which needs the password and a code", async () => {
    const email = await seedLogin("disable");
    const { cookie, secret, backupCodes } = await enrol(email);
    await extraSession(email);

    await expect(
      auth().api.disableTwoFactor({ body: withCode({ password: PASSWORD }), headers: { cookie } }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
    await expect(
      auth().api.disableTwoFactor({ body: withCode({ password: PASSWORD, code: "000000" }), headers: { cookie } }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(
      auth().api.disableTwoFactor({
        body: withCode({ password: "not-the-password", code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
    expect(await flagOf("disable")).toBe(true);

    await auth().api.disableTwoFactor({
      body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
      headers: { cookie },
    });

    expect(await flagOf("disable")).toBe(false);
    expect(await sessionsOf("disable")).toBe(1);
    expect(backupCodes).toHaveLength(10);
    expect((await challengeOf(email)).redirect).toBe(false);
  });

  it("refuses to turn Two-factor off while the Account requires it, and allows it once the requirement is lifted", async () => {
    const email = await seedLogin("disable-required");
    const { cookie, secret } = await enrol(email);
    const [tenant] = await db.raw
      .select({ id: tenants.id, partyId: tenants.partyId })
      .from(tenants)
      .where(eq(tenants.slug, "acct-disable-required"));
    await ensureTenantRoles(db.raw, tenant.id);
    const role = await findTenantRole(db.raw, tenant.id, "workspace_member");
    if (!role) throw new Error("workspace_member role missing");
    await db.raw
      .insert(partyRoles)
      .values({ partyId: tenant.partyId, tenantId: tenant.id, roleId: role.id, roleScope: "tenant" });
    await db.raw.update(tenants).set({ twoFactorRequired: true }).where(eq(tenants.id, tenant.id));

    await expect(
      auth().api.disableTwoFactor({
        body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    expect(await flagOf("disable-required")).toBe(true);

    await db.raw.update(tenants).set({ twoFactorRequired: false }).where(eq(tenants.id, tenant.id));
    await auth().api.disableTwoFactor({
      body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
      headers: { cookie },
    });

    expect(await flagOf("disable-required")).toBe(false);
  });

  it("accepts a Backup code in place of an Authenticator code to turn Two-factor off, without a used-code notice", async () => {
    const email = await seedLogin("disable-backup");
    const { cookie, backupCodes } = await enrol(email);
    queued.length = 0;

    await auth().api.disableTwoFactor({
      body: withCode({ password: PASSWORD, code: backupCodes[0] }),
      headers: { cookie },
    });

    expect(await flagOf("disable-backup")).toBe(false);
    expect(queued.filter((mail) => mail.to === email).map((mail) => mail.kind)).toEqual(["two-factor-disabled"]);
  });

  it("never lets an admin turn Two-factor off", async () => {
    const email = await seedLogin("disable-admin");
    const { cookie, secret } = await enrol(email);
    const [tenant] = await db.raw
      .select({ id: tenants.id, partyId: tenants.partyId })
      .from(tenants)
      .where(eq(tenants.slug, "acct-disable-admin"));
    await ensureTenantRoles(db.raw, tenant.id);
    const role = await findTenantRole(db.raw, tenant.id, "tenant_admin");
    if (!role) throw new Error("tenant_admin role missing");
    await db.raw
      .insert(partyRoles)
      .values({ partyId: tenant.partyId, tenantId: tenant.id, roleId: role.id, roleScope: "tenant" });

    await expect(
      auth().api.disableTwoFactor({
        body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    expect(await flagOf("disable-admin")).toBe(true);
  });
});

describe("Security notices and the Audit trail", () => {
  const joinAccount = async (id: string) => {
    const [tenant] = await db.raw
      .select({ id: tenants.id, partyId: tenants.partyId })
      .from(tenants)
      .where(eq(tenants.slug, `acct-${id}`));
    await ensureTenantRoles(db.raw, tenant.id);
    const role = await findTenantRole(db.raw, tenant.id, "workspace_member");
    if (!role) throw new Error("workspace_member role missing");
    await db.raw
      .insert(partyRoles)
      .values({ partyId: tenant.partyId, tenantId: tenant.id, roleId: role.id, roleScope: "tenant" });
    return tenant;
  };
  const noticesTo = (email: string) => queued.filter((mail) => mail.to === email).map((mail) => mail.kind);
  const auditOf = async (partyId: string) =>
    (
      await db.raw
        .select({ action: accessAuditLog.action, actor: accessAuditLog.actorPartyId, after: accessAuditLog.after })
        .from(accessAuditLog)
        .where(eq(accessAuditLog.subjectId, partyId))
    ).map((row) => [row.action, row.actor]);

  it("tells the Login and writes one Audit row when Two-factor is turned on", async () => {
    const email = await seedLogin("n-enable");
    const tenant = await joinAccount("n-enable");
    queued.length = 0;
    await enrol(email);

    expect(noticesTo(email)).toEqual(["two-factor-enabled"]);
    expect(await auditOf(tenant.partyId)).toEqual([["two_factor.enabled", tenant.partyId]]);
  });

  it("does the same when the dashboard enrols with a bearer token and no cookie", async () => {
    const email = await seedLogin("n-bearer");
    const tenant = await joinAccount("n-bearer");
    queued.length = 0;
    const { headers } = await auth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
    const authorization = `Bearer ${headers.get("set-auth-token")}`;
    const enabled = await auth().api.enableTwoFactor({ body: { password: PASSWORD }, headers: { authorization } });
    await auth().api.verifyTOTP({
      body: { code: await codeNow(secretOf(enabled.totpURI)) },
      headers: { authorization },
    });

    expect(noticesTo(email)).toEqual(["two-factor-enabled"]);
    expect(await auditOf(tenant.partyId)).toEqual([["two_factor.enabled", tenant.partyId]]);
  });

  it("tells the Login and writes one Audit row when Two-factor is turned off", async () => {
    const email = await seedLogin("n-disable");
    const tenant = await joinAccount("n-disable");
    const { cookie, secret } = await enrol(email);
    queued.length = 0;
    await auth().api.disableTwoFactor({
      body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
      headers: { cookie },
    });

    expect(noticesTo(email)).toEqual(["two-factor-disabled"]);
    expect((await auditOf(tenant.partyId)).map(([action]) => action)).toEqual([
      "two_factor.enabled",
      "two_factor.disabled",
    ]);
  });

  it("tells the Login when Backup codes are regenerated", async () => {
    const email = await seedLogin("n-regen");
    const { cookie, secret } = await enrol(email);
    queued.length = 0;
    await auth().api.generateBackupCodes({
      body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
      headers: { cookie },
    });

    expect(noticesTo(email)).toEqual(["backup-codes-regenerated"]);
  });

  it("tells the Login and writes one Audit row when the Authenticator is replaced", async () => {
    const email = await seedLogin("n-replace");
    const tenant = await joinAccount("n-replace");
    const { cookie, secret } = await enrol(email);
    queued.length = 0;
    await auth().api.enableTwoFactor({
      body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
      headers: { cookie },
    });

    expect(noticesTo(email)).toEqual(["authenticator-replaced"]);
    expect((await auditOf(tenant.partyId)).map(([action]) => action)).toEqual([
      "two_factor.enabled",
      "two_factor.replaced",
    ]);
  });

  it("still answers, tells the Login and writes the Audit row when the other sessions cannot be ended", async () => {
    const email = await seedLogin("n-revoke-fails");
    const tenant = await joinAccount("n-revoke-fails");
    const { cookie, secret } = await enrol(email);
    await signIn(email);
    const other = await challengeOf(email);
    await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: other.cookie } });
    queued.length = 0;
    await db.raw.execute(sql`create function refuse_session_delete() returns trigger language plpgsql as
      $$ begin raise exception 'no delete'; end $$`);
    await db.raw.execute(sql`create trigger refuse_session_delete before delete on auth_session
      for each row execute function refuse_session_delete()`);
    const replaced = await auth()
      .api.enableTwoFactor({
        body: withCode({ password: PASSWORD, code: await codeNow(secret) }),
        headers: { cookie },
      })
      .finally(() => db.raw.execute(sql`drop function refuse_session_delete() cascade`));

    expect(replaced.backupCodes).toHaveLength(10);
    expect(noticesTo(email)).toEqual(["authenticator-replaced"]);
    expect((await auditOf(tenant.partyId)).map(([action]) => action)).toContain("two_factor.replaced");
  });

  it("tells the Login when a Backup code is used, and not when an Authenticator code is", async () => {
    const email = await seedLogin("n-used");
    const { secret, backupCodes } = await enrol(email);
    queued.length = 0;
    const byCode = await challengeOf(email);
    await auth().api.verifyTOTP({ body: { code: await codeNow(secret) }, headers: { cookie: byCode.cookie } });
    expect(noticesTo(email)).toEqual([]);

    const byBackup = await challengeOf(email);
    await auth().api.verifyBackupCode({ body: { code: backupCodes[0] }, headers: { cookie: byBackup.cookie } });
    expect(noticesTo(email)).toEqual(["backup-code-used"]);
  });

  it("sends no notice for a refused attempt", async () => {
    const email = await seedLogin("n-refused");
    const { cookie, secret } = await enrol(email);
    queued.length = 0;
    await expect(
      auth().api.generateBackupCodes({
        body: withCode({ password: "not-the-password", code: await codeNow(secret) }),
        headers: { cookie },
      }),
    ).rejects.toBeDefined();

    expect(noticesTo(email)).toEqual([]);
  });

  it("writes one Audit row when the lock begins, and none for attempts made while it holds", async () => {
    const email = await seedLogin("n-lock");
    const tenant = await joinAccount("n-lock");
    await enrol(email);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const challenge = await challengeOf(email);
      await expect(
        auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie: challenge.cookie } }),
      ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    }
    const locked = await challengeOf(email);
    await expect(
      auth().api.verifyTOTP({ body: { code: "000000" }, headers: { cookie: locked.cookie } }),
    ).rejects.toMatchObject({ status: "TOO_MANY_REQUESTS" });

    expect(await auditOf(tenant.partyId)).toEqual([
      ["two_factor.enabled", tenant.partyId],
      ["two_factor.locked", null],
    ]);
  });
});

describe("a password reset", () => {
  it("leaves Two-factor on, so the next sign-in still has a challenge", async () => {
    const email = await seedLogin("reset");
    await enrol(email);
    queued.length = 0;

    await auth().api.requestPasswordReset({ body: { email } });
    const mail = queued.find((entry) => entry.kind === "password-reset");
    const token = new URL(mail?.kind === "password-reset" ? mail.link : "http://none").searchParams.get("token") ?? "";
    await auth().api.resetPassword({ body: { token, newPassword: "new-password-22" } });

    expect(await flagOf("reset")).toBe(true);
    const { response } = await (async () => {
      const result = await auth().api.signInEmail({
        body: { email, password: "new-password-22" },
        returnHeaders: true,
      });
      return result;
    })();
    expect("twoFactorRedirect" in response && response.twoFactorRedirect).toBe(true);
  });
});
