import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import {
  installSourceAppAPI,
  listInstallReposAPI,
  listSourceAppInstallsAPI,
  receiveSourceAppWebhookAPI,
  setRepoCheckAPI,
  turnOffRepoCheckAPI,
} from "./api";

export { recheckPullStatuses } from "./lib";

const app = new Hono<AppEnv>();

app.route("/", installSourceAppAPI);
app.route("/", listSourceAppInstallsAPI);
app.route("/", listInstallReposAPI);
app.route("/", setRepoCheckAPI);
app.route("/", turnOffRepoCheckAPI);
app.route("/", receiveSourceAppWebhookAPI);

export default app;
