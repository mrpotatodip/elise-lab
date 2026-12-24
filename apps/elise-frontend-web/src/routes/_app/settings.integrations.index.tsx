import { createFileRoute, redirect } from "@tanstack/react-router";
import { hasAccessPower } from "@repo/contracts/elise";
import { SettingsIntegrationsPage } from "#/modules/settings";
import { SOURCE_APP_POWER, sourceAppInstallsQuery } from "#/modules/source-app";

export const Route = createFileRoute("/_app/settings/integrations/")({
  head: () => ({ meta: [{ title: "Integrations · Elise" }] }),
  beforeLoad: ({ context }) => {
    if (!hasAccessPower(context.user?.powers ?? [], SOURCE_APP_POWER)) throw redirect({ to: "/overview" });
  },
  loader: ({ context }) => context.queryClient.query(sourceAppInstallsQuery()),
  component: SettingsIntegrationsPage,
});
