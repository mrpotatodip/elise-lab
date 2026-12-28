import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { accessAuditLog, authUser, tenantCliAccess } from "@repo/db-elise/schema";
import {
  ApprovedRunnerLoginCheckSchema,
  CliAccessListSchema,
  type CliAccessGrantableScope,
} from "@repo/contracts/elise";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { cliAccessIdentitySvc } from "#/modules/cli-access";
import { checkRunnerLoginSvc, runnerIdentitySvc, startRunnerLoginSvc } from "#/modules/runners/handlers";
import { collectLoginEffect } from "#/modules/runners/queries";
import { hashDeviceCode } from "#/modules/runners/utils";
import { hashCliAccessToken } from "#/modules/cli-access";

type Role = "admin" | "watcher" | "none";

const USER = "cli-access-user";
const MISSING_SCAN = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";

let test: TestDb;
let tenantId: string;
let otherTenantId: string;
let role: Role = "admin";

const app = tenantRouteApp(() => test, {
  sessionUserId: async (c) => c.req.header("x-test-session"),
  cliAccess: (_c, token, needed) => Effect.runPromise(cliAccessIdentitySvc(test.http, token, needed)),
  runnerIdentity: (_c, token) => Effect.runPromise(runnerIdentitySvc(test.http, token)),
  userHasAccount: async (_c, _userId, accountId) => accountId === tenantId && role !== "none",
  userHasPower: async (_c, _userId, accountId, power) =>
    accountId === tenantId && (role === "admin" || (role === "watcher" && power === "company:summary:read")),
});

const Envelope = z.object({ data: z.unknown(), error: z.unknown() });

type Call = { method?: string; token?: string; session?: boolean; account?: string; body?: unknown };

const call = async (path: string, init: Call = {}) => {
  const headers = new Headers({ "x-account-id": init.account ?? tenantId });
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.session) headers.set("x-test-session", USER);
  const sendsBody = init.body !== undefined && init.method !== "GET";
  if (sendsBody) headers.set("content-type", "application/json");
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method: init.method,
      headers,
      body: sendsBody ? JSON.stringify(init.body) : undefined,
    }),
    fakeBindings().env,
    testExecutionContext,
  );
  return { status: res.status, body: Envelope.parse(await res.json()) };
};

type Choices = { runScans?: boolean; cliScope: CliAccessGrantableScope | null; mayRecordDecisions?: boolean };

const login = async (choices: Choices) => {
  const started = await Effect.runPromise(
    startRunnerLoginSvc(
      test.http,
      { name: "laptop", os: "macos", cpu: "arm64", version: "0.7.0" },
      { ip: "203.0.113.7", dashboardUrl: "https://app.example.com" },
    ),
  );
  const approval = await call("/runners/login/approve", {
    method: "POST",
    session: true,
    body: { userCode: started.userCode, name: "laptop", ...choices },
  });
  const checked = await Effect.runPromise(
    checkRunnerLoginSvc(test.http, { deviceCode: started.deviceCode }).pipe(
      Effect.orElseSucceed(() => ({ status: "pending" as const })),
    ),
  );
  return { approval, collected: ApprovedRunnerLoginCheckSchema.safeParse(checked) };
};

const tokenFor = async (cliScope: CliAccessGrantableScope, mayRecordDecisions?: boolean) => {
  const { collected } = await login({ runScans: false, cliScope, mayRecordDecisions });
  return collected.data?.cliAccess?.token ?? "";
};

beforeAll(async () => {
  test = await openTestDb();
  const acme = await seedTenant(test, "acme");
  tenantId = acme.tenantId;
  otherTenantId = (await seedTenant(test, "other")).tenantId;
  await test.raw
    .insert(authUser)
    .values({ id: USER, name: "Ada", email: "ada@example.com", emailVerified: true, partyId: acme.partyId });
});

afterAll(async () => {
  await test.close();
});

beforeEach(() => {
  role = "admin";
});

