export type CrossAccountCase =
  | {
      kind: "run";
      path: string;
      method?: string;
      body?: unknown;
      as?: "stranger";
      listedIn?: string;
      expect: "not-found" | "empty" | "refused" | "created";
    }
  | {
      kind: "run";
      path: string;
      method?: string;
      body?: unknown;
      as?: "stranger";
      expect: "own";
      own: Record<string, number | string | null>;
    }
  | { kind: "service-test"; shownBy: string };

const serviceTest = (shownBy: string): CrossAccountCase => ({ kind: "service-test", shownBy });

const OTHER_REPO = "https://github.com/octocat/Hello-World";
const OTHER_FINGERPRINT = "b".repeat(64);
export const OTHER_COMMENT_ID = "00000000-0000-4000-8000-0000000000b1";
export const OTHER_REPO_ID = "00000000-0000-4000-8000-0000000000b2";
export const OTHER_SECOND_REPO = "https://github.com/octocat/Spoon-Knife";
export const OTHER_SIGNAL_ID = "00000000-0000-4000-8000-0000000000d1";
export const OTHER_GROUP_ID = "00000000-0000-4000-8000-0000000000b5";
export const OTHER_GROUP_NAME = "Backend";
export const OTHER_PROJECT_ID = "00000000-0000-4000-8000-0000000000b8";
export const OTHER_PROJECT_NAME = "Storefront";
export const OTHER_INVITE_ID = "00000000-0000-4000-8000-0000000000b6";
export const OTHER_PARTY_ID = "00000000-0000-4000-8000-0000000000b7";
export const OTHER_RUNNER_ID = "00000000-0000-4000-8000-0000000000c1";
export const OTHER_RUNNER_NAME = "runner-of-the-other";

export const NOT_TENANT_ROUTES: readonly string[] = [
  "GET /usage/plan/offers",
  "POST /stripe/webhook",
  "POST /source-app/webhook",
  "GET /auth/*",
  "POST /auth/*",
  "POST /sign-up",
  "POST /sign-up/resend-verification",
  "GET /me",
  "GET /team/invites/:token",
  "POST /team/invites/:token/accept",
  "POST /runners/enroll",
  "POST /runners/claim",
  "POST /runners/login/start",
  "POST /runners/login/check",
  "GET /runners/login/lookup",
  "POST /runners/jobs/:scanId/result",
  "GET /runners/jobs/:scanId",
  "GET /runners/jobs/:scanId/archive",
  "POST /runners/jobs/:scanId/trace",
  "POST /runners/jobs/:scanId/findings",
  "POST /runners/cross-checks/:projectId/result",
  "POST /runners/cross-checks/claim",
  "GET /runners/me",
  "DELETE /runners/me",
  "DELETE /cli-access/me",
  "GET /openapi.json",
  "GET /docs",
];

