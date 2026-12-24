import { useSuspenseQuery } from "@tanstack/react-query";
import { buttonVariants } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { hydratedTimeZone, useHydrated } from "#/lib/use-hydrated";
import { runnerWhen } from "#/modules/runner";
import { ShellPageHeader } from "#/modules/shell";
import { SOURCE_APP_COPY, SOURCE_CAP_HELP_ID } from "../constants";
import { sourceAppInstallsQuery, sourceAppSlugQuery } from "../hooks";
import { sourceAppInstallUrl, sourceInstallName } from "../utils";
import { SourceInstallCard } from "./source-install-card";

export function SourceAppPage() {
  const { data } = useSuspenseQuery(sourceAppInstallsQuery());
  const { data: slug } = useSuspenseQuery(sourceAppSlugQuery());
  const zone = hydratedTimeZone(useHydrated());
  const url = sourceAppInstallUrl(slug);
  const active = data.installs.filter((install) => install.uninstalledAt === null);
  const removed = data.installs.flatMap(({ installId, uninstalledAt }) =>
    uninstalledAt === null ? [] : [{ installId, uninstalledAt }],
  );

  return (
    <>
      <ShellPageHeader title={SOURCE_APP_COPY.name} description={SOURCE_APP_COPY.description}>
        {url && active.length > 0 && (
          <a href={url} rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
            {SOURCE_APP_COPY.installAnother}
          </a>
        )}
      </ShellPageHeader>
      {active.length === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{SOURCE_APP_COPY.noneTitle}</CardTitle>
          </CardHeader>
          <CardContent className="grid justify-items-start gap-4">
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              {url ? SOURCE_APP_COPY.noneHint : SOURCE_APP_COPY.noSlug}
            </p>
            {url && (
              <a href={url} rel="noreferrer" className={buttonVariants()}>
                {SOURCE_APP_COPY.installAction}
              </a>
            )}
          </CardContent>
        </Card>
      )}
      {active.map((install) => (
        <SourceInstallCard key={install.installId} install={install} />
      ))}
      {active.length > 0 && (
        <div className="grid max-w-copy gap-1 text-sm leading-relaxed text-muted-foreground">
          <p id={SOURCE_CAP_HELP_ID}>{SOURCE_APP_COPY.capHint}</p>
          <p>{SOURCE_APP_COPY.uninstallHint}</p>
        </div>
      )}
      {removed.length > 0 && (
        <section aria-label={SOURCE_APP_COPY.removedTitle} className="grid gap-1 text-sm text-muted-foreground">
          <h2 className="font-medium">{SOURCE_APP_COPY.removedTitle}</h2>
          <ul>
            {removed.map(({ installId, uninstalledAt }) => (
              <li key={installId}>
                {sourceInstallName(installId, [])}, uninstalled {runnerWhen(uninstalledAt, zone)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
