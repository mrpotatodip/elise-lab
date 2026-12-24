import { Suspense } from "react";
import { Card } from "#/components/ui/card";
import { SkeletonBar } from "#/components/ui/skeleton";
import { ShellPageHeader } from "#/modules/shell";
import { SourceAppIntegrationRow } from "#/modules/source-app";

export function SettingsIntegrationsPage() {
  return (
    <>
      <ShellPageHeader title="Integrations" description="Connect Elise to the services your team already uses." />
      <Card>
        <ul className="divide-y">
          <Suspense
            fallback={
              <li className="px-5 py-5">
                <SkeletonBar className="h-16 w-full" />
              </li>
            }
          >
            <SourceAppIntegrationRow />
          </Suspense>
        </ul>
      </Card>
      <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
        Repositories on GitHub and GitLab need no setup here. Your Runner reads them with the git login on its computer.
      </p>
    </>
  );
}
