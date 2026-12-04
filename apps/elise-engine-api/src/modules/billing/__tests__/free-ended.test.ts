import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { authUser, ensureTenantRoles, findTenantRole, parties, partyPersons, partyRoles } from "@repo/db-elise";
import {
  partyMasterTypes,
  platformFreeSettings,
  platformMasterPlans,
  scanRepos,
  tenantRunners,
  tenantSubscriptions,
} from "@repo/db-elise/schema";
import { ACCESS_ROLE_GRANTS, hasAccessPower, TENANT_ADMIN_ROLE_KEY } from "@repo/contracts/elise";
import { openTestDb, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";

let test: TestDb;

const app = tenantRouteApp(() => test, {
  sessionUserId: async (c) => c.req.header("x-account-id")?.concat("-", c.env.SCAN_API_TOKEN),
  userHasPower: async (_c, userId, _accountId, power) =>
    hasAccessPower(ACCESS_ROLE_GRANTS[userId.endsWith("-member") ? "workspace_member" : "tenant_admin"], power),
});

type Person = "admin" | "member";

const asPerson = (person: Person) => ({ FREE_PLAN: "true", SCAN_API_TOKEN: person });

const AnswerSchema = z.object({
  data: z
    .object({
      free: z.object({ keep: z.record(z.string(), z.string().nullable()).optional() }).optional(),
    })
    .nullish(),
  error: z.object({ code: z.string() }).nullable(),
});

const call = async (
  tenantId: string,
  path: string,
  { person = "admin", method, body }: { person?: Person; method?: string; body?: Record<string, string> } = {},
) => {
  const res = await callAs(app, tenantId, path, { method, body, env: asPerson(person) });
  const answer = AnswerSchema.parse(await res.json());
  return { status: res.status, code: answer.error?.code ?? null, free: answer.data?.free };
};

const addPerson = async (tenantId: string, person: Person, roleKey: string, partyId: string) => {
  const role = await findTenantRole(test.raw, tenantId, roleKey);
  if (!role) throw new Error(`${roleKey} role missing`);
  const id = `${tenantId}-${person}`;
  await test.raw.insert(authUser).values({ id, name: person, email: `${id}@example.com`, partyId });
  await test.raw.insert(partyRoles).values({ partyId, tenantId, roleId: role.id, roleScope: "tenant" });
};

const newParty = async () => {
  const [type] = await test.raw.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
  const [party] = await test.raw.insert(parties).values({ masterTypeId: type.id }).returning();
  await test.raw.insert(partyPersons).values({ partyId: party.id, firstName: "Grace", lastName: "Hopper" });
  return party.id;
};

const urlOf = (name: string) => `https://github.com/octocat/${name}`;

const addRunner = async (tenantId: string, partyId: string, name: string, connected = true) => {
  const [runner] = await test.raw
    .insert(tenantRunners)
    .values({
      tenantId,
      name,
      createdBy: partyId,
      ...(connected
        ? { tokenHash: `${tenantId}-${name}` }
        : { pairingCodeHash: `${tenantId}-${name}`, pairingExpiresAt: new Date(Date.now() + 60_000) }),
    })
    .returning();
  return runner.id;
};

const endedAccount = async (slug: string, repoNames = ["one", "two"], runnerNames = ["mac", "box"]) => {
  const { tenantId, partyId } = await seedTenant(test, slug);
  await ensureTenantRoles(test.raw, tenantId);
  await addPerson(tenantId, "admin", TENANT_ADMIN_ROLE_KEY, partyId);
  await addPerson(tenantId, "member", "workspace_member", await newParty());
  const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "runner"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: plan.id, status: "canceled", source: "grant" });
  const repos: string[] = [];
  for (const name of repoNames) {
    await seedRepo(test, tenantId, urlOf(name));
    const [repo] = await test.raw
      .select({ id: scanRepos.id })
      .from(scanRepos)
      .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.canonical, `octocat/${name}`)));
    repos.push(repo.id);
  }
  const runners: string[] = [];
  for (const name of runnerNames) runners.push(await addRunner(tenantId, partyId, name));
  return { tenantId, partyId, repos, runners };
};

const start = (tenantId: string, repo: string, runnerId: string, person?: Person) =>
  call(tenantId, "/scans", { person, method: "POST", body: { repo: urlOf(repo), runner_id: runnerId } });

const pick = (tenantId: string, body: Record<string, string>, person?: Person) =>
  call(tenantId, "/usage/plan/free-selection", { person, method: "PUT", body });

const keepOf = async (tenantId: string, path = "/usage/plan") => (await call(tenantId, path)).free?.keep;

const outcome = ({ status, code }: { status: number; code: string | null }) => [status, code];

beforeAll(async () => {
  test = await openTestDb();
});

afterAll(async () => {
  await test.close();
});

