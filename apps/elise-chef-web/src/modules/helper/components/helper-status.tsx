import { useHelpers } from "../hooks/use-helpers";

export function HelperStatus() {
  const helpers = useHelpers();
  if (!helpers) return null;
  const connected = helpers.filter((helper) => helper.connected);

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
