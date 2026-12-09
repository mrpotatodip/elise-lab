import { chefHelperTooOldFor, chefTooOldText } from "@repo/contracts/chef";
import { Badge } from "#/components/ui/badge";
import { useHelpers } from "../hooks/use-helpers";

type HelperStatusProps = { helperId?: string };

const Dot = () => <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />;

export function HelperStatus({ helperId }: HelperStatusProps) {
  const helpers = useHelpers();
  if (!helpers) return null;
  const connected = helpers.filter((helper) => helper.connected && (!helperId || helper.id === helperId));

  const tooOld = [...new Set(connected.flatMap((helper) => chefHelperTooOldFor(helper.protocol)))];

  return (
    <output className="flex flex-wrap items-center gap-2 text-sm">
      {connected.length > 0 ? (
        <Badge variant="success">
          <Dot />
          {`Agent connected · ${connected.map((helper) => helper.name).join(", ")}`}
        </Badge>
      ) : (
        <Badge variant="destructive">
          <Dot />
          <span>
            No agent connected. Run <code className="font-mono">elise chef run</code> on your Mac.
          </span>
        </Badge>
      )}
      {tooOld.map((kind) => (
        <Badge key={kind} variant="destructive" className="whitespace-normal">
          {chefTooOldText(kind)}
        </Badge>
      ))}
    </output>
  );
}
