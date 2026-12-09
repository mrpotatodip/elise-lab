import type { ChefCriterion, ChefTicket } from "@repo/contracts/chef";
import { Card } from "#/components/ui/card";
import { Markdown } from "#/components/ui/markdown";

const STATUS: Record<ChefTicket["status"], string> = {
  open: "Open",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
};

const criterionMark = ({ met }: ChefCriterion) => {
  if (met === null) return { mark: "○", label: "not reported" };
  return met ? { mark: "✓", label: "met" } : { mark: "✗", label: "not met" };
};

type TicketListProps = { tickets: readonly ChefTicket[] };

export function TicketList({ tickets }: TicketListProps) {
  if (tickets.length === 0) return null;
  return (
    <section aria-labelledby="ticket-list-title" className="flex flex-col gap-3">
      <h2 id="ticket-list-title" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Tickets
      </h2>
      {tickets.map((ticket) => (
        <TicketCard key={ticket.number} ticket={ticket} />
      ))}
    </section>
  );
}

function TicketCard({ ticket }: { ticket: ChefTicket }) {
  const links = [
    ticket.blockedBy.length > 0
      ? `Waits for ${ticket.blockedBy.map((number) => `#${number}`).join(", ")}`
      : "Waits for nothing",
    ticket.decisions.length > 0 ? `Decisions ${ticket.decisions.join(", ")}` : null,
  ];
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold">
          <span className="mr-2 text-muted-foreground">#{ticket.number}</span>
          {ticket.title}
        </h3>
        <p className="shrink-0 text-sm text-muted-foreground">
          {STATUS[ticket.status]}
          {ticket.ready ? " · ready" : ""}
          {ticket.affected ? <span className="font-medium text-destructive"> · affected</span> : null}
        </p>
      </div>
      {ticket.affected ? (
        <p className="text-sm text-destructive">A Decision it carries out has changed since it was written.</p>
      ) : null}
      <Markdown>{ticket.description}</Markdown>
      <ul className="flex flex-col gap-1 text-sm">
        {ticket.criteria.map((criterion) => {
          const { mark, label } = criterionMark(criterion);
          return (
            <li key={criterion.number} className="flex gap-2">
              <span aria-hidden="true">{mark}</span>
              <Markdown>{criterion.text}</Markdown>
              <span className="sr-only">, {label}</span>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">{links.filter(Boolean).join(" · ")}</p>
      {ticket.branch || ticket.pullRequest ? (
        <p className="break-all text-xs text-muted-foreground">
          {ticket.branch ? `Branch ${ticket.branch}` : null}
          {ticket.pullRequest ? (
            <>
              {ticket.branch ? " · " : null}
              <a href={ticket.pullRequest} target="_blank" rel="noreferrer" className="underline">
                {ticket.pullRequest}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </Card>
  );
}
