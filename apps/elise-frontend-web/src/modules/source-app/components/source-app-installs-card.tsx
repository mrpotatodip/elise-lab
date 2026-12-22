import { useSuspenseQuery } from "@tanstack/react-query";
import { Badge } from "#/components/ui/badge";
import { buttonVariants } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { hydratedTimeZone, useHydrated } from "#/lib/use-hydrated";
import { runnerWhen } from "#/modules/runner";
import { SOURCE_APP_COPY } from "../constants";
import { sourceAppInstallsQuery, sourceAppSlugQuery } from "../hooks";
import { sourceAppInstallUrl } from "../utils";

export function SourceAppInstallsCard() {
  const { data } = useSuspenseQuery(sourceAppInstallsQuery());
  const { data: slug } = useSuspenseQuery(sourceAppSlugQuery());
  const zone = hydratedTimeZone(useHydrated());
  const url = sourceAppInstallUrl(slug);

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div className="grid gap-1.5">
          <CardTitle>{SOURCE_APP_COPY.title}</CardTitle>
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{SOURCE_APP_COPY.description}</p>
        </div>
        {url && (
          <a href={url} rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
            {SOURCE_APP_COPY.installAction}
          </a>
        )}
      </CardHeader>
      <CardContent className="grid gap-4">
        {!url && <p className="text-sm text-muted-foreground">{SOURCE_APP_COPY.noSlug}</p>}
        {data.installs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{SOURCE_APP_COPY.none}</p>
        ) : (
          <ul className="grid gap-3">
            {data.installs.map((install) => (
              <li key={install.installId} className="flex items-center justify-between gap-4 text-sm">
                <span>
                  <span className="block font-medium">Install {install.installId}</span>
                  <span className="block text-xs text-muted-foreground">
                    {install.uninstalledAt === null
                      ? `Installed ${runnerWhen(install.installedAt, zone)}.`
                      : `Uninstalled ${runnerWhen(install.uninstalledAt, zone)}.`}
                  </span>
                </span>
                <Badge variant="neutral">
                  {install.uninstalledAt === null ? SOURCE_APP_COPY.installed : SOURCE_APP_COPY.removed}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
