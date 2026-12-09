import type { ChefSpecRevision } from "@repo/contracts/chef";
import { AnswerText } from "#/components/ui/answer-text";
import { Badge } from "#/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { Markdown } from "#/components/ui/markdown";

type SpecViewProps = { revisions: readonly ChefSpecRevision[] };

const SUMMARY =
  "cursor-pointer rounded-md px-1 py-1 text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function SpecView({ revisions }: SpecViewProps) {
  const [latest, ...older] = revisions;
  if (!latest) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>Spec</CardTitle>
          <Badge variant="neutral">Revision {latest.number}</Badge>
        </div>
        <CardDescription>{latest.title}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <SpecRevision revision={latest} />
        {older.map((revision) => (
          <details key={revision.number} className="text-sm">
            <summary className={SUMMARY}>Revision {revision.number}</summary>
            <div className="mt-2 flex flex-col gap-3 border-l border-border pl-3">
              <h3 className="font-semibold">{revision.title}</h3>
              <SpecRevision revision={revision} />
            </div>
          </details>
        ))}
      </CardContent>
    </Card>
  );
}

function SpecRevision({ revision }: { revision: ChefSpecRevision }) {
  return (
    <>
      <Markdown>{revision.body}</Markdown>
      <details className="text-sm">
        <summary className={SUMMARY}>Decisions it was written from ({revision.decisions.length})</summary>
        <dl className="mt-2 flex flex-col gap-3">
          {revision.decisions.map(({ id, title, answer, comment }) => (
            <div key={id}>
              <dt className="font-medium">
                <span className="mr-2 font-mono text-xs font-normal text-muted-foreground">{id}</span>
                {title}
              </dt>
              <dd>
                <AnswerText answer={answer} />
              </dd>
              {answer.note ? <dd className="text-muted-foreground">Note: {answer.note}</dd> : null}
              {comment ? <dd className="text-muted-foreground">Round comment: {comment}</dd> : null}
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}
