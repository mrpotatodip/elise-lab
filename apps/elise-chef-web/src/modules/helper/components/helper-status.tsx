import { chefHelperTooOldFor, chefTooOldText } from "@repo/contracts/chef";
import { useHelpers } from "../hooks/use-helpers";

type HelperStatusProps = { helperId?: string };

export function HelperStatus({ helperId }: HelperStatusProps) {
  const helpers = useHelpers();
  if (!helpers) return null;
  const connected = helpers.filter((helper) => helper.connected && (!helperId || helper.id === helperId));

  const tooOld = [...new Set(connected.flatMap((helper) => chefHelperTooOldFor(helper.protocol)))];

  return (
    <output className="flex flex-col gap-1 text-sm text-muted-foreground">
      {connected.length > 0 ? (
        <span>{`Agent connected · ${connected.map((helper) => helper.name).join(", ")}`}</span>
      ) : (
        <span className="text-destructive">
          No agent connected. Run <code>elise chef run</code> on your Mac.
        </span>
      )}
      {tooOld.map((kind) => (
        <span key={kind} className="text-destructive">
          {chefTooOldText(kind)}
        </span>
      ))}
    </output>
  );
}