export const CROSS_ACCOUNT_CASES = {
  "GET /findings": { kind: "run", path: "/findings?scanId=theirs", expect: "empty" },
  "GET /findings/comments": {
    kind: "run",
    path: `/findings/comments?repo=${OTHER_REPO}&fingerprint=${OTHER_FINGERPRINT}`,
    expect: "empty",
  },
  "GET /findings/signals": { kind: "run", path: `/findings/signals?repo=${OTHER_REPO}`, expect: "empty" },
  "POST /findings/signals/:signalId/dismiss": {
    kind: "run",
    path: `/findings/signals/${OTHER_SIGNAL_ID}/dismiss`,
    method: "POST",
    expect: "not-found",
  },
  "POST /findings/signals/weak-reason": serviceTest("modules/signals/__tests__/weak-reason.test.ts"),
  "GET /usage/signals": serviceTest("modules/signals/__tests__/signals-routes.test.ts"),
  "PUT /usage/signals": serviceTest("modules/signals/__tests__/signals-routes.test.ts"),
  "POST /findings/comments": {
    kind: "run",
    path: "/findings/comments",
    method: "POST",
    body: { repo: OTHER_REPO, fingerprint: OTHER_FINGERPRINT, body: "Not mine to write" },
    expect: "not-found",
  },
  "DELETE /findings/comments/:commentId": {
    kind: "run",
    path: `/findings/comments/${OTHER_COMMENT_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "PATCH /findings/comments/:commentId": {
    kind: "run",
    path: `/findings/comments/${OTHER_COMMENT_ID}`,
    method: "PATCH",
    body: { body: "Not mine to edit" },
    expect: "not-found",
  },
  "PUT /findings/triage": {
    kind: "run",
    path: "/findings/triage",
    method: "PUT",
    body: { repo: OTHER_REPO, fingerprint: OTHER_FINGERPRINT, status: "fixed" },
    expect: "not-found",
  },
  "GET /repos": { kind: "run", path: "/repos", as: "stranger", expect: "empty" },
  "POST /repos": { kind: "run", path: "/repos", method: "POST", body: { repo: OTHER_SECOND_REPO }, expect: "empty" },
  "GET /repos/:repoId": { kind: "run", path: `/repos/${OTHER_REPO_ID}`, expect: "not-found" },
  "GET /repos/:repoId/findings": { kind: "run", path: `/repos/${OTHER_REPO_ID}/findings`, expect: "not-found" },
  "POST /repos/:repoId/branches": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/branches`,
    method: "POST",
    body: { name: "release" },
    expect: "not-found",
  },
  "GET /repos/:repoId/archives": { kind: "run", path: `/repos/${OTHER_REPO_ID}/archives`, expect: "not-found" },
  "POST /repos/:repoId/restore": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/restore`,
    method: "POST",
    expect: "not-found",
  },
  "POST /repos/:repoId/archives": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/archives?label=app.zip`,
    method: "POST",
    body: {},
    expect: "not-found",
  },
  "DELETE /repos/:repoId/archives/:archiveId": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/archives/${OTHER_REPO_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "PATCH /repos/:repoId": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}`,
    method: "PATCH",
    body: { name: "Not mine" },
    expect: "not-found",
  },
  "DELETE /repos/:repoId": { kind: "run", path: `/repos/${OTHER_REPO_ID}`, method: "DELETE", expect: "not-found" },
  "GET /scans": { kind: "run", path: "/scans", expect: "empty" },
  "GET /scans/:scanId": { kind: "run", path: "/scans/theirs", expect: "not-found" },
  "GET /scans/:scanId/diff": { kind: "run", path: "/scans/theirs/diff", expect: "not-found" },
  "GET /scans/:scanId/trace": { kind: "run", path: "/scans/theirs/trace", expect: "not-found" },
  "GET /scans/:scanId/files/:file": { kind: "run", path: "/scans/theirs/files/REPORT.md", expect: "not-found" },
  "POST /scans": {
    kind: "run",
    path: "/scans",
    method: "POST",
    body: { repo: OTHER_REPO },
    as: "stranger",
    expect: "created",
  },
  "POST /scans/:scanId/stop": { kind: "run", path: "/scans/theirs/stop", method: "POST", expect: "not-found" },
  "POST /scans/:scanId/resume": { kind: "run", path: "/scans/theirs/resume", method: "POST", expect: "not-found" },
  "GET /files": { kind: "run", path: "/files", listedIn: "files", expect: "empty" },
  "GET /repos/:repoId/verdict": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/verdict?commit=${"c".repeat(40)}`,
    expect: "not-found",
  },
  "GET /usage": {
    kind: "run",
    path: "/usage",
    expect: "own",
    own: { budgetUsd: 20, spentUsd: 0, reservedUsd: 0, remainingUsd: 20, scans: 0 },
  },
  "GET /usage/budget/changes": { kind: "run", path: "/usage/budget/changes", expect: "empty" },
  "GET /usage/changes": { kind: "run", path: "/usage/changes", expect: "empty" },
  "GET /usage/credit": {
    kind: "run",
    path: "/usage/credit",
    expect: "own",
    own: { planKey: null, balanceUsd: 0, scans: 0 },
  },
  "GET /usage/credit/entries": { kind: "run", path: "/usage/credit/entries", expect: "empty" },
  "GET /usage/plan": { kind: "run", path: "/usage/plan", expect: "own", own: { plan: null, status: null, scans: 0 } },
  "POST /usage/plan/change": serviceTest("modules/plan/__tests__/plan-change.test.ts"),
  "POST /usage/plan/checkout": serviceTest("modules/plan/__tests__/plan-checkout.test.ts"),
  "POST /usage/plan/portal": serviceTest("modules/plan/__tests__/plan-checkout.test.ts"),
  "PATCH /usage/budget": {
    kind: "run",
    path: "/usage/budget",
    method: "PATCH",
    body: { monthlyBudgetUsd: null },
    expect: "own",
    own: { budgetUsd: 20, spentUsd: 0, scans: 0 },
  },
  "GET /team": { kind: "run", path: "/team", expect: "empty" },
  "GET /team/roles": { kind: "run", path: "/team/roles", expect: "empty" },
  "POST /team/invites": {
    kind: "run",
    path: "/team/invites",
    method: "POST",
    body: { email: "new@example.com", role: "workspace_member", groupIds: [OTHER_GROUP_ID] },
    expect: "refused",
  },
  "DELETE /team/invites/:inviteId": {
    kind: "run",
    path: `/team/invites/${OTHER_INVITE_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "POST /team/members/:partyId/two-factor/reset": {
    kind: "run",
    path: `/team/members/${OTHER_PARTY_ID}/two-factor/reset`,
    method: "POST",
    expect: "not-found",
  },
  "GET /team/owner-transfer": serviceTest("modules/team/__tests__/owner-transfer.test.ts"),
  "POST /team/owner-transfer": serviceTest("modules/team/__tests__/owner-transfer.test.ts"),
  "DELETE /team/owner-transfer": serviceTest("modules/team/__tests__/owner-transfer.test.ts"),
  "POST /team/owner-transfer/accept": serviceTest("modules/team/__tests__/owner-transfer.test.ts"),
  "POST /team/owner-transfer/decline": serviceTest("modules/team/__tests__/owner-transfer.test.ts"),
  "GET /team/two-factor-requirement": serviceTest("modules/team/__tests__/two-factor-requirement.test.ts"),
  "PUT /team/two-factor-requirement": serviceTest("modules/team/__tests__/two-factor-requirement.test.ts"),
  "GET /groups": { kind: "run", path: "/groups", expect: "empty" },
  "POST /groups": { kind: "run", path: "/groups", method: "POST", body: { name: OTHER_GROUP_NAME }, expect: "created" },
  "PATCH /groups/:groupId": {
    kind: "run",
    path: `/groups/${OTHER_GROUP_ID}`,
    method: "PATCH",
    body: { name: "Not mine to rename" },
    expect: "not-found",
  },
  "DELETE /groups/:groupId": { kind: "run", path: `/groups/${OTHER_GROUP_ID}`, method: "DELETE", expect: "not-found" },
  "GET /projects": { kind: "run", path: "/projects", expect: "empty" },
  "POST /projects": {
    kind: "run",
    path: "/projects",
    method: "POST",
    body: { name: OTHER_PROJECT_NAME },
    expect: "created",
  },
  "POST /projects/:projectId/cross-check": {
    kind: "run",
    path: `/projects/${OTHER_PROJECT_ID}/cross-check`,
    method: "POST",
    body: { runner_id: "00000000-0000-4000-8000-0000000000c1" },
    expect: "not-found",
  },
  "PATCH /projects/:projectId": {
    kind: "run",
    path: `/projects/${OTHER_PROJECT_ID}`,
    method: "PATCH",
    body: { name: "Not mine to rename" },
    expect: "not-found",
  },
  "DELETE /projects/:projectId": {
    kind: "run",
    path: `/projects/${OTHER_PROJECT_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "PUT /repos/:repoId/project": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/project`,
    method: "PUT",
    body: { projectId: OTHER_PROJECT_ID },
    expect: "not-found",
  },
  "PUT /repos/:repoId/project-role": {
    kind: "run",
    path: `/repos/${OTHER_REPO_ID}/project-role`,
    method: "PUT",
    body: { role: "frontend" },
    expect: "not-found",
  },
  "PUT /groups/:groupId/members/:partyId": {
    kind: "run",
    path: `/groups/${OTHER_GROUP_ID}/members/${OTHER_PARTY_ID}`,
    method: "PUT",
    expect: "not-found",
  },
  "DELETE /groups/:groupId/members/:partyId": {
    kind: "run",
    path: `/groups/${OTHER_GROUP_ID}/members/${OTHER_PARTY_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "GET /usage/anthropic-key": {
    kind: "run",
    path: "/usage/anthropic-key",
    expect: "own",
    own: { source: "platform", lastFour: null },
  },
  "PUT /usage/anthropic-key": serviceTest("modules/anthropic-key/__tests__/anthropic-key-svc.test.ts"),
  "DELETE /usage/anthropic-key": {
    kind: "run",
    path: "/usage/anthropic-key",
    method: "DELETE",
    expect: "own",
    own: { source: "platform", lastFour: null },
  },
  "GET /cli-access": { kind: "run", path: "/cli-access", expect: "empty" },
  "DELETE /cli-access/:cliAccessId": {
    kind: "run",
    path: `/cli-access/${OTHER_RUNNER_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "GET /runners": { kind: "run", path: "/runners", expect: "empty" },
  "GET /source-app/installs": { kind: "run", path: "/source-app/installs", expect: "empty" },
  "POST /source-app/installs": serviceTest("modules/source-app/__tests__/source-app-install.test.ts"),
  "GET /source-app/installs/:installId/included-repos": {
    kind: "run",
    path: "/source-app/installs/guard-install/included-repos",
    expect: "not-found",
  },
  "PUT /source-app/checks": {
    kind: "run",
    path: "/source-app/checks",
    method: "PUT",
    body: { installId: "guard-install", repo: "theirs/repo", runnerId: OTHER_RUNNER_ID },
    expect: "not-found",
  },
  "GET /source-app/pulls/:installId/:owner/:name/:prNumber": {
    kind: "run",
    path: "/source-app/pulls/guard-install/theirs/repo/1",
    expect: "not-found",
  },
  "POST /source-app/pulls/:installId/:owner/:name/:prNumber/scan": {
    kind: "run",
    path: "/source-app/pulls/guard-install/theirs/repo/1/scan",
    method: "POST",
    expect: "not-found",
  },
  "DELETE /source-app/checks/:checkId": {
    kind: "run",
    path: "/source-app/checks/00000000-0000-4000-8000-0000000000e1",
    method: "DELETE",
    expect: "not-found",
  },
  "DELETE /runners/:runnerId": {
    kind: "run",
    path: `/runners/${OTHER_RUNNER_ID}`,
    method: "DELETE",
    expect: "not-found",
  },
  "POST /runners/login/approve": serviceTest("modules/runners/__tests__/runner-login.test.ts"),
  "POST /runners/login/deny": serviceTest("modules/runners/__tests__/runner-login.test.ts"),
  "POST /runners": { kind: "run", path: "/runners", method: "POST", body: { name: "Guard laptop" }, expect: "created" },
} satisfies Record<string, CrossAccountCase>;
