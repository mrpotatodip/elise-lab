import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { scanRepos } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp, type TenantRouteApp } from "#/__tests__/tenant-route-harness";
import { addRepoEffect } from "#/modules/repos/queries";
import { AddRepoBodySchema } from "#/modules/repos/schemas";
import { repoPlacesOf } from "#/modules/scan-ledger";
import { displayRepoUrlOf, repoIdentityOf } from "#/modules/scan-ledger/utils";
import { SOURCE_PROVIDER_IDS, type SourceProviderId } from "#/providers/registry";

type Provider = SourceProviderId;
type Repo = { provider: Provider; host: string[]; parts: string[] };
type Spelling = { shout: boolean; git: boolean; tail: "none" | "slash" | "view" };
type BadKind =
  | "http"
  | "userinfo"
  | "port"
  | "otherProvider"
  | "emptyPart"
  | "onePart"
  | "tooManyParts"
  | "dotPart"
  | "query"
  | "fragment"
  | "space"
  | "empty"
  | "slash"
  | "leadingSpace"
  | "trailingSpace"
  | "tooLong";
type Bad = { provider: Provider; pick: number };
type History = { repos: Repo[]; spellings: Spelling[]; bads: Bad[] };
type Answer = { good: { accepted: boolean; key: string; backAccepted: boolean; backKey: string }[]; bad: boolean[] };

const ALNUM = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
const LOWER_ALNUM = [..."abcdefghijklmnopqrstuvwxyz0123456789"];
const REST = [...ALNUM, "_", ".", "-"];
const NAME_REST = [...ALNUM, "_", ".", "-", " "];

const startsAlnum = (text: string) => ALNUM.includes(text.charAt(0));
const part = fc
  .string({ unit: fc.constantFrom(...REST), minLength: 1, maxLength: 12 })
  .filter((text) => startsAlnum(text) && !/\.git$/i.test(text));
const githubPart = fc
  .string({ unit: fc.constantFrom(...REST), minLength: 1, maxLength: 12 })
  .filter(
    (text) => (startsAlnum(text) || (text.startsWith(".") && startsAlnum(text.slice(1)))) && !/\.git$/i.test(text),
  );
const label = fc.string({ unit: fc.constantFrom(...LOWER_ALNUM), minLength: 1, maxLength: 63 });
const appName = fc
  .string({ unit: fc.constantFrom(...NAME_REST), minLength: 1, maxLength: 80 })
  .filter((text) => startsAlnum(text) && !text.endsWith(" "));
const NO_HOST = fc.array(label, { maxLength: 0 });

const repoArb: fc.Arbitrary<Repo> = fc.oneof(
  fc.record({
    provider: fc.constant<Provider>("github"),
    host: NO_HOST,
    parts: fc.array(githubPart, { minLength: 2, maxLength: 2 }),
  }),
  fc.record({
    provider: fc.constant<Provider>("gitlab"),
    host: NO_HOST,
    parts: fc.array(part, { minLength: 2, maxLength: 20 }),
  }),
  fc.record({
    provider: fc.constant<Provider>("gitlab-sh"),
    host: fc
      .array(label, { minLength: 2, maxLength: 3 })
      .filter((labels) => !["github.com", "gitlab.com"].includes(labels.join("."))),
    parts: fc.array(part, { minLength: 2, maxLength: 20 }),
  }),
  fc.record({
    provider: fc.constant<Provider>("upload"),
    host: NO_HOST,
    parts: fc.array(appName, { minLength: 1, maxLength: 1 }),
  }),
);

const spellingArb: fc.Arbitrary<Spelling> = fc.record({
  shout: fc.boolean(),
  git: fc.boolean(),
  tail: fc.constantFrom("none", "slash", "view"),
});

const GIT_KINDS: BadKind[] = [
  "http",
  "userinfo",
  "port",
  "otherProvider",
  "emptyPart",
  "onePart",
  "tooManyParts",
  "query",
  "fragment",
  "space",
];
const BAD_KINDS = {
  github: GIT_KINDS,
  gitlab: [...GIT_KINDS, "dotPart"],
  "gitlab-sh": [...GIT_KINDS, "dotPart"],
  upload: ["empty", "slash", "leadingSpace", "trailingSpace", "tooLong", "dotPart"],
} satisfies Record<Provider, BadKind[]>;
const badArb: fc.Arbitrary<Bad> = fc.record({
  provider: fc.constantFrom<Provider>("github", "gitlab", "gitlab-sh", "upload"),
  pick: fc.nat({ max: 20 }),
});

