import type { AddChefTicketBody, ChefCriterion, ChefDecision, ChefTicket } from "@repo/contracts/chef";
import { ListChecks } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { Markdown } from "#/components/ui/markdown";
import { safeHref } from "#/lib/safe-href";
import { cn } from "#/lib/utils";
import { TicketAddDialog } from "./ticket-add-dialog";

const STATUS = {
  open: { label: "Open", variant: "neutral" },
  in_progress: { label: "In progress", variant: "info" },
  in_review: { label: "In review", variant: "warning" },
  done: { label: "Done", variant: "success" },
} as const satisfies Record<
  ChefTicket["status"],
  { label: string; variant: "neutral" | "info" | "warning" | "success" }
>;

const criterionMark = ({ met }: ChefCriterion) => {
  if (met === null) return { mark: "bg-mark-neutral", label: "not reported" };
  return met ? { mark: "bg-mark-success", label: "met" } : { mark: "bg-mark-danger", label: "not met" };
};

type TicketListProps = {
  tickets: readonly ChefTicket[];
  decisions: readonly ChefDecision[];
  hasSpec: boolean;
  onAdd?: (body: AddChefTicketBody) => Promise<void>;
};

export function TicketList({ tickets, decisions, hasSpec, onAdd }: TicketListProps) {
  if (tickets.length === 0 && !(hasSpec && onAdd)) return null;
  return (
    <section aria-labelledby="ticket-list-title" className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="ticket-list-title" className="text-lg font-semibold tracking-tight">
          Tickets
        </h2>
        {hasSpec && onAdd ? <TicketAddDialog tickets={tickets} decisions={decisions} onAdd={onAdd} /> : null}
      </div>
      {tickets.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ListChecks />
              </EmptyMedia>
              <EmptyTitle>No Tickets yet</EmptyTitle>
              <EmptyDescription>
                Press Make tickets to have the agent split the Spec, or add one yourself.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : null}
      {tickets.map((ticket) => (
        <TicketCard key={ticket.number} ticket={ticket} />
      ))}
    </section>
  );
}

function TicketCard({ ticket }: { ticket: ChefTicket }) {
  const status = STATUS[ticket.status];
  const links = [
    ticket.blockedBy.length > 0
      ? `Waits for ${ticket.blockedBy.map((number) => `#${number}`).join(", ")}`
      : "Waits for nothing",
    ticket.decisions.length > 0 ? `Decisions ${ticket.decisions.join(", ")}` : null,
  ];
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <CardTitle className="leading-snug">
            <span className="mr-2 font-mono text-xs font-normal text-muted-foreground">#{ticket.number}</span>
            {ticket.title}
          </CardTitle>
          <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
            {ticket.byHand ? <Badge variant="outline">Added by hand</Badge> : null}
            {ticket.ready ? <Badge variant="success">Ready</Badge> : null}
            {ticket.affected ? <Badge variant="destructive">Affected</Badge> : null}
            <Badge variant={status.variant}>{status.label}</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        {ticket.affected ? (
          <p className="text-sm text-status-danger">A Decision it carries out has changed since it was written.</p>
        ) : null}
        {ticket.description ? <Markdown>{ticket.description}</Markdown> : null}
        <ul className="flex flex-col gap-1.5 text-sm">
          {ticket.criteria.map((criterion) => {
            const { mark, label } = criterionMark(criterion);
            return (
              <li key={criterion.number} className="flex items-start gap-2.5">
                <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", mark)} />
                <Markdown>{criterion.text}</Markdown>
                <span className="sr-only">, {label}</span>
              </li>
            );
          })}
        </ul>
        <p className="border-t pt-3 text-xs text-muted-foreground">{links.filter(Boolean).join(" · ")}</p>
        {ticket.branch || ticket.pullRequest ? (
          <p className="break-all font-mono text-xs text-muted-foreground">
            {ticket.branch ? `Branch ${ticket.branch}` : null}
            {ticket.pullRequest ? (
              <>
                {ticket.branch ? " · " : null}
                <a href={safeHref(ticket.pullRequest)} target="_blank" rel="noreferrer" className="underline">
                  {ticket.pullRequest}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
