import type { ChefDeps } from "#/deps";
import { mcpWebHandler } from "#/mcp/mcp-app";
import { pageWebHandler } from "#/page/page-api";

type WebHandler = {
  handler: (request: Request) => Promise<Response>;
  dispose: () => Promise<void>;
};

const answerOnce = async (web: WebHandler, request: Request) => {
  try {
    const response = await web.handler(request);
    const body = await response.arrayBuffer();
    return new Response(body.byteLength > 0 ? body : null, response);
  } finally {
    await web.dispose();
  }
};

export const createChefApp = (deps: ChefDeps) => ({
  mcp: (request: Request) => answerOnce(mcpWebHandler(deps), request),
  page: (request: Request) => answerOnce(pageWebHandler(deps), request),
});
