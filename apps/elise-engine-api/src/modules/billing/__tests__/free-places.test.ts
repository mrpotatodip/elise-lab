import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { authUser, ensureTenantRoles, findTenantRole, partyRoles } from "@repo/db-elise";
import {
  platformMasterPlans,
  platformRunnerDeviceLogins,
  tenantRunners,
  tenantSubscriptions,
  tenantTeamInvites,
} from "@repo/db-elise/schema";
import { TENANT_ADMIN_ROLE_KEY } from "@repo/contracts/elise";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { zipOf } from "#/__tests__/zip-fixture";
import { hashPairingCode } from "#/modules/runners/utils";
import { acceptInviteEffect } from "#/modules/team/queries";

let test: TestDb;

const app = tenantRouteApp(() => test, { sessionUserId: async (c) => `${c.req.header("x-account-id")}-admin` });

const FREE_ON = { FREE_PLAN: "true" };
const FREE_OFF = { FREE_PLAN: "false" };
const RUNNER_ID = "5d1f0c52-8a37-4f0e-9b6a-2c4d7e8f9a01";

const AnswerSchema = z.object({
  data: z.object({ id: z.string().optional() }).nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});

type Env = typeof FREE_ON;

type Body = Record<string, string | boolean | null>;

const send = async (tenantId: string, path: string, body?: Body, env: Env = FREE_ON, method = "POST") => {
  const res = await callAs(app, tenantId, path, { method, body, env });
  const answer = AnswerSchema.parse(await res.json());
  return { status: res.status, code: answer.error?.code ?? null, id: answer.data?.id ?? "" };
};

const subscribe = async (tenantId: string, planKey: string) => {
  const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, planKey));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: plan.id, status: "active", source: "grant" });
};

const account = async (slug: string, planKey?: string) => {
  const { tenantId, partyId } = await seedTenant(test, slug);
  await ensureTenantRoles(test.raw, tenantId);
  const role = await findTenantRole(test.raw, tenantId, TENANT_ADMIN_ROLE_KEY);
  if (!role) throw new Error("tenant_admin role missing");
  await test.raw
    .insert(authUser)
    .values({ id: `${tenantId}-admin`, name: "Ada Rossi", email: `${slug}@example.com`, partyId });
  await test.raw.insert(partyRoles).values({ partyId, tenantId, roleId: role.id, roleScope: "tenant" });
  if (planKey) await subscribe(tenantId, planKey);
  return tenantId;
};

const refusalOf = <A, E extends { _tag: string }>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.match({
        onSuccess: () => null,
        onFailure: (failure) => ("code" in failure ? failure.code : failure._tag),
      }),
    ),
  );

beforeAll(async () => {
  test = await openTestDb();
});

afterAll(async () => {
  await test.close();
});

const addRepo = (tenantId: string, name: string, env?: Env) =>
  send(tenantId, "/repos", { repo: `https://github.com/octocat/${name}` }, env);

const addUploadApp = (tenantId: string, name: string) => send(tenantId, "/repos", { provider: "upload", repo: name });

const removeRepo = (tenantId: string, repoId: string) =>
  send(tenantId, `/repos/${repoId}`, undefined, FREE_ON, "DELETE");

const startScan = (tenantId: string, name: string) =>
  send(tenantId, "/scans", { repo: `https://github.com/octocat/${name}`, runner_id: RUNNER_ID });

const REPO_FULL = { status: 409, code: "FREE_REPO_LIMIT" };

const fillRepos = async (tenantId: string, count: number) => {
  const added = [];
  for (let index = 0; index < count; index += 1) added.push(await addRepo(tenantId, `fill-${index}`));
  return added;
};

