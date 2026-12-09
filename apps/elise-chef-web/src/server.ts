import handler from "@tanstack/react-start/server-entry";
import { env } from "cloudflare:workers";

const LINE_PATH = /^\/sessions\/[0-9a-f-]{36}\/line$/;

export default {
  fetch(request: Request) {
    if (LINE_PATH.test(new URL(request.url).pathname)) return env.CHEF_API.fetch(request);
    return handler.fetch(request);
  },
};