const arbitrary: fc.Arbitrary<History> = fc.record({
  repos: fc.array(repoArb, { maxLength: 5 }),
  spellings: fc.array(spellingArb, { minLength: 1, maxLength: 3 }),
  bads: fc.array(badArb, { maxLength: 40 }),
});

const gh = (...parts: string[]): Repo => ({ provider: "github", host: [], parts });
const gl = (...parts: string[]): Repo => ({ provider: "gitlab", host: [], parts });
const sh = (host: string, ...parts: string[]): Repo => ({ provider: "gitlab-sh", host: host.split("."), parts });
const up = (name: string): Repo => ({ provider: "upload", host: [], parts: [name] });
const plain: Spelling = { shout: false, git: false, tail: "none" };
const good = (repos: Repo[], spellings: Spelling[] = [plain]): History => ({ repos, spellings, bads: [] });
const ONE_OF_EACH: Spelling[] = [
  plain,
  { shout: true, git: true, tail: "slash" },
  { shout: false, git: true, tail: "view" },
];

const addressOf = ({ provider, host, parts }: Repo, { shout, git, tail }: Spelling): string => {
  const cased = (text: string) => (shout ? text.toUpperCase() : text);
  if (provider === "upload") return cased(parts[0]);
  const path = parts.map(cased).join("/");
  if (provider === "github") return `https://github.com/${path}${git ? ".git" : ""}${tail === "slash" ? "/" : ""}`;
  const where = provider === "gitlab" ? "gitlab.com" : host.map(cased).join(".");
  const suffix = git ? (shout ? ".GIT" : ".git") : "";
  return `https://${where}/${path}${suffix}${tail === "slash" ? "/" : ""}${tail === "view" ? "/-/tree/main" : ""}`;
};

const RouteAnswerSchema = z.object({ data: z.object({ id: z.string() }).nullable() });

const BASE = {
  github: ["o", "n"],
  gitlab: ["g", "n"],
  "gitlab-sh": ["g", "n"],
  upload: ["app"],
} satisfies Record<Provider, string[]>;

const at = (where: string, path: string) => `https://${where}/${path}`;

const badUploadName = (kind: BadKind): string => {
  switch (kind) {
    case "slash":
      return "a/b";
    case "leadingSpace":
      return " app";
    case "trailingSpace":
      return "app ";
    case "tooLong":
      return "a".repeat(81);
    case "dotPart":
      return "..";
    default:
      return "";
  }
};

const badAddressOf = ({ provider, pick }: Bad): string => {
  const kinds: BadKind[] = BAD_KINDS[provider];
  const kind = kinds[pick % kinds.length];
  if (provider === "upload") return badUploadName(kind);
  const host = { github: "github.com", gitlab: "gitlab.com", "gitlab-sh": "git.example.com" }[provider];
  const parts = BASE[provider];
  const path = parts.join("/");
  switch (kind) {
    case "http":
      return `http://${host}/${path}`;
    case "userinfo":
      return `https://u@${host}/${path}`;
    case "port":
      return `https://${host}:8080/${path}`;
    case "otherProvider":
      return at(provider === "github" ? "gitlab.com" : "github.com", path);
    case "emptyPart":
      return at(host, `${parts[0]}//${parts[1]}`);
    case "onePart":
      return at(host, parts[0]);
    case "tooManyParts":
      return at(host, Array.from({ length: provider === "github" ? 3 : 21 }, (_, k) => `p${k}`).join("/"));
    case "dotPart":
      return at(host, `${parts[0]}/../${parts[1]}`);
    case "query":
      return `${at(host, path)}?x=1`;
    case "fragment":
      return `${at(host, path)}#x`;
    default:
      return `${at(host, path)} x`;
  }
};

const accepts = (provider: Provider, address: string): boolean => {
  try {
    return AddRepoBodySchema.safeParse({ provider, repo: address }).success;
  } catch {
    return true;
  }
};

const shownBack = (address: string, provider: Provider): string => {
  try {
    return displayRepoUrlOf(address, provider);
  } catch {
    return "";
  }
};

