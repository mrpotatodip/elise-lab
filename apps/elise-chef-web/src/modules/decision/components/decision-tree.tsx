import type { ChefDecision } from "@repo/contracts/chef";
import { AnswerText } from "#/components/ui/answer-text";
import { GitFork } from "lucide-react";
import { Button } from "#/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { cn } from "#/lib/utils";
import { type DecisionNode, decisionNodesOf } from "../utils/decision-nodes";

const STATES: Record<ChefDecision["state"], { mark: string; label: string }> = {
  settled: { mark: "bg-mark-success", label: "settled" },
  deferred: { mark: "bg-mark-neutral", label: "deferred" },
  open: { mark: "bg-mark-warning", label: "open" },
  to_check: { mark: "bg-mark-info", label: "to check" },
};

const Mark = ({ className }: { className: string }) => (
  <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full", className)} />
);

type DecisionTreeProps = {
  decisions: readonly ChefDecision[];
  onReopen?: (id: string) => void;
  reopening?: boolean;
};

export function DecisionTree({ decisions, onReopen, reopening }: DecisionTreeProps) {
  return (
    <section aria-labelledby="decision-tree-title" className="flex flex-col gap-3">
      <h2 id="decision-tree-title" className="sr-only">
        Decisions
      </h2>
      {decisions.length === 0 ? (
        <Empty className="p-2 md:p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GitFork />
            </EmptyMedia>
            <EmptyTitle className="text-base">No Decisions yet</EmptyTitle>
            <EmptyDescription>Each answered question lands here as a Decision.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <DecisionList nodes={decisionNodesOf(decisions)} onReopen={onReopen} reopening={reopening} />
          <ul className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
            {Object.values(STATES).map(({ mark, label }) => (
              <li key={label} className="flex items-center gap-1.5">
                <Mark className={mark} />
                {label}
              </li>
            ))}
          </ul>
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
      <span className="mr-2 inline-flex align-middle">
        <Mark className={mark} />
      </span>
      <span className="mr-1 font-mono text-xs text-muted-foreground">{decision.id}</span>
      {decision.title}
      <span className="sr-only">, {label}</span>
      {alsoNeeds.length > 0 ? (
        <span className="ml-1 text-xs text-muted-foreground">(also needs {alsoNeeds.join(", ")})</span>
      ) : null}
    </>
  );

  if (!decision.answer) {
    return (
      <div className="px-1 py-1 text-sm">
        {name}
        {decision.reopenReason ? (
          <p className="pl-5 text-xs text-muted-foreground">Reopened: {decision.reopenReason}</p>
        ) : null}
      </div>
    );
  }

  return (
    <details className="text-sm">
      <summary className="cursor-pointer list-none rounded-md px-1 py-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {name}
      </summary>
      <div className="my-1 flex flex-col items-start gap-2 rounded-lg border bg-muted/50 px-3 py-2">
        <p className="text-xs text-muted-foreground">
          {decision.answer.kind === "accept" ? "You accepted the recommendation" : "Your answer"}
        </p>
        <AnswerText answer={decision.answer} />
        {decision.answer.note ? <p className="text-muted-foreground">Note: {decision.answer.note}</p> : null}
        {onReopen ? (
          <Button variant="outline" size="sm" disabled={reopening} onClick={() => onReopen(decision.id)}>
            Reopen
          </Button>
        ) : null}
      </div>
    </details>
  );
}
