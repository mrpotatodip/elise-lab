import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import {
  getSourcePullAPI,
  installSourceAppAPI,
  listInstallReposAPI,
  listSourceAppInstallsAPI,
  receiveSourceAppWebhookAPI,
  setRepoCheckAPI,
  startSourcePullScanAPI,
  turnOffRepoCheckAPI,
} from "./api";

export { SOURCE_PULL_BASE_CHECK_CRON } from "./constants";
export { recheckPullBases, recheckPullStatuses } from "./lib";
export {
  pullScanIdsOfRunnerLoggedSvc,
  syncFindingPullStatusesSvc,
  syncScanPullStatusSvc,
  syncScansPullStatusesSvc,
} from "./handlers";

const app = new Hono<AppEnv>();

app.route("/", installSourceAppAPI);
app.route("/", listSourceAppInstallsAPI);
app.route("/", listInstallReposAPI);
app.route("/", setRepoCheckAPI);
app.route("/", turnOffRepoCheckAPI);
app.route("/", getSourcePullAPI);
app.route("/", startSourcePullScanAPI);
app.route("/", receiveSourceAppWebhookAPI);

export default app;