describe("CLI access on the routes a CLI may use", () => {
  it("lets a read token list repos and Scans, and refuses it a Scan start", async () => {
    const token = await tokenFor("read");

    expect((await call("/repos", { token })).status).toBe(200);
    expect((await call("/scans", { token })).status).toBe(200);
    expect((await call("/scans", { token, method: "POST", body: { repo: "https://github.com/o/n" } })).status).toBe(
      403,
    );
  });

  it("lets a read token list the Account's Runners so a Scan can pick one", async () => {
    const token = await tokenFor("read");

    expect((await call("/runners", { token })).status).toBe(200);
  });

  it("takes its own Account ID in capital letters", async () => {
    const token = await tokenFor("read");

    expect((await call("/repos", { token, account: tenantId.toUpperCase() })).status).toBe(200);
  });

  it("lets a start token reach the start routes", async () => {
    const token = await tokenFor("start");

    expect((await call(`/scans/${MISSING_SCAN}/stop`, { token, method: "POST" })).status).toBe(404);
  });

  it.each([
    ["PUT", "/findings/triage", "start"],
    ["POST", "/findings/signals/weak-reason", "start"],
    ["POST", `/findings/signals/${MISSING_SCAN}/dismiss`, "start"],
    ["PUT", "/findings/triage", "admin"],
  ] as const)("reaches %s %s with a %s token only when it may record decisions", async (method, path, scope) => {
    const without = await call(path, { token: await tokenFor(scope), method, body: {} });
    const allowed = await call(path, { token: await tokenFor(scope, true), method, body: {} });
    const read = await call(path, { token: await tokenFor("read", true), method, body: {} });

    expect(without.status).toBe(403);
    expect(without.body.error).toEqual({
      code: "CLI_NO_DECISIONS",
      message: "This CLI access may not record decisions. Record it in the dashboard.",
    });
    expect(allowed.status).not.toBe(403);
    expect(allowed.status).not.toBe(401);
    expect(read.status).toBe(403);
  });

  it.each([
    ["GET", "/findings/comments?repo=x&fingerprint=y"],
    ["POST", "/findings/comments"],
    ["PATCH", `/findings/comments/${MISSING_SCAN}`],
    ["DELETE", `/findings/comments/${MISSING_SCAN}`],
    ["GET", "/findings/signals?repo=x"],
    ["POST", `/projects/${MISSING_SCAN}/cross-check`],
  ])("reaches %s %s with a start token and refuses a read token", async (method, path) => {
    const start = await call(path, { token: await tokenFor("start"), method, body: {} });
    const read = await call(path, { token: await tokenFor("read"), method, body: {} });

    expect(start.status).not.toBe(403);
    expect(start.status).not.toBe(401);
    expect(read.status).toBe(403);
  });

  it.each([
    ["DELETE", `/repos/${MISSING_SCAN}`],
    ["PATCH", `/repos/${MISSING_SCAN}`],
    ["POST", `/repos/${MISSING_SCAN}/restore`],
    ["PUT", `/repos/${MISSING_SCAN}/project`],
    ["PUT", `/repos/${MISSING_SCAN}/project-role`],
    ["GET", "/repos?removed=true"],
    ["POST", "/projects"],
    ["PATCH", `/projects/${MISSING_SCAN}`],
    ["DELETE", `/projects/${MISSING_SCAN}`],
    ["PATCH", "/usage/budget"],
    ["GET", "/usage/anthropic-key"],
    ["PUT", "/usage/anthropic-key"],
    ["DELETE", "/usage/anthropic-key"],
    ["GET", "/usage/signals"],
    ["PUT", "/usage/signals"],
  ])("reaches %s %s with an admin token and refuses a start token", async (method, path) => {
    const admin = await call(path, { token: await tokenFor("admin"), method, body: {} });
    const start = await call(path, { token: await tokenFor("start"), method, body: {} });

    expect(admin.status).not.toBe(403);
    expect(admin.status).not.toBe(401);
    expect(start.status).toBe(403);
    expect(JSON.stringify(start.body)).toContain("cannot do this");
  });

  it("keeps the repo list with removed repos behind admin while the live list stays read", async () => {
    const read = await tokenFor("read");

    expect((await call("/repos", { token: read })).status).toBe(200);
    expect((await call("/repos?removed=true", { token: read })).status).toBe(403);
  });

  it("refuses an admin token on billing, team and Runner management", async () => {
    const token = await tokenFor("admin");

    expect((await call("/usage/plan", { token })).status).toBe(403);
    expect((await call("/usage/plan/checkout", { token, method: "POST" })).status).toBe(403);
    expect((await call("/team", { token })).status).toBe(403);
    expect((await call("/usage/credit", { token })).status).toBe(403);
    expect((await call(`/cli-access/${MISSING_SCAN}`, { token, method: "DELETE" })).status).toBe(403);
  });

  it("gives admin only to a Role that holds the admin Powers", async () => {
    role = "watcher";

    expect((await login({ runScans: false, cliScope: "admin" })).approval.status).toBe(403);
  });

  it.each([
    ["GET", "/team"],
    ["GET", "/groups"],
    ["DELETE", `/runners/${MISSING_SCAN}`],
    ["GET", "/usage/plan"],
    ["POST", "/runners/login/approve"],
    ["DELETE", `/cli-access/${MISSING_SCAN}`],
    ["GET", "/cli-access"],
  ])("refuses a start token on %s %s with 403 and its own message", async (method, path) => {
    const token = await tokenFor("start");

    const res = await call(path, { token, method });

    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain("does not reach this route");
  });

  it("does not take a CLI token as a pairing code on /runners/claim", async () => {
    const token = await tokenFor("start");

    expect((await call("/runners/claim", { token, method: "POST" })).status).toBe(401);
  });

  it("answers 401 for an unknown token, on a listed route or not", async () => {
    expect((await call("/repos", { token: "elc_unknown" })).status).toBe(401);
    expect((await call("/team", { token: "elc_unknown" })).status).toBe(401);
  });

  it("writes last_used_at once a minute and not on a refused route", async () => {
    const { collected } = await login({ runScans: false, cliScope: "read" });
    const token = collected.data?.cliAccess?.token ?? "";
    const id = collected.data?.cliAccess?.id ?? "";
    const usedAt = async () =>
      (await test.raw.select().from(tenantCliAccess).where(eq(tenantCliAccess.id, id)))[0]?.lastUsedAt ?? null;

    await call("/team", { token });
    expect(await usedAt()).toBeNull();
    await call("/scans", { token, method: "POST", body: { repo: "https://github.com/o/n" } });
    expect(await usedAt()).toBeNull();

    await call("/repos", { token });
    const first = await usedAt();
    await call("/repos", { token });

    expect(first).not.toBeNull();
    expect(await usedAt()).toEqual(first);
  });

  it("refuses a token on another account", async () => {
    const token = await tokenFor("start");

    expect((await call("/repos", { token, account: otherTenantId })).status).toBe(403);
  });
});

