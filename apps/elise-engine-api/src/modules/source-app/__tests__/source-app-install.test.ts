import type { SourceAppInstallationEvent } from "@repo/contracts/elise";
import { tenantSourceAppInstalls } from "@repo/db-elise/schema";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { fakeSourceForge } from "#/__tests__/fake-source-forge";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";

const WEBHOOK_SECRET = "source-webhook-secret";
const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const sign = async (body: string, secret = WEBHOOK_SECRET) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return `sha256=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))}`;
};

let test: TestDb;
let accountId: string;
let otherAccountId: string;
const forge = fakeSourceForge();
const app = tenantRouteApp(() => test, {
  sessionUserId: async () => "admin-login",
  sourceApp: () => forge.gateway,
});
const memberApp = tenantRouteApp(() => test, {
  sessionUserId: async () => "member-login",
  userHasPower: async () => false,
  sourceApp: () => forge.gateway,
});

const InstallsResponse = z.object({
  data: z.object({
    installs: z.array(z.object({ installId: z.string(), uninstalledAt: z.string().nullable() })),
  }),
});

const install = (code: string, forAccount = accountId, using = app) =>
  callAs(using, forAccount, "/source-app/installs", { method: "POST", userId: "x", body: { code } });

const installsOf = async (forAccount = accountId) => {
  const res = await callAs(app, forAccount, "/source-app/installs", { userId: "x" });
  return InstallsResponse.parse(await res.json()).data.installs;
};

const webhook = async (body: SourceAppInstallationEvent, header?: string) => {
  const raw = JSON.stringify(body);
  const { env } = fakeBindings({ SOURCE_APP_WEBHOOK_SECRET: WEBHOOK_SECRET });
  const headers = new Headers({
    "content-type": "application/json",
    "x-source-event": "installation",
    "x-source-signature-256": header ?? (await sign(raw)),
  });
  return app.fetch(
    new Request("http://localhost/source-app/webhook", { method: "POST", headers, body: raw }),
    env,
    testExecutionContext,
  );
};

const uninstalled = (installId: string) => ({ action: "deleted", installation: { id: installId } });

beforeAll(async () => {
  test = await openTestDb();
  accountId = (await seedTenant(test, "acme")).tenantId;
  otherAccountId = (await seedTenant(test, "other")).tenantId;
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  await test.raw.delete(tenantSourceAppInstalls);
});

describe("POST /source-app/installs: the setup code ties an install to the admin's Account", () => {
  it("shows the install on the Account after the admin redeems the code", async () => {
    const res = await install(forge.install("inst-1"));
    expect([res.status, await installsOf()]).toEqual([201, [{ installId: "inst-1", uninstalledAt: null }]]);
  });

  it("refuses a code Source does not know", async () => {
    const res = await install("made-up-code");
    expect([res.status, await installsOf()]).toEqual([400, []]);
  });

  it("refuses a second Account for the same install and leaves the first Account's install", async () => {
    await install(forge.install("inst-2"));
    const res = await install(forge.install("inst-2"), otherAccountId);
    expect([res.status, await installsOf(), await installsOf(otherAccountId)]).toEqual([
      409,
      [{ installId: "inst-2", uninstalledAt: null }],
      [],
    ]);
  });

  it("keeps one row when the same Account redeems the install again", async () => {
    await install(forge.install("inst-3"));
    const res = await install(forge.install("inst-3"));
    expect([res.status, (await installsOf()).length]).toEqual([200, 1]);
  });

  it("shows an install as installed again when its Account redeems a new code after an uninstall", async () => {
    await install(forge.install("inst-3b"));
    await webhook(uninstalled("inst-3b"));

    const res = await install(forge.install("inst-3b"));

    expect([res.status, await installsOf()]).toEqual([200, [{ installId: "inst-3b", uninstalledAt: null }]]);
  });

  it("refuses a login without the Power to install", async () => {
    const res = await install(forge.install("inst-4"), accountId, memberApp);
    expect([res.status, await installsOf()]).toEqual([403, []]);
  });
});

describe("the Dashboard Power on the Source app routes (#1247)", () => {
  const holding = (held: string) =>
    tenantRouteApp(() => test, {
      sessionUserId: async () => "login",
      userHasPower: async (_c, _userId, _accountId, power) => power === held,
      sourceApp: () => forge.gateway,
    });
  const watcher = holding("company:summary:read");
  const member = holding("company:dashboard:read");

  it.each([
    ["GET", "/source-app/pulls/inst-9/acme/shop/1", undefined, 404],
    ["POST", "/source-app/pulls/inst-9/acme/shop/1/scan", undefined, 404],
    ["GET", "/source-app/installs", undefined, 200],
    ["GET", "/source-app/installs/inst-9/included-repos", undefined, 404],
    ["PUT", "/source-app/checks", { installId: "inst-9", repo: "acme/shop", runnerId: crypto.randomUUID() }, 404],
  ])("%s %s refuses a Watcher and answers a member", async (method, path, body, answered) => {
    const statusFor = async (using: typeof app) =>
      (await callAs(using, accountId, path, { method, userId: "x", body })).status;

    expect([await statusFor(watcher), await statusFor(member)]).toEqual([403, answered]);
  });
});

describe("POST /source-app/webhook: the signature is the only credential", () => {
  it.each([
    ["a signature made with another secret", () => sign(JSON.stringify(uninstalled("inst-5")), "other-secret")],
    ["no signature header", async () => ""],
    ["a header that is not a signature", async () => "garbage"],
  ])("refuses %s and leaves the install", async (_name, makeHeader) => {
    await install(forge.install("inst-5"));
    const res = await webhook(uninstalled("inst-5"), await makeHeader());
    expect([res.status, await installsOf()]).toEqual([400, [{ installId: "inst-5", uninstalledAt: null }]]);
  });

  it("shows an uninstall on the Account, and a repeated delivery changes nothing", async () => {
    await install(forge.install("inst-6"));
    const first = await webhook(uninstalled("inst-6"));
    const [shown] = await installsOf();
    const second = await webhook(uninstalled("inst-6"));
    const [again] = await installsOf();
    expect([first.status, second.status, shown.uninstalledAt === null, again.uninstalledAt]).toEqual([
      200,
      200,
      false,
      shown.uninstalledAt,
    ]);
  });

  it("answers 200 and changes nothing for an install it does not know", async () => {
    const res = await webhook(uninstalled("never-installed"));
    expect([res.status, await installsOf()]).toEqual([200, []]);
  });
});
