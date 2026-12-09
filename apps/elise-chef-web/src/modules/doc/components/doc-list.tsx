import type { ChefAdr, ChefDocs, ChefGlossaryTerm } from "@repo/contracts/chef";
import { Markdown } from "#/components/ui/markdown";

type DocListProps = { docs: ChefDocs };

export function DocList({ docs }: DocListProps) {
  if (docs.terms.length === 0 && docs.adrs.length === 0) {
    return <p className="text-sm text-muted-foreground">No terms or ADRs from this Session yet.</p>;
  }
  return (
    <div className="flex flex-col gap-5">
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
              <summary className="cursor-pointer list-none rounded-md py-1 hover:bg-accent">
                <span className="mr-2 text-muted-foreground">{String(adr.number).padStart(4, "0")}</span>
                {adr.title}
              </summary>
              <div className="my-1 flex flex-col gap-2 rounded-lg bg-muted px-3 py-2">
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