describe("Free holds 10 Repos", () => {
  it("takes the 10th Repo", async () => {
    const tenantId = await account("repo-tenth");

    expect((await fillRepos(tenantId, 10)).map((res) => res.status)).toEqual(Array(10).fill(200));
  });

  it.each([
    ["an 11th Repo", (tenantId: string) => addRepo(tenantId, "eleven")],
    ["an Upload app beside them", (tenantId: string) => addUploadApp(tenantId, "Billing")],
    ["a Scan of a new Repo", (tenantId: string) => startScan(tenantId, "three")],
  ])("refuses %s", async (name, eleventh) => {
    const tenantId = await account(`repo-${name.replaceAll(" ", "-")}`);
    await fillRepos(tenantId, 10);

    expect(await eleventh(tenantId)).toMatchObject(REPO_FULL);
  });

  it("counts an Upload app as one of the Repos", async () => {
    const tenantId = await account("zip-first");
    await addUploadApp(tenantId, "Billing");
    await fillRepos(tenantId, 9);

    expect(await addRepo(tenantId, "eleven")).toMatchObject(REPO_FULL);
  });

  it("scans the Repo it holds, and lets it be added again", async () => {
    const tenantId = await account("held");
    await addRepo(tenantId, "one");

    expect([(await addRepo(tenantId, "one")).status, (await startScan(tenantId, "one")).status]).toEqual([200, 201]);
  });

  it.each([
    ["restored", (tenantId: string, removed: string) => send(tenantId, `/repos/${removed}/restore`)],
    ["added again", (tenantId: string) => addRepo(tenantId, "fill-0")],
    ["scanned", (tenantId: string) => startScan(tenantId, "fill-0")],
  ])("frees the place of a removed Repo, which cannot be %s while another holds it", async (name, back) => {
    const tenantId = await account(`removed-${name.replaceAll(" ", "-")}`);
    const [first] = await fillRepos(tenantId, 10);
    await removeRepo(tenantId, first.id);

    expect((await addRepo(tenantId, "two")).status).toBe(200);
    expect(await back(tenantId, first.id)).toMatchObject(REPO_FULL);
  });

  it("lets only one of two adds at once take the last place", async () => {
    const tenantId = await account("repo-race");
    await fillRepos(tenantId, 9);

    const answers = await Promise.all([addRepo(tenantId, "left"), addRepo(tenantId, "right")]);

    expect(answers.map((res) => res.status).toSorted()).toEqual([200, 409]);
  });

  it.each([
    ["a paying Account", "solo", FREE_ON],
    ["an Account with the switch off", undefined, FREE_OFF],
  ] as const)("lets %s add a second Repo", async (_name, planKey, env) => {
    const tenantId = await account(`repos-${env.FREE_PLAN}`, planKey);
    await addRepo(tenantId, "one", env);

    expect((await addRepo(tenantId, "two", env)).status).toBe(200);
  });
});

const addRunner = (tenantId: string, env?: Env) => send(tenantId, "/runners", { name: "Build box" }, env);

const removeRunner = (tenantId: string, runnerId: string) =>
  send(tenantId, `/runners/${runnerId}`, undefined, FREE_ON, "DELETE");

const approveLogin = async (tenantId: string, runScans = true) => {
  const userCode = crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
  await test.raw.insert(platformRunnerDeviceLogins).values({
    userCodeHash: await hashPairingCode(userCode),
    deviceCodeHash: crypto.randomUUID(),
    suggestedName: "laptop",
    os: "linux",
    cpu: "x64",
    runnerVersion: "0.1.0",
    requestIp: "203.0.113.7",
    expiresAt: new Date(Date.now() + 60_000),
  });
  const body = { userCode, name: "Laptop", runScans, cliScope: runScans ? null : "read" };
  return send(tenantId, "/runners/login/approve", body);
};

const RUNNER_FULL = { status: 409, code: "FREE_RUNNER_LIMIT" };

const fillRunners = async (tenantId: string, count: number) => {
  const added = [];
  for (let index = 0; index < count; index += 1) added.push(await addRunner(tenantId));
  return added;
};