const observed = (provider: Provider, address: string) => {
  const accepted = accepts(provider, address);
  if (!accepted) return { accepted, key: "" };
  try {
    const identity = repoIdentityOf(address, provider);
    return { accepted, key: [identity.provider, identity.host ?? "", identity.canonical].join("|") };
  } catch {
    return { accepted, key: "throws" };
  }
};

const keyOf = ({ provider, host, parts }: Repo): string => {
  const where = { github: "github.com", gitlab: "gitlab.com", "gitlab-sh": host.join("."), upload: "" }[provider];
  return `${provider}|${where.toLowerCase()}|${parts.join("/").toLowerCase()}`;
};

oracleProperty<History, Answer>({
  id: "repo-identity",
  law: {
    statement:
      "Every accepted spelling of one repository (another case, a trailing .git, a trailing slash, a GitLab branch view) gives the same provider, host and path, lowercase. The address shown back is accepted and gives the same identity. The same path under another provider or host is another Repo. An address with a wrong scheme, a user, a port, another provider's host, an empty or missing part, too many parts, a . or .. part (GitLab and upload), a query, a fragment or a space is refused.",
    authority:
      "docs/adr/0008-git-providers.md: The providers, The git providers, upload; apps/elise-engine-api/GLOSSARY.md: Repo, Provider; packages/contracts/src/elise/constants.ts: the comments above the address patterns",
    limits:
      "GitLab paths of 2 to 20 parts, upload names of 1 to 80 characters. Does not cover a GitHub branch view, a GitHub host in capitals, a repo name ending in .git, the GitHub dot parts, empty GitHub names and GitHub .GIT: no source settles them (the known cases at the end of the file). Reads only whether an address is accepted and its identity.",
  },
  owns: [
    "src/providers/github/github-provider.ts#githubProvider",
    "src/providers/gitlab/gitlab-provider.ts#gitlabProvider",
    "src/providers/gitlab-sh/gitlab-sh-provider.ts#gitlabShProvider",
    "src/providers/upload/upload-provider.ts#uploadProvider",
    "src/providers/github/github-provider.ts#host",
    "src/providers/github/github-provider.ts#canonical",
    "src/providers/github/github-provider.ts#display",
    "src/providers/gitlab/gitlab-provider.ts#host",
    "src/providers/gitlab/gitlab-provider.ts#canonical",
    "src/providers/gitlab/gitlab-provider.ts#display",
    "src/providers/gitlab-sh/gitlab-sh-provider.ts#host",
    "src/providers/gitlab-sh/gitlab-sh-provider.ts#canonical",
    "src/providers/gitlab-sh/gitlab-sh-provider.ts#display",
    "src/providers/upload/upload-provider.ts#host",
    "src/providers/upload/upload-provider.ts#canonical",
    "src/providers/upload/upload-provider.ts#display",
    "src/modules/scan-ledger/utils/canonical-repo.ts#repoIdentityOf",
    "src/modules/scan-ledger/utils/canonical-repo.ts#displayRepoUrlOf",
    "src/modules/scans/schemas/repo-address-schema.ts#checkRepoAddress",
  ],
  histories: {
    arbitrary,
    runs: 300,
    fixedSeeds: [1],
    fixed: [
      { name: "github in every spelling", history: good([gh("Octo", "Hello-World")], ONE_OF_EACH) },
      { name: "github repo named .github", history: good([gh("o", ".github")], ONE_OF_EACH) },
      { name: "gitlab nested in every spelling", history: good([gl("Acme", "Sub", "App")], ONE_OF_EACH) },
      {
        name: "gitlab at 20 parts",
        history: good([gl(...Array.from({ length: 20 }, (_, k) => `p${k}`))], ONE_OF_EACH),
      },
      { name: "gitlab-sh host in capitals", history: good([sh("git.example.com", "g", "n")], ONE_OF_EACH) },
      { name: "gitlab-sh host label of 63", history: good([sh(`${"a".repeat(63)}.io`, "g", "n")]) },
      { name: "upload name with a space", history: good([up("My App 2")], ONE_OF_EACH) },
      { name: "upload name of 80", history: good([up("a".repeat(80))]) },
      {
        name: "one path under every provider and host",
        history: good(
          [gh("o", "n"), gl("o", "n"), sh("git.example.com", "o", "n"), sh("git.other.org", "o", "n"), up("n")],
          ONE_OF_EACH,
        ),
      },
      {
        name: "every refused address",
        history: {
          repos: [],
          spellings: [plain],
          bads: SOURCE_PROVIDER_IDS.flatMap((provider) => BAD_KINDS[provider].map((_, pick) => ({ provider, pick }))),
        },
      },
    ],
  },
  model: ({ repos, spellings, bads }) => ({
    good: repos.flatMap((repo) =>
      spellings.map(() => ({ accepted: true, key: keyOf(repo), backAccepted: true, backKey: keyOf(repo) })),
    ),
    bad: bads.map(() => false),
  }),
  driver: ({ repos, spellings, bads }, observe) => {
    observe("answer", {
      good: repos.flatMap((repo) =>
        spellings.map((spelling) => {
          const address = addressOf(repo, spelling);
          const first = observed(repo.provider, address);
          const back = observed(repo.provider, shownBack(address, repo.provider));
          return { accepted: first.accepted, key: first.key, backAccepted: back.accepted, backKey: back.key };
        }),
      ),
      bad: bads.map((bad) => accepts(bad.provider, badAddressOf(bad))),
    });
  },
  check: (_, seen, expected) =>
    differs("answer", "the address means the expected Repo", seen[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: "a lost provider is rejected",
      law: "the address means the expected Repo",
      history: { fixed: "one path under every provider and host" },
      corrupt: (trace) =>
        trace.map((seen) => ({
          ...seen,
          value: { good: [], bad: [] },
        })),
    },
    {
      name: "a refused address turned into an accepted one is rejected",
      law: "the address means the expected Repo",
      history: { fixed: "every refused address" },
      corrupt: (trace) => trace.map((seen) => ({ ...seen, value: { good: [], bad: [true] } })),
    },
  ],
});