describe("the Role limits every scope", () => {
  it("gives a Watcher read and refuses it start", async () => {
    role = "watcher";

    const start = await login({ runScans: false, cliScope: "start" });
    const read = await login({ runScans: false, cliScope: "read" });

    expect(start.approval.status).toBe(403);
    expect(read.approval.status).toBe(200);
  });

  it("lets a Watcher's read token open only the Summary reads", async () => {
    const token = await tokenFor("read");
    role = "watcher";

    expect((await call("/repos", { token })).status).toBe(200);
    expect((await call("/scans", { token })).status).toBe(403);
  });

  it("refuses a start token once its person lost the Power", async () => {
    const token = await tokenFor("start");
    role = "none";

    expect((await call(`/scans/${MISSING_SCAN}/stop`, { token, method: "POST" })).status).toBe(403);
  });
});

describe("listing and revoking", () => {
  it("lists who approved it, and a revoked token fails on the next call", async () => {
    const { collected } = await login({ runScans: false, cliScope: "read" });
    const token = collected.data?.cliAccess?.token ?? "";
    const id = collected.data?.cliAccess?.id ?? "";

    const listed = CliAccessListSchema.parse((await call("/cli-access", { session: true })).body.data);
    expect(listed.find((item) => item.id === id)).toMatchObject({ scope: "read", approvedByName: "Ada Rossi" });
    expect(JSON.stringify(listed)).not.toContain(token);
    expect((await call("/repos", { token })).status).toBe(200);

    expect((await call(`/cli-access/${id}`, { session: true, method: "DELETE" })).status).toBe(200);

    expect((await call("/repos", { token })).status).toBe(401);
    expect((await call(`/cli-access/${id}`, { session: true, method: "DELETE" })).status).toBe(404);
  });

  it.each(["read", "start", "admin"] as const)(
    "lets a %s access revoke itself and nothing else, even after its person lost the Role",
    async (scope) => {
      const other = await tokenFor("read");
      const { collected } = await login({ runScans: false, cliScope: scope });
      const token = collected.data?.cliAccess?.token ?? "";
      const id = collected.data?.cliAccess?.id ?? "";
      role = "none";

      expect((await call("/cli-access/me", { token, method: "DELETE" })).status).toBe(200);

      role = "admin";
      expect((await call("/repos", { token })).status).toBe(401);
      expect((await call("/cli-access/me", { token, method: "DELETE" })).status).toBe(401);
      expect((await call("/repos", { token: other })).status).toBe(200);
      const audit = await test.raw.select().from(accessAuditLog).where(eq(accessAuditLog.subjectId, id));
      expect(audit.map((entry) => entry.action)).toContain("cli_access.revoke");
    },
  );

  it("refuses a revoke from a Role without the Runner delete Power", async () => {
    role = "watcher";

    expect((await call(`/cli-access/${MISSING_SCAN}`, { session: true, method: "DELETE" })).status).toBe(403);
  });
});

