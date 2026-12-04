import { Hono } from "hono";
import type { AppEnv } from "#/types/variables";
import changePlanAPI from "./change-plan";
import createPlanCheckoutAPI from "./create-plan-checkout";
import createPlanPortalAPI from "./create-plan-portal";
import getPlanAPI from "./get-plan";
import getPlanOffersAPI from "./get-plan-offers";
import saveFreeSelectionAPI from "./save-free-selection";

const app = new Hono<AppEnv>();

app.route("/offers", getPlanOffersAPI);
app.route("/", changePlanAPI);
app.route("/", createPlanCheckoutAPI);
app.route("/", createPlanPortalAPI);
app.route("/", saveFreeSelectionAPI);
app.route("/", getPlanAPI);

export default app;
