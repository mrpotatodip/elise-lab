import { Link, useRouteContext } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { hasAccessPower } from "@repo/contracts/elise";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { useNow } from "#/lib/use-now";
import { INLINE_LINK_CLASS } from "#/modules/shared";
import { cn } from "#/lib/utils";
import { planQuery } from "../hooks";
import { planTrialSentence, planTrialView } from "../utils";

export function PlanTrialNotice() {
  const { user } = useRouteContext({ from: "/_app" });
  const canSeePlan = !!user && hasAccessPower(user.powers, "company:plan:read");
  const { data } = useQuery({ ...planQuery(), enabled: canSeePlan });
  const now = useNow();
  const view = data ? planTrialView(data, now) : null;
  if (view === null) return null;

  return (
    <Alert variant={view.state === "ended" ? "warning" : "info"}>
      <AlertDescription>
        {planTrialSentence(view)}
        {view.state === "ended" && (
          <>
            {" "}
            <Link to="/settings/plan" className={cn(INLINE_LINK_CLASS, "min-h-6")}>
              See plans
            </Link>
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}
