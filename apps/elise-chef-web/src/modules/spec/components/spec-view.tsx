import type { ChefSpecRevision } from "@repo/contracts/chef";
import { Card } from "#/components/ui/card";

type SpecViewProps = { revisions: readonly ChefSpecRevision[] };

export function SpecView({ revisions }: SpecViewProps) {
  const [latest, ...older] = revisions;
  if (!latest) return null;
  return (
    <Card>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Spec · revision {latest.number}
      </h2>
      <SpecRevision revision={latest} />
      {older.map((revision) => (
        <details key={revision.number} className="text-sm">
          <summary className="cursor-pointer rounded-md py-1 text-muted-foreground hover:bg-accent">
            Revision {revision.number}
          </summary>
          <div className="mt-2 flex flex-col gap-3 border-l border-border pl-3">
            <SpecRevision revision={revision} />
          </div>
        </details>
      ))}
    </Card>
  );
}

function SpecRevision({ revision }: { revision: ChefSpecRevision }) {
  return (
    <>
      <h3 className="font-semibold">{revision.title}</h3>
      <p className="whitespace-pre-wrap break-words text-sm">{revision.body}</p>
      <details className="text-sm">
        <summary className="cursor-pointer rounded-md py-1 text-muted-foreground hover:bg-accent">
          Decisions it was written from ({revision.decisions.length})
        </summary>
        <dl className="mt-2 flex flex-col gap-3">
          {revision.decisions.map(({ id, title, answer, comment }) => (
            <div key={id}>
              <dt className="font-medium">
                <span className="mr-2 text-muted-foreground">{id}</span>
                {title}
              </dt>
              <dd className="whitespace-pre-wrap break-words">{answer.text}</dd>
              {answer.note ? <dd className="text-muted-foreground">Note: {answer.note}</dd> : null}
              {comment ? <dd className="text-muted-foreground">Round comment: {comment}</dd> : null}
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}