describe("the approval", () => {
  it("still connects a Runner and gives no CLI access when an older dashboard sends no choices", async () => {
    const { approval, collected } = await login({ cliScope: null });

    expect(approval.status).toBe(200);
    expect(collected.data).toMatchObject({ runnerId: expect.any(String), token: expect.stringMatching(/^elr_/) });
    expect(collected.data?.cliAccess).toBeUndefined();
  });

  it("gives both credentials in one approval, each token once", async () => {
    const { collected } = await login({ runScans: true, cliScope: "start" });

    expect(collected.data).toMatchObject({
      runnerId: expect.any(String),
      name: "laptop",
      token: expect.stringMatching(/^elr_/),
    });
    expect(collected.data?.cliAccess).toMatchObject({
      scope: "start",
      accountId: tenantId,
      token: expect.stringMatching(/^elc_/),
    });
  });

  it("keeps the login collectable when the CLI access row cannot be saved", async () => {
    const taken = await tokenFor("read");
    const started = await Effect.runPromise(
      startRunnerLoginSvc(
        test.http,
        { name: "laptop", os: "macos", cpu: "arm64", version: "0.7.0" },
        { ip: "203.0.113.7", dashboardUrl: "https://app.example.com" },
      ),
    );
    await call("/runners/login/approve", {
      method: "POST",
      session: true,
      body: { userCode: started.userCode, name: "laptop", runScans: true, cliScope: "start" },
    });
    const deviceCodeHash = await hashDeviceCode(started.deviceCode);
    const now = new Date();

    const failed = await Effect.runPromise(
      Effect.result(
        collectLoginEffect(
          test.http,
          deviceCodeHash,
          { runnerTokenHash: "runner-hash-1", cliAccessTokenHash: await hashCliAccessToken(taken) },
          now,
        ),
      ),
    );
    const retried = await Effect.runPromise(
      collectLoginEffect(
        test.http,
        deviceCodeHash,
        { runnerTokenHash: "runner-hash-2", cliAccessTokenHash: "cli-hash-2" },
        new Date(now.getTime() + 60_000),
      ),
    );

    expect(failed._tag).toBe("Failure");
    expect(retried).toMatchObject({ kind: "collected", runner: { name: "laptop" }, cliAccess: { scope: "start" } });
  });

  it("refuses an approval that chooses nothing", async () => {
    const { approval } = await login({ runScans: false, cliScope: null });

    expect(approval.status).toBe(400);
  });
});
