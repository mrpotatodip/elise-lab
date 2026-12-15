import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "#/components/ui/button";
import { retryRead } from "#/lib/engine-timeout";
import { PLAN_PAGE_LABEL } from "../constants";
import { planOffersQuery, planQuery, usePlanActions } from "../hooks";
import { planAskOwner, planUpgradeOffer, planUpgradeLabel } from "../utils";

const SIZE = "h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left";

export function PlanUpgradeButton() {
  const { checkout } = usePlanActions();
  const offers = useQuery({ ...planOffersQuery(), retry: retryRead });
  const plan = useQuery({ ...planQuery(), retry: retryRead });
  if (offers.isPending || plan.isPending)
    return (
      <Button size="sm" className={SIZE} disabled>
        Loading plans…
      </Button>
    );

  const owner = plan.data?.owner;
  if (owner?.isCaller === false) return <p>{planAskOwner(owner, "upgrade the plan")}</p>;

  const offer = planUpgradeOffer(offers.data ?? [], plan.data?.seats);
  if (offer === null)
    return (
      <Link to="/settings/plan" className={buttonVariants({ size: "sm", className: SIZE })}>
        {PLAN_PAGE_LABEL}
      </Link>
    );

  return (
    <>
      <Button
        size="sm"
        className={SIZE}
        disabled={checkout.isPending || checkout.isSuccess}
        onClick={() => checkout.mutate({ planKey: offer.key, interval: "month" })}
      >
        {planUpgradeLabel(offer)}
      </Button>
      {checkout.isError && <p className="text-status-danger">{checkout.error.message}</p>}
    </>
  );
}
