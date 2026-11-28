import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import getDemoPromptAPI from "./get-demo-prompt";
import openDemoAPI from "./open-demo";
import skipDemoPromptAPI from "./skip-demo-prompt";

const app = new Hono<AppEnv>();

app.route("/", openDemoAPI);
app.route("/", getDemoPromptAPI);
app.route("/", skipDemoPromptAPI);

export default app;
