import { lazy, Suspense } from "react";
import { ArrowDown, Maximize2 } from "lucide-react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import { Skeleton } from "#/components/ui/skeleton";
import { FULL_SCREEN_DIALOG, GRAPH_FIX_NOTE, GRAPH_OPEN_LABEL, GRAPH_TITLE } from "../constants";
import type { Finding } from "../schemas";
import { attackPathCardText, attackPathGraph } from "../utils";
import { ScanAttackPathCard } from "./scan-attack-path-card";

const ScanAttackPathFlow = lazy(() =>
  import("./scan-attack-path-flow").then((module) => ({ default: module.ScanAttackPathFlow })),
);

type ScanAttackPathProps = { finding: Finding };

export function ScanAttackPath({ finding }: ScanAttackPathProps) {
  const graph = attackPathGraph(finding);
  if (!graph) return null;
  const showsFix = graph.cards.some((card) => card.type === "fix");
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{GRAPH_TITLE}</h3>
      {showsFix && <p className="text-sm leading-relaxed text-muted-foreground">{GRAPH_FIX_NOTE}</p>}
      <ol className="sr-only">
        {graph.cards.map((card) => (
          <li key={card.id}>{attackPathCardText(card)}</li>
        ))}
      </ol>
      <Dialog>
        <div className="group relative grid min-w-0 justify-items-center gap-2">
          <div aria-hidden="true" className="grid w-full max-w-sm grid-cols-[minmax(0,1fr)] justify-items-center gap-1">
            {graph.cards.map((card, index) => (
              <div key={card.id} className="grid w-full justify-items-center gap-1">
                {index > 0 && <ArrowDown className="size-4 text-muted-foreground" />}
                <ScanAttackPathCard card={card} className="w-full" />
              </div>
            ))}
          </div>
          <span
            aria-hidden="true"
            className="flex items-center gap-1.5 text-xs text-muted-foreground group-hover:text-foreground"
          >
            <Maximize2 className="size-3.5" />
            {GRAPH_OPEN_LABEL}
          </span>
          <DialogTrigger
            aria-label={`${GRAPH_OPEN_LABEL}: ${GRAPH_TITLE}`}
            className="absolute inset-0 cursor-zoom-in rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <DialogContent
          {...FULL_SCREEN_DIALOG.props}
          className="left-0 top-0 h-svh max-h-none w-screen max-w-none translate-x-0 translate-y-0 rounded-none border-0"
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.stopPropagation();
          }}
        >
          <DialogHeader>
            <DialogTitle>{GRAPH_TITLE}</DialogTitle>
            <DialogDescription>
              {finding.title}
              {showsFix && <span className="block">{GRAPH_FIX_NOTE}</span>}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="overflow-hidden p-0">
            <Suspense fallback={<Skeleton className="m-6 h-40" />}>
              <ScanAttackPathFlow graph={graph} />
            </Suspense>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </section>
  );
}
