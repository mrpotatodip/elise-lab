import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Badge } from "#/components/ui/badge";
import { buttonVariants } from "#/components/ui/button";
import { SOURCE_APP_COPY } from "../constants";
import { sourceAppInstallsQuery } from "../hooks";

export function SourceAppIntegrationRow() {
  const { data } = useSuspenseQuery(sourceAppInstallsQuery());
  const installed = data.installs.some((install) => install.uninstalledAt === null);
  const action = installed ? SOURCE_APP_COPY.manage : SOURCE_APP_COPY.setUp;

  return (
    <li className="flex flex-wrap items-center justify-between gap-4 py-4">
      <div className="grid gap-1">
        <h2 className="flex items-center gap-3 text-sm font-medium">
          {SOURCE_APP_COPY.name}
          <Badge variant={installed ? "success" : "neutral"}>
            {installed ? SOURCE_APP_COPY.installed : SOURCE_APP_COPY.notInstalled}
          </Badge>
        </h2>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{SOURCE_APP_COPY.summary}</p>
      </div>
      <Link
        to="/settings/integrations/tanstack-source"
        aria-label={`${action} ${SOURCE_APP_COPY.name}`}
        className={buttonVariants({ variant: "outline" })}
      >
        {action}
      </Link>
    </li>
  );
}
