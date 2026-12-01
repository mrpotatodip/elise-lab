import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import { archivesAPI } from "./api";

export { runUploadRetention } from "./api";

const app = new Hono<AppEnv>();

app.route("/", archivesAPI);

export default app;
