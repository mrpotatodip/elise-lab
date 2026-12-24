import { Suspense } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { hasAccessPower } from "@repo/contracts/elise";
import { ShellPageHeader } from "#/modules/shell";
import {
  SOURCE_APP_POWER,
  SourceAppInstallsCard,
  sourceAppInstallsQuery,
  SourceRepoChecks,
  sourceAppSlugQuery,
} from "#/modules/source-app";

export const Route = createFileRoute("/_app/settings/integrations/tanstack-source")({
  head: () => ({ meta: [{ title: "TanStack Source · Elise" }] }),
  beforeLoad: ({ context }) => {
    if (!hasAccessPower(context.user?.powers ?? [], SOURCE_APP_POWER)) throw redirect({ to: "/overview" });
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.query(sourceAppInstallsQuery()),
      context.queryClient.query(sourceAppSlugQuery()),
    ]);
  },
  component: SourceAppPage,
});

function SourceAppPage() {
  return (
    <>
      <ShellPageHeader
        title="TanStack Source"
        description="Repositories on TanStack Source that Elise is installed on."
      />
      <Suspense fallback={null}>
        <SourceAppInstallsCard />
      </Suspense>
      <Suspense fallback={null}>
        <SourceRepoChecks />
      </Suspense>
    </>
  );
}
