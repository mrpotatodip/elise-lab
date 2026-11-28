import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import demoPromptAPI from "./demo-prompt";
import openDemoAPI from "./open-demo";

const app = new Hono<AppEnv>();

app.route("/", openDemoAPI);
app.route("/", demoPromptAPI);

export default app;
