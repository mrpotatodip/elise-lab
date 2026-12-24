import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/settings/source-app")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/integrations/tanstack-source" });
  },
});
