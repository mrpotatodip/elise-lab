import { Check } from "lucide-react";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { PLAN_LIFETIME_CONDITIONS, PLAN_LIFETIME_REFUND_LINE } from "../constants";
import { useAccountOwner, usePlanActions } from "../hooks";
import type { PlanDetails, PlanOffer } from "../schemas";
import { planAskOwner, planLifetimeViews, planMemberCap, type PlanLifetimeView } from "../utils";
import { PlanSupportLine } from "./plan-support-line";

function BuyButton({ offer, blocked }: Pick<PlanLifetimeView, "offer" | "blocked">) {
  const { checkout } = usePlanActions();

  return (
    <div className="grid justify-items-start gap-2">
      <Button
        variant="outline"
        size="sm"
        className="h-auto min-h-8 max-w-full justify-self-start whitespace-normal py-1.5 text-left"
        disabled={blocked !== null || checkout.isPending || checkout.isSuccess}
        onClick={() => checkout.mutate({ planKey: offer.key, interval: "lifetime" })}
      >
        Buy {offer.label} lifetime
      </Button>
      {blocked !== null && <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{blocked}</p>}
      {checkout.isError && (
        <Alert variant="destructive">
          <AlertDescription>{checkout.error.message}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

type LifetimeOffersProps = {
  data: Pick<PlanDetails, "status" | "interval" | "seats">;
  offers: ReadonlyArray<PlanOffer>;
  canManage: boolean;
};

export function LifetimeOffers({ data, offers, canManage }: LifetimeOffersProps) {
  const owner = useAccountOwner();
  const views = planLifetimeViews(data, offers);
  if (views.length === 0) return null;

  return (
    <section aria-label="Lifetime" className="grid gap-4">
      <h2 className="text-lg font-semibold tracking-tight">Lifetime</h2>
      <ul className="grid gap-2 text-sm leading-relaxed">
        {PLAN_LIFETIME_CONDITIONS.map((condition) => (
          <li key={condition} className="flex max-w-copy gap-2 text-muted-foreground">
            <Check className="mt-0.5 size-4 shrink-0" />
            {condition}
          </li>
        ))}
        <li className="flex max-w-copy gap-2 text-muted-foreground">
          <Check className="mt-0.5 size-4 shrink-0" />
          <PlanSupportLine lead={PLAN_LIFETIME_REFUND_LINE} />
        </li>
      </ul>
      <div className="grid items-stretch gap-8 lg:grid-cols-2">
        {views.map(({ offer, price, blocked }) => (
          <Card key={offer.key} className="grid grid-rows-[auto_1fr]">
            <CardHeader>
              <CardTitle>{offer.label} lifetime</CardTitle>
            </CardHeader>
            <CardContent className="grid content-between gap-6">
              <div className="grid content-start gap-4">
                <p className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">
                  {price}
                  <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">one time</span>
                </p>
                <p className="text-sm font-medium">{planMemberCap(offer.maxMembers)}</p>
              </div>
              {canManage ? (
                <BuyButton offer={offer} blocked={blocked} />
              ) : (
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                  {planAskOwner(owner, "change the plan")}
                </p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
