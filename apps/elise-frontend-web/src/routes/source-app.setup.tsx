import { createFileRoute, redirect } from "@tanstack/react-router";
import { hasAccessPower } from "@repo/contracts/elise";
import { SOURCE_APP_POWER, SourceAppSetup, SourceAppSetupSearchSchema } from "#/modules/source-app";

export const Route = createFileRoute("/source-app/setup")({
  head: () => ({ meta: [{ title: "Connect the TanStack Source app · Elise" }] }),
  validateSearch: SourceAppSetupSearchSchema,
  beforeLoad: ({ context, search }) => {
    if (context.user?.twoFactorSetupRequired) throw redirect({ to: "/two-factor-setup" });
    if (!context.user) {
      const query = new URLSearchParams();
      if (search.code) query.set("code", search.code);
      if (search.install) query.set("install", search.install);
      const text = query.toString();
      throw redirect({ to: "/signin", search: { redirect: text ? `/source-app/setup?${text}` : "/source-app/setup" } });
    }
    if (!hasAccessPower(context.user.powers, SOURCE_APP_POWER)) throw redirect({ to: "/overview" });
    return { accountName: context.user.accountName };
  },
  component: SetupPage,
});

function SetupPage() {
  const { code } = Route.useSearch();
  const { accountName } = Route.useRouteContext();
  return <SourceAppSetup code={code} accountName={accountName} />;
}
