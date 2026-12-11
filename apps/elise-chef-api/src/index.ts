import { WorkerEntrypoint } from "cloudflare:workers";
import { chefApp, type ChefEnv, lineOf } from "#/chef-env";

export { ChefHelperObject } from "#/line/chef-helper-object";
export { ChefSessionObject } from "#/line/chef-session-object";

const LINE_PATH = /^\/sessions\/([0-9a-f-]{36})\/line$/;

export class ChefPageEntrypoint extends WorkerEntrypoint<ChefEnv> {
  override async fetch(request: Request) {
    const line = LINE_PATH.exec(new URL(request.url).pathname);
    if (line) return lineOf(this.env, line[1]).fetch(request);
    return chefApp(this.env).page(request);
  }
}

// -----
// Public: every route signs in
// with a Chef token.
// -----
export default {
  fetch(request: Request, env: ChefEnv) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return chefApp(env).mcp(request);
    if (pathname === "/helper/line") return chefApp(env).helperLine(request);
    if (pathname === "/import") return chefApp(env).importDocs(request);
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<ChefEnv>;
