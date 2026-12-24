import { Suspense } from "react";
import { Card, CardContent } from "#/components/ui/card";
import { ShellPageHeader } from "#/modules/shell";
import { SourceAppIntegrationRow } from "#/modules/source-app";

export function SettingsIntegrationsPage() {
  return (
    <>
      <ShellPageHeader title="Integrations" description="Connect Elise to the services your team already uses." />
      <Card>
        <CardContent className="py-2">
          <ul className="divide-y">
            <Suspense fallback={null}>
              <SourceAppIntegrationRow />
            </Suspense>
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