describe("Free holds 10 Runners", () => {
  it("takes the 10th Runner", async () => {
    const tenantId = await account("runner-tenth");

    expect((await fillRunners(tenantId, 10)).map((res) => res.status)).toEqual(Array(10).fill(201));
  });

  it.each([
    ["an 11th pairing code", (tenantId: string) => addRunner(tenantId)],
    ["a login from a computer", (tenantId: string) => approveLogin(tenantId)],
  ])("refuses %s", async (name, eleventh) => {
    const tenantId = await account(`runner-${name.replaceAll(" ", "-")}`);
    await fillRunners(tenantId, 10);

    expect(await eleventh(tenantId)).toMatchObject(RUNNER_FULL);
  });

  it("refuses a pairing code after a computer logged in as the 10th Runner", async () => {
    const tenantId = await account("logged-in");
    await fillRunners(tenantId, 9);
    expect((await approveLogin(tenantId)).status).toBe(200);

    expect(await addRunner(tenantId)).toMatchObject(RUNNER_FULL);
  });

  it("lets a person log the CLI in without a Runner place", async () => {
    const tenantId = await account("cli-only");
    await fillRunners(tenantId, 10);

    expect((await approveLogin(tenantId, false)).status).toBe(200);
  });

  it("frees the place of a removed Runner", async () => {
    const tenantId = await account("replaced");
    const [first] = await fillRunners(tenantId, 10);
    expect((await removeRunner(tenantId, first.id)).status).toBe(200);

    expect((await addRunner(tenantId)).status).toBe(201);
  });

  it("frees the place of a pairing code nobody used in time", async () => {
    const tenantId = await account("expired-code");
    await fillRunners(tenantId, 10);
    await test.raw
      .update(tenantRunners)
      .set({ pairingExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(tenantRunners.tenantId, tenantId));

    expect((await addRunner(tenantId)).status).toBe(201);
  });

  it("lets only one of two adds at once take the last place", async () => {
    const tenantId = await account("runner-race");
    await fillRunners(tenantId, 9);

    const answers = await Promise.all([addRunner(tenantId), addRunner(tenantId)]);

    expect(answers.map((res) => res.status).toSorted()).toEqual([201, 409]);
  });

  it.each([
    ["a paying Account", "solo", FREE_ON],
    ["an Account with the switch off", undefined, FREE_OFF],
  ] as const)("lets %s add a second Runner", async (_name, planKey, env) => {
    const tenantId = await account(`runners-${env.FREE_PLAN}`, planKey);
    await addRunner(tenantId, env);

    expect((await addRunner(tenantId, env)).status).toBe(201);
  });
});

const newUploadApp = async (tenantId: string, env?: Env) =>
  (await send(tenantId, "/repos", { provider: "upload", repo: "Billing" }, env)).id;

const upload = async (tenantId: string, appId: string, env: Env = FREE_ON) => {
  const { env: bindings } = fakeBindings(env);
  const res = await app.fetch(
    new Request(`http://localhost/repos/${appId}/archives?label=app.zip`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_TOKEN}`,
        "x-account-id": tenantId,
        "content-type": "application/zip",
      },
      body: zipOf([{ name: "src/index.ts", text: "export {};" }]),
    }),
    bindings,
    testExecutionContext,
  );
  const answer = AnswerSchema.parse(await res.json());
  return { status: res.status, code: answer.error?.code ?? null, id: answer.data?.id ?? "" };
};

const threeZips = async (tenantId: string, appId: string, env?: Env) => [
  await upload(tenantId, appId, env),
  await upload(tenantId, appId, env),
  await upload(tenantId, appId, env),
];

describe("Free holds 3 saved zips", () => {
  it("refuses the 4th, and takes it once one is removed", async () => {
    const tenantId = await account("zips");
    const appId = await newUploadApp(tenantId);
    const [first, ...rest] = await threeZips(tenantId, appId);

    expect([first, ...rest].map((res) => res.status)).toEqual([201, 201, 201]);
    expect(await upload(tenantId, appId)).toMatchObject({ status: 409, code: "FREE_ZIP_LIMIT" });

    await send(tenantId, `/repos/${appId}/archives/${first.id}`, undefined, FREE_ON, "DELETE");
    expect((await upload(tenantId, appId)).status).toBe(201);
  });

  it.each([
    ["a paying Account", "solo", FREE_ON],
    ["an Account with the switch off", undefined, FREE_OFF],
  ] as const)("lets %s save a 4th", async (_name, planKey, env) => {
    const tenantId = await account(`zips-${env.FREE_PLAN}`, planKey);
    const appId = await newUploadApp(tenantId, env);
    await threeZips(tenantId, appId, env);

    expect((await upload(tenantId, appId, env)).status).toBe(201);
  });
});

describe("Free holds 1 person", () => {
  const invite = (tenantId: string, env?: Env) =>
    send(tenantId, "/team/invites", { email: "grace@example.com", role: "workspace_member" }, env);

  it("takes no invite", async () => {
    const tenantId = await account("alone");

    expect(await invite(tenantId)).toMatchObject({ status: 409, code: "FREE_MEMBER_LIMIT" });
  });

  it.each([
    ["a paying Account", "solo", FREE_ON],
    ["an Account with the switch off", undefined, FREE_OFF],
  ] as const)("lets %s invite", async (_name, planKey, env) => {
    const tenantId = await account(`inviting-${env.FREE_PLAN}`, planKey);

    expect((await invite(tenantId, env)).status).toBe(201);
  });

  it("lets nobody join on an invite sent before the Account was on Free", async () => {
    const tenantId = await account("lapsing", "solo");
    await invite(tenantId);
    await test.raw
      .update(tenantSubscriptions)
      .set({ status: "canceled" })
      .where(eq(tenantSubscriptions.tenantId, tenantId));
    const [sent] = await test.raw.select().from(tenantTeamInvites).where(eq(tenantTeamInvites.tenantId, tenantId));

    const refusal = await refusalOf(
      acceptInviteEffect(test.pool, {
        env: FREE_ON,
        tokenHash: sent.tokenHash,
        now: new Date(),
        signedInUserId: undefined,
        newLogin: { firstName: "Grace", lastName: "Hopper", passwordHash: "hash" },
      }),
    );

    expect(refusal).toBe("FREE_MEMBER_LIMIT");
  });
});
