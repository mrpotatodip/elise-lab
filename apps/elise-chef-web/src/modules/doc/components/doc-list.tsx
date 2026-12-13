import type { ChefAdr, ChefDocs, ChefGlossaryTerm } from "@repo/contracts/chef";
import { BookOpen } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { Markdown } from "#/components/ui/markdown";

type DocListProps = { docs: ChefDocs };

export function DocList({ docs }: DocListProps) {
  if (docs.terms.length === 0 && docs.adrs.length === 0) {
    return (
      <Empty className="w-full p-2 md:p-4">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BookOpen />
          </EmptyMedia>
          <EmptyTitle className="text-base">No terms or ADRs yet</EmptyTitle>
          <EmptyDescription>Terms and ADRs this Session writes show up here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex w-full flex-col gap-5">
      {[...new Set(docs.terms.map((term) => term.context))].map((context) => (
        <DocGlossary key={context} context={context} terms={docs.terms.filter((term) => term.context === context)} />
      ))}
      {docs.adrs.length > 0 ? <DocAdrs adrs={docs.adrs} /> : null}
    </div>
  );
}

const HEADING = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

type DocGlossaryProps = { context: string; terms: readonly ChefGlossaryTerm[] };

function DocGlossary({ context, terms }: DocGlossaryProps) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className={HEADING}>{context} terms</h2>
      <dl className="flex flex-col gap-3 text-sm">
        {terms.map(({ term, definition, avoid }) => (
          <div key={term}>
            <dt className="font-medium">{term}</dt>
            <dd>
              <Markdown>{definition}</Markdown>
            </dd>
            {avoid ? <dd className="break-words text-xs text-muted-foreground">Avoid: {avoid}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}

function DocAdrs({ adrs }: { adrs: readonly ChefAdr[] }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className={HEADING}>ADRs</h2>
      <ul className="flex flex-col gap-1">
        {adrs.map((adr) => (
          <li key={adr.number}>
            <details className="text-sm">
              <summary className="cursor-pointer list-none rounded-md px-1 py-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="mr-2 font-mono text-xs text-muted-foreground">
                  {String(adr.number).padStart(4, "0")}
                </span>
                {adr.title}
              </summary>
              <div className="my-1 flex flex-col gap-2 rounded-lg border bg-muted/50 px-3 py-2">
                <Markdown>{adr.body}</Markdown>
                <p className="break-all text-xs text-muted-foreground">
                  {adr.status ? `${adr.status} · ${adr.path}` : adr.path}
                </p>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
