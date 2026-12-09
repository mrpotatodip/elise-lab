import { useHelpers } from "../hooks/use-helpers";

type HelperStatusProps = { helperId?: string };

export function HelperStatus({ helperId }: HelperStatusProps) {
  const helpers = useHelpers();
  if (!helpers) return null;
  const connected = helpers.filter((helper) => helper.connected && (!helperId || helper.id === helperId));

  return (
    <output className="text-sm text-muted-foreground">
      {connected.length > 0 ? (
        `Agent connected · ${connected.map((helper) => helper.name).join(", ")}`
      ) : (
        <span className="text-destructive">
          No agent connected. Run <code>elise chef run</code> on your Mac.
        </span>
      )}
    </output>
  );
}