const KNOWN_CASES = [
  {
    name: "github o/.git is accepted with an empty name, and the address shown back is refused",
    provider: "github",
    address: "https://github.com/o/.git",
    first: { accepted: true, key: "github|github.com|o/" },
    back: { accepted: false, key: "" },
  },
  {
    name: "github o/n.GIT is the path o/n.git, not o/n",
    provider: "github",
    address: "https://github.com/o/n.GIT",
    first: { accepted: true, key: "github|github.com|o/n.git" },
    back: { accepted: true, key: "github|github.com|o/n.git" },
  },
  {
    name: "github o/n.git.git is o/n.git, and the address shown back is o/n",
    provider: "github",
    address: "https://github.com/o/n.git.git",
    first: { accepted: true, key: "github|github.com|o/n.git" },
    back: { accepted: true, key: "github|github.com|o/n" },
  },
  {
    name: "github o/.. is accepted with .. as the name",
    provider: "github",
    address: "https://github.com/o/..",
    first: { accepted: true, key: "github|github.com|o/.." },
    back: { accepted: true, key: "github|github.com|o/.." },
  },
  {
    name: "github ./n is accepted with . as the owner",
    provider: "github",
    address: "https://github.com/./n",
    first: { accepted: true, key: "github|github.com|./n" },
    back: { accepted: true, key: "github|github.com|./n" },
  },
  {
    name: "gitlab g/n.git.git is g/n.git, and the address shown back is g/n",
    provider: "gitlab",
    address: "https://gitlab.com/g/n.git.git",
    first: { accepted: true, key: "gitlab|gitlab.com|g/n.git" },
    back: { accepted: true, key: "gitlab|gitlab.com|g/n" },
  },
  {
    name: "gitlab-sh g/n.git.git is g/n.git, and the address shown back is g/n",
    provider: "gitlab-sh",
    address: "https://git.example.com/g/n.git.git",
    first: { accepted: true, key: "gitlab-sh|git.example.com|g/n.git" },
    back: { accepted: true, key: "gitlab-sh|git.example.com|g/n" },
  },
  {
    name: "undecided: a github host in capitals is refused",
    provider: "github",
    address: "https://GitHub.com/o/n",
    first: { accepted: false, key: "" },
    back: { accepted: false, key: "" },
  },
  {
    name: "undecided: a github branch view is refused",
    provider: "github",
    address: "https://github.com/o/n/tree/main",
    first: { accepted: false, key: "" },
    back: { accepted: false, key: "" },
  },
] satisfies {
  name: string;
  provider: Provider;
  address: string;
  first: ReturnType<typeof observed>;
  back: ReturnType<typeof observed>;
}[];

