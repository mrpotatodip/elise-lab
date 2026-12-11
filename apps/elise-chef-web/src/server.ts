import handler from "@tanstack/react-start/server-entry";
import { env } from "cloudflare:workers";
import { accessRefusal } from "#/lib/access";

const LINE_PATH = /^\/sessions\/[0-9a-f-]{36}\/line$/;

export default {
  async fetch(request: Request) {
    const settings = {
      teamDomain: env.CHEF_ACCESS_TEAM_DOMAIN,
      audience: env.CHEF_ACCESS_AUD,
      allowUnprotected: import.meta.env.DEV,
    };
    const refusal = await accessRefusal(request, settings);
    if (refusal) return refusal;
    if (LINE_PATH.test(new URL(request.url).pathname)) return env.CHEF_API.fetch(request);
    return handler.fetch(request);
  },
};
