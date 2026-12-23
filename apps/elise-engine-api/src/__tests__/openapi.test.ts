import { describe, expect, it } from "vitest";
import app from "#/index";

const request = (environment: string, path = "/openapi.json") =>
  // SAFETY: the spec routes read only ENVIRONMENT.
  app.fetch(new Request(`http://localhost${path}`), { ENVIRONMENT: environment } as never);

type Operation = { summary?: string; description?: string; tags?: string[]; security?: Record<string, string[]>[] };
type Spec = { openapi: string; paths: Record<string, Record<string, Operation>> };

const operations = (spec: Spec) =>
  Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({ route: `${method.toUpperCase()} ${path}`, operation })),
  );

const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  "GET /team/invites/{token}",
  "POST /team/invites/{token}/accept",
  "POST /runners/enroll",
  "POST /runners/login/start",
  "POST /runners/login/check",
  "POST /stripe/webhook",
  "POST /source-app/webhook",
]);

describe("GET /openapi.json", () => {
  it("lists every route of the API", async () => {
    const spec: Spec = await (await request("development")).json();

    expect(spec.openapi).toBe("3.1.0");
    expect(
      operations(spec)
        .map(({ route }) => route)
        .toSorted(),
    ).toEqual([
      "DELETE /cli-access/me",
      "DELETE /cli-access/{cliAccessId}",
      "DELETE /findings/comments/{commentId}",
      "DELETE /groups/{groupId}",
      "DELETE /groups/{groupId}/members/{partyId}",
      "DELETE /projects/{projectId}",
      "DELETE /repos/{repoId}",
      "DELETE /repos/{repoId}/archives/{archiveId}",
      "DELETE /runners/me",
      "DELETE /runners/{runnerId}",
      "DELETE /source-app/checks/{checkId}",
      "DELETE /team/invites/{inviteId}",
      "DELETE /team/owner-transfer",
      "DELETE /usage/anthropic-key",
      "GET /cli-access",
      "GET /files",
      "GET /findings",
      "GET /findings/comments",
      "GET /findings/signals",
      "GET /groups",
      "GET /me",
      "GET /projects",
      "GET /repos",
      "GET /repos/{repoId}",
      "GET /repos/{repoId}/archives",
      "GET /repos/{repoId}/findings",
      "GET /repos/{repoId}/verdict",
      "GET /runners",
      "GET /runners/jobs/{scanId}",
      "GET /runners/jobs/{scanId}/archive",
      "GET /runners/login/lookup",
      "GET /runners/me",
      "GET /scans",
      "GET /scans/{scanId}",
      "GET /scans/{scanId}/diff",
      "GET /scans/{scanId}/files/{file}",
      "GET /scans/{scanId}/trace",
      "GET /source-app/installs",
      "GET /source-app/installs/{installId}/included-repos",
      "GET /source-app/pulls/{installId}/{owner}/{name}/{prNumber}",
      "GET /team",
      "GET /team/invites/{token}",
      "GET /team/owner-transfer",
      "GET /team/roles",
      "GET /team/two-factor-requirement",
      "GET /usage",
      "GET /usage/anthropic-key",
      "GET /usage/budget/changes",
      "GET /usage/changes",
      "GET /usage/credit",
      "GET /usage/credit/entries",
      "GET /usage/plan",
      "GET /usage/plan/offers",
      "GET /usage/signals",
      "PATCH /findings/comments/{commentId}",
      "PATCH /groups/{groupId}",
      "PATCH /projects/{projectId}",
      "PATCH /repos/{repoId}",
      "PATCH /usage/budget",
      "POST /findings/comments",
      "POST /findings/signals/weak-reason",
      "POST /findings/signals/{signalId}/dismiss",
      "POST /groups",
      "POST /projects",
      "POST /projects/{projectId}/cross-check",
      "POST /repos",
      "POST /repos/{repoId}/archives",
      "POST /repos/{repoId}/branches",
      "POST /repos/{repoId}/restore",
      "POST /runners",
      "POST /runners/claim",
      "POST /runners/cross-checks/claim",
      "POST /runners/cross-checks/{projectId}/result",
      "POST /runners/enroll",
      "POST /runners/jobs/{scanId}/findings",
      "POST /runners/jobs/{scanId}/result",
      "POST /runners/jobs/{scanId}/trace",
      "POST /runners/login/approve",
      "POST /runners/login/check",
      "POST /runners/login/deny",
      "POST /runners/login/start",
      "POST /scans",
      "POST /scans/{scanId}/resume",
      "POST /scans/{scanId}/stop",
      "POST /sign-up",
      "POST /sign-up/resend-verification",
      "POST /source-app/installs",
      "POST /source-app/pulls/{installId}/{owner}/{name}/{prNumber}/scan",
      "POST /source-app/webhook",
      "POST /stripe/webhook",
      "POST /team/invites",
      "POST /team/invites/{token}/accept",
      "POST /team/members/{partyId}/two-factor/reset",
      "POST /team/owner-transfer",
      "POST /team/owner-transfer/accept",
      "POST /team/owner-transfer/decline",
      "POST /usage/plan/change",
      "POST /usage/plan/checkout",
      "POST /usage/plan/portal",
      "PUT /findings/triage",
      "PUT /groups/{groupId}/members/{partyId}",
      "PUT /repos/{repoId}/project",
      "PUT /repos/{repoId}/project-role",
      "PUT /source-app/checks",
      "PUT /team/two-factor-requirement",
      "PUT /usage/anthropic-key",
      "PUT /usage/signals",
    ]);
  });

  it("gives every route a summary, a description, a tag and the bearer scheme", async () => {
    const spec: Spec = await (await request("development")).json();

    for (const { route, operation } of operations(spec)) {
      expect({ route, summary: Boolean(operation.summary) }).toEqual({ route, summary: true });
      expect({ route, description: operation.description?.includes("**Context.**") }).toEqual({
        route,
        description: true,
      });
      const tag = [
        "groups",
        "projects",
        "team",
        "repos",
        "scans",
        "files",
        "runners",
        "cli-access",
        "findings",
        "usage",
        "me",
        "sign-up",
        "stripe",
        "source-app",
      ].find((name) => route.includes(`/${name}`));
      expect({ route, tags: operation.tags }).toEqual({ route, tags: [tag] });
      const security = tag === "sign-up" || PUBLIC_ROUTES.has(route) ? undefined : [{ bearerAuth: [] }];
      expect({ route, security: operation.security }).toEqual({ route, security });
    }
  });

  it.each(["production", ""])("answers 404 when ENVIRONMENT is %j", async (environment) => {
    expect((await request(environment)).status).toBe(404);
    expect((await request(environment, "/docs")).status).toBe(404);
  });
});
