import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import { listCliAccessAPI, revokeCliAccessAPI, revokeOwnCliAccessAPI } from "./api";

const app = new Hono<AppEnv>();

app.route("/", listCliAccessAPI);
app.route("/", revokeOwnCliAccessAPI);
app.route("/", revokeCliAccessAPI);

export { cliAccessIdentitySvc } from "./handlers";
export { insertCliAccessEffect } from "./queries";
export { cliMayRecordDecisions, generateCliAccessToken, hashCliAccessToken } from "./utils";
export type { CliAccessIdentity, CliCaller } from "./types";

export default app;