describe("known cases, kept as they are today (#739): when one is fixed its line changes with the fix", () => {
  it.each(KNOWN_CASES)("$name", ({ provider, address, first, back }) => {
    const shown = first.accepted ? displayRepoUrlOf(address, provider) : "";
    expect({ first: observed(provider, address), back: observed(provider, shown) }).toEqual({ first, back });
  });
});

describe("a Repo stored through POST /repos", () => {
  let test: TestDb;
  let tenantId: string;

  beforeAll(async () => {
    test = await openTestDb();
    tenantId = (await seedTenant(test, "acme")).tenantId;
  });

  afterAll(async () => {
    await test.close();
  });

  const add = (provider: Provider, repo: string) => {
    const body = AddRepoBodySchema.parse({ provider, repo });
    return Effect.runPromise(addRepoEffect(test.pool, tenantId, body.repo, [], body.provider, repoPlacesOf(false)));
  };

  it("keeps one row for every spelling of one repository, and one row for each provider and host", async () => {
    const ids = [
      await add("github", "https://github.com/Octo/Hello"),
      await add("github", "https://github.com/octo/hello.git/"),
      await add("github", "https://github.com/OCTO/HELLO/"),
      await add("gitlab", "https://gitlab.com/Octo/Hello/-/tree/main"),
      await add("gitlab", "https://GitLab.com/octo/hello.GIT"),
      await add("gitlab-sh", "https://git.example.com/octo/hello"),
      await add("gitlab-sh", "https://git.other.org/octo/hello"),
      await add("upload", "Hello"),
      await add("upload", "hello"),
    ];

    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(ids[3]).toBe(ids[4]);
    expect(new Set([ids[0], ids[3], ids[5], ids[6], ids[7]]).size).toBe(5);
    const rows = await test.raw.select().from(scanRepos).where(eq(scanRepos.tenantId, tenantId));
    expect(rows).toHaveLength(5);
  });

  it("stores o/n.git.git twice when its address is shown back and pasted again", async () => {
    const first = await add("github", "https://github.com/o/n.git.git");
    const row = (await test.raw.select().from(scanRepos).where(eq(scanRepos.id, first)))[0];
    const again = await add("github", row.url);

    expect({ shown: row.url, sameRepo: again === first }).toEqual({
      shown: "https://github.com/o/n.git",
      sameRepo: false,
    });
  });
});

describe("the known cases through POST /repos (#739)", () => {
  let test: TestDb;
  let app: TenantRouteApp;
  let accounts = 0;

  beforeAll(async () => {
    test = await openTestDb();
    app = tenantRouteApp(() => test);
  });

  afterAll(async () => {
    await test.close();
  });

  const post = async (repo: string) => {
    accounts += 1;
    const { tenantId } = await seedTenant(test, `route${accounts}`);
    const res = await callAs(app, tenantId, "/repos", { method: "POST", body: { provider: "github", repo } });
    const answer = RouteAnswerSchema.parse(await res.json());
    const row = answer.data
      ? (await test.raw.select().from(scanRepos).where(eq(scanRepos.id, answer.data.id)))[0]
      : undefined;
    return { status: res.status, canonical: row?.canonical ?? null, url: row?.url ?? null };
  };

  it.each([
    { address: "https://github.com/o/.git", status: 200, canonical: "o/", url: "https://github.com/o/" },
    { address: "https://github.com/o/n.GIT", status: 200, canonical: "o/n.git", url: "https://github.com/o/n.GIT" },
    { address: "https://github.com/o/n.git.git", status: 200, canonical: "o/n.git", url: "https://github.com/o/n.git" },
    { address: "https://github.com/o/..", status: 200, canonical: "o/..", url: "https://github.com/o/.." },
    { address: "https://github.com/./n", status: 200, canonical: "./n", url: "https://github.com/./n" },
  ])("$address is stored as today", async ({ address, ...stored }) => {
    expect(await post(address)).toEqual(stored);
  });
});
