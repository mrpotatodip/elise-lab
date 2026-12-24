import { createFileRoute, redirect } from "@tanstack/react-router";
import { hasAccessPower } from "@repo/contracts/elise";
import { SOURCE_APP_POWER, sourceAppInstallsQuery, SourceAppPage, sourceAppSlugQuery } from "#/modules/source-app";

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
