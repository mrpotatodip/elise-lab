import { Badge } from "#/components/ui/badge";
import { cn } from "#/lib/utils";
import { FIX_BADGE_LABEL, HARM_END_LABEL, STOPPED_BADGE_LABEL } from "../constants";
import type { AttackPathCard } from "../utils";

const toneOf = ({ type, stopped }: AttackPathCard) => {
  if (type === "fix") return "border-status-success/25 bg-status-success-soft text-foreground";
  if (type === "unproven") return "border-dashed border-input bg-muted text-muted-foreground";
  if (type === "harm") return "border-status-danger/25 bg-status-danger-soft text-status-danger";
  if (stopped) return "border-dashed border-border bg-muted text-muted-foreground";
  return "border-border bg-card text-foreground";
};

type ScanAttackPathCardProps = { card: AttackPathCard; className?: string };

export function ScanAttackPathCard({ card, className }: ScanAttackPathCardProps) {
  return (
    <div className={cn("flex min-w-0 items-center gap-3 rounded-xl border px-4 py-3 text-sm", toneOf(card), className)}>
      {card.number !== null && (
        <span className="grid size-6 shrink-0 place-items-center rounded-full border border-border bg-card text-xs font-medium tabular-nums text-foreground">
          {card.number}
        </span>
      )}
      <div className="grid min-w-0 flex-1 justify-items-start gap-1">
        {card.type === "harm" && <span className="text-xs font-medium uppercase tracking-wider">{HARM_END_LABEL}</span>}
        <span
          className={cn(
            "min-w-0 break-words font-medium leading-snug",
            (card.type === "harm" || card.type === "unproven") && "line-clamp-2",
          )}
        >
          {card.label}
        </span>
        {card.type === "fix" && <Badge variant="success">{FIX_BADGE_LABEL}</Badge>}
        {card.stopped && <Badge variant="neutral">{STOPPED_BADGE_LABEL}</Badge>}
      </div>
    </div>
  );
}
