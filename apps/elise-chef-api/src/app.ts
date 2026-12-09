import type { ChefFailureCodeValue } from "@repo/contracts/chef";
import { Schema } from "effect";
import type { ChefDeps, HelperLine } from "#/deps";
import { importWebHandler } from "#/import/import-api";
import { mcpWebHandler } from "#/mcp/mcp-app";
import { helperMessageSvc, openHelperLineSvc } from "#/modules/helper/helper-services";
import { signInSvc } from "#/modules/token/token-services";
import { pageWebHandler } from "#/page/page-api";
import { runChef } from "#/run";

type WebHandler = {
  handler: (request: Request) => Promise<Response>;
  dispose: () => Promise<void>;
};

const HELPER_NAME_MAX = 100;
const isUuid = Schema.is(Schema.UUID);

const answerOnce = async (web: WebHandler, request: Request) => {
  try {
    const response = await web.handler(request);
    const body = await response.arrayBuffer();
    return new Response(body.byteLength > 0 ? body : null, response);
  } finally {
    await web.dispose();
  }
};

const refused = (status: number, code: ChefFailureCodeValue, message: string) =>
  Response.json({ data: null, error: { code, message } }, { status });

const signedIn = (deps: ChefDeps, request: Request) =>
  runChef(signInSvc(deps.db, request.headers.get("authorization")));

const unauthorized = (message = "A Chef token is needed. Make one in the Chef page.") =>
  refused(401, "UNAUTHORIZED", message);

export const createChefApp = (deps: ChefDeps) => ({
  mcp: async (request: Request) => {
    const token = await signedIn(deps, request);
    if (!token) return unauthorized();
    return answerOnce(mcpWebHandler({ ...deps, ownerPartyId: token.ownerPartyId }), request);
  },
  page: (request: Request) => answerOnce(pageWebHandler(deps), request),
  importDocs: async (request: Request) => {
    const token = await signedIn(deps, request);
    if (!token) return unauthorized();
    return answerOnce(importWebHandler({ ...deps, ownerPartyId: token.ownerPartyId }), request);
  },
  helperLine: async (request: Request) => {
    const token = await signedIn(deps, request);
    if (!token) return unauthorized();
    if (token.scope !== "helper") return unauthorized("This token is for a coding agent. Make a helper token.");
    const query = new URL(request.url).searchParams;
    const helperId = query.get("helper") ?? "";
    if (!isUuid(helperId)) return refused(400, "INVALID", "The helper id is not a UUID");
    const name = (query.get("name") ?? "").slice(0, HELPER_NAME_MAX) || "Mac";
    const line = { helperId, ownerPartyId: token.ownerPartyId };
    const opened = await runChef(openHelperLineSvc(deps, { ...line, tokenId: token.tokenId, name }));
    return opened ? deps.helpers.accept(request, line) : unauthorized();
  },
  helperMessage: (line: HelperLine, text: string) => runChef(helperMessageSvc(deps, line, text)),
});
