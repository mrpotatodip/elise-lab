import type { ChefDecision } from "@repo/contracts/chef";
import { Button } from "#/components/ui/button";
import { type DecisionNode, decisionNodesOf } from "../utils/decision-nodes";

const STATES: Record<ChefDecision["state"], { mark: string; label: string }> = {
  settled: { mark: "✓", label: "settled" },
  deferred: { mark: "○", label: "deferred" },
  open: { mark: "●", label: "open" },
  to_check: { mark: "◐", label: "to check" },
};

type DecisionTreeProps = {
  decisions: readonly ChefDecision[];
  onReopen?: (id: string) => void;
  reopening?: boolean;
};

export function DecisionTree({ decisions, onReopen, reopening }: DecisionTreeProps) {
  return (
    <section aria-labelledby="decision-tree-title" className="flex flex-col gap-3">
      <h2 id="decision-tree-title" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Decisions
      </h2>
      {decisions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Decisions yet.</p>
      ) : (
        <>
          <DecisionList nodes={decisionNodesOf(decisions)} onReopen={onReopen} reopening={reopening} />
          <p className="text-xs text-muted-foreground">
            {Object.values(STATES)
              .map(({ mark, label }) => `${mark} ${label}`)
              .join(" · ")}
          </p>
        </>
      )}
    </section>
  );
}

type DecisionListProps = Omit<DecisionTreeProps, "decisions"> & { nodes: DecisionNode[] };

function DecisionList({ nodes, onReopen, reopening }: DecisionListProps) {
  return (
    <ul className="flex flex-col gap-1">
      {nodes.map(({ decision, children }) => (
        <li key={decision.id} className="flex flex-col gap-1">
          <DecisionRow decision={decision} onReopen={onReopen} reopening={reopening} />
          {children.length > 0 ? (
            <div className="ml-2 border-l border-border pl-3">
              <DecisionList nodes={children} onReopen={onReopen} reopening={reopening} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

type DecisionRowProps = Omit<DecisionTreeProps, "decisions"> & { decision: ChefDecision };

function DecisionRow({ decision, onReopen, reopening }: DecisionRowProps) {
  const { mark, label } = STATES[decision.state];
  const alsoNeeds = decision.dependsOn.slice(1);
  const name = (
    <>
      <span aria-hidden="true" className="mr-2">
        {mark}
      </span>
      <span className="mr-1 text-muted-foreground">{decision.id}</span>
      {decision.title}
      <span className="sr-only">, {label}</span>
      {alsoNeeds.length > 0 ? (
        <span className="ml-1 text-xs text-muted-foreground">(also needs {alsoNeeds.join(", ")})</span>
      ) : null}
    </>
  );

  if (!decision.answer) {
    return (
      <div className="py-1 text-sm">
        {name}
        {decision.reopenReason ? (
          <p className="pl-5 text-xs text-muted-foreground">Reopened: {decision.reopenReason}</p>
        ) : null}
      </div>
    );
  }

  return (
    <details className="text-sm">
      <summary className="cursor-pointer list-none rounded-md py-1 hover:bg-accent">{name}</summary>
      <div className="my-1 flex flex-col items-start gap-2 rounded-lg bg-muted px-3 py-2">
        <p className="text-xs text-muted-foreground">
          {decision.answer.kind === "accept" ? "You accepted the recommendation" : "Your answer"}
        </p>
        <p className="whitespace-pre-wrap">{decision.answer.text}</p>
        {decision.answer.note ? <p className="text-muted-foreground">Note: {decision.answer.note}</p> : null}
        {onReopen ? (
          <Button variant="outline" disabled={reopening} onClick={() => onReopen(decision.id)}>
            Reopen
          </Button>
        ) : null}
      </div>
    </details>
  );
}