describe("an Account whose paid plan ended starts Scans on the picked Repo and Runner", () => {
  it.each(["/usage/plan", "/usage/credit"])("asks for the missing pick on %s", async (path) => {
    const { tenantId } = await endedAccount(`asked${path.replaceAll("/", "-")}`);

    expect(await keepOf(tenantId, path)).toEqual({ repoId: null, runnerId: null });
  });

  it("starts no Scan before the pick", async () => {
    const { tenantId, runners } = await endedAccount("unpicked");

    expect(outcome(await start(tenantId, "one", runners[0]))).toEqual([409, "FREE_PICK_NEEDED"]);
  });

  it("starts a Scan on what the admin picked, and shows the pick", async () => {
    const { tenantId, repos, runners } = await endedAccount("picked");

    expect((await pick(tenantId, { repoId: repos[1], runnerId: runners[1] })).status).toBe(200);

    expect(await keepOf(tenantId)).toEqual({ repoId: repos[1], runnerId: runners[1] });
    expect(outcome(await start(tenantId, "two", runners[1]))).toEqual([201, null]);
  });

  it.each([
    ["another Repo", "one", 1],
    ["another Runner", "two", 0],
    ["a Runner paired after the plan ended", "two", 2],
  ])("refuses %s", async (name, repo, runner) => {
    const account = await endedAccount(name.replaceAll(" ", "-"), ["one", "two"], ["mac", "box", "late"]);
    await pick(account.tenantId, { repoId: account.repos[1], runnerId: account.runners[1] });

    const res = await start(account.tenantId, repo, account.runners[runner]);

    expect(outcome(res)).toEqual([409, "FREE_NOT_PICKED"]);
  });

  it("asks only for what is over the limit", async () => {
    const { tenantId, partyId, runners } = await endedAccount("one-runner", ["one", "two"], ["mac"]);
    await addRunner(tenantId, partyId, "waiting", false);

    expect(await keepOf(tenantId)).toEqual({ repoId: null });
    expect(outcome(await start(tenantId, "one", runners[0]))).toEqual([409, "FREE_PICK_NEEDED"]);
  });

  it("asks for nothing when the Account holds 1 of each", async () => {
    const { tenantId, runners } = await endedAccount("small", ["one"], ["mac"]);

    expect(await keepOf(tenantId)).toBeUndefined();
    expect(outcome(await start(tenantId, "one", runners[0]))).toEqual([201, null]);
  });

  it("asks again once the picked Repo is removed", async () => {
    const { tenantId, repos } = await endedAccount("repicked", ["one", "two", "three"], ["mac"]);
    await pick(tenantId, { repoId: repos[0] });

    await call(tenantId, `/repos/${repos[0]}`, { method: "DELETE" });

    expect(await keepOf(tenantId)).toEqual({ repoId: null });
  });

  it("takes no pick of another Account's Repo or Runner", async () => {
    const mine = await endedAccount("mine");
    const theirs = await endedAccount("theirs");

    const answers = [
      await pick(mine.tenantId, { repoId: theirs.repos[0] }),
      await pick(mine.tenantId, { runnerId: theirs.runners[0] }),
    ];

    expect(answers.map((res) => res.status)).toEqual([404, 404]);
    expect(await keepOf(mine.tenantId)).toEqual({ repoId: null, runnerId: null });
  });
});

describe("only admins start Scans on Free", () => {
  it.each([
    ["start a Scan", (tenantId: string, runnerId: string) => start(tenantId, "one", runnerId, "member")],
    [
      "resume a Scan",
      (tenantId: string) => call(tenantId, "/scans/nothing/resume", { person: "member", method: "POST" }),
    ],
  ])("a member cannot %s", async (name, act) => {
    const { tenantId, runners } = await endedAccount(name.replaceAll(" ", "-"), ["one"], ["mac"]);

    expect(outcome(await act(tenantId, runners[0]))).toEqual([403, "FREE_ADMIN_ONLY"]);
  });

  it("a member cannot pick", async () => {
    const { tenantId, repos } = await endedAccount("member-pick");

    expect((await pick(tenantId, { repoId: repos[0] }, "member")).status).toBe(403);
  });
});

type Change = (tenantId: string) => PromiseLike<object>;

const subscriptionOf = (tenantId: string) => eq(tenantSubscriptions.tenantId, tenantId);

describe("the limits of the paid plan", () => {
  it.each<[string, Change]>([
    ["paying again", (id) => test.raw.update(tenantSubscriptions).set({ status: "active" }).where(subscriptionOf(id))],
    [
      "a cancelled Subscription that still has paid time",
      (id) =>
        test.raw
          .update(tenantSubscriptions)
          .set({ status: "active", cancelAtPeriodEnd: true })
          .where(subscriptionOf(id)),
    ],
  ])("hold with %s", async (name, change) => {
    const { tenantId, runners } = await endedAccount(name.replaceAll(" ", "-"));
    await change(tenantId);

    expect(await keepOf(tenantId)).toBeUndefined();
    expect(outcome(await start(tenantId, "two", runners[1], "member"))).toEqual([201, null]);
  });

  it("end when the operator removes a grant", async () => {
    const { tenantId, runners } = await endedAccount("ungranted");
    await test.raw.delete(tenantSubscriptions).where(subscriptionOf(tenantId));

    expect(outcome(await start(tenantId, "one", runners[0]))).toEqual([409, "FREE_PICK_NEEDED"]);
  });
});

describe("while new Free Accounts are paused", () => {
  it("an Account whose paid plan ended before its first Scan stays on Free", async () => {
    const { tenantId, runners } = await endedAccount("never-scanned", ["one"], ["mac"]);
    await test.raw.update(platformFreeSettings).set({ paused: true });

    const res = await start(tenantId, "one", runners[0]);
    await test.raw.update(platformFreeSettings).set({ paused: false });

    expect(outcome(res)).toEqual([201, null]);
  });
});
