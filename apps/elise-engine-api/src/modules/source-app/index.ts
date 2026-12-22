import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import { installSourceAppAPI, listSourceAppInstallsAPI, receiveSourceAppWebhookAPI } from "./api";

const app = new Hono<AppEnv>();

app.route("/", installSourceAppAPI);
app.route("/", listSourceAppInstallsAPI);
app.route("/", receiveSourceAppWebhookAPI);

export default app;
