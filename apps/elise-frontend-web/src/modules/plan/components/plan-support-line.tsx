import { CREDIT_SUPPORT_EMAIL } from "@repo/contracts/elise";
import { cn } from "#/lib/utils";
import { INLINE_LINK_CLASS } from "#/modules/shared";

export function PlanSupportLine({ lead }: { lead: string }) {
  return (
    <span>
      {lead}{" "}
      <a href={`mailto:${CREDIT_SUPPORT_EMAIL}`} className={cn(INLINE_LINK_CLASS, "text-sm")}>
        {CREDIT_SUPPORT_EMAIL}
      </a>
      .
    </span>
  );
}
