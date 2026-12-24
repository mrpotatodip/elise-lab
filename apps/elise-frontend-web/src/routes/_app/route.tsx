import { createFileRoute, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { retryRead } from "#/lib/engine-timeout";
import { useHydrated } from "#/lib/use-hydrated";
import { useNow } from "#/lib/use-now";
import { hasOwnReport, useGettingStartedFlag } from "#/modules/getting-started";
import { runnerShownState, runnersQuery } from "#/modules/runner";
import { ScanNewDialog, scansQuery, scanSidebarItems } from "#/modules/scan";
import { hasAccessPower, isWatcher } from "@repo/contracts/elise";
import { ShellFrame } from "#/modules/shell";
import { SOURCE_APP_POWER } from "#/modules/source-app";
import { groupsQuery, teamQuery, TeamOwnershipOffer } from "#/modules/team";

export const Route = createFileRoute("/_app")({
  beforeLoad: ({ context, location }) => {
    if (!context.user) throw redirect({ to: "/signin" });
    if (context.user.twoFactorSetupRequired) throw redirect({ to: "/two-factor-setup" });
    if (isWatcher(context.user.powers) && !location.pathname.startsWith("/summary")) throw redirect({ to: "/summary" });
  },
  loader: ({ context }) => {
    const powers = context.user?.powers ?? [];
    if (isWatcher(powers)) return null;
    return Promise.all([
      context.queryClient.query({ ...scansQuery(), staleTime: "static" }),
      hasAccessPower(powers, "company:runners:create")
        ? context.queryClient.query({ ...runnersQuery(), staleTime: "static" })
        : null,
    ]);
  },
  component: AppLayout,
});

function AppLayout() {
  const { user } = Route.useRouteContext();
  const hydrated = useHydrated();
  const showDashboard = !isWatcher(user?.powers ?? []);
  const { data } = useQuery({ ...scansQuery(), enabled: showDashboard, retry: retryRead });
  const { repos, repoCount, running, total } = scanSidebarItems(data?.scans ?? []);
  const showTeam = hasAccessPower(user?.powers ?? [], "company:team:members:read");
  const { data: team } = useQuery({ ...teamQuery(), enabled: showTeam, retry: retryRead });
  const { data: groups } = useQuery({ ...groupsQuery(), enabled: showTeam, retry: retryRead });
  const showRunners = showDashboard && hasAccessPower(user?.powers ?? [], "company:runners:create");
  const { data: runners } = useQuery({ ...runnersQuery(), enabled: showRunners, retry: retryRead });
  const now = useNow();
  const pairedRunners = (runners ?? []).filter((runner) => runner.state === "connected");
  const runnersRunning = pairedRunners.filter((runner) => runnerShownState(runner, now) === "connected").length;
  const [, setDismissed] = useGettingStartedFlag(user?.accountId ?? "", "dismissed");
  const showGettingStarted = showRunners && !!runners && !!data && !hasOwnReport(data.scans);
  const pageHasOwnPrimary = useRouterState({
    select: ({ location }) =>
      ["/repos/", "/scans/", "/overview", "/settings/plan", "/settings/security"].some((path) =>
        location.pathname.startsWith(path),
      ),
  });

  return (
    <ShellFrame
      accountName={user?.accountName ?? ""}
      userName={user?.name ?? ""}
      email={user?.email ?? ""}
      scanCount={total}
      scansMore={Boolean(data?.nextCursor)}
      running={running}
      repos={repos}
      repoCount={repoCount}
      showTeam={showTeam}
      memberCount={hydrated ? (team?.members.length ?? null) : null}
      groupCount={hydrated ? (groups?.length ?? null) : null}
      showRunners={showRunners}
      showPlan={showDashboard && hasAccessPower(user?.powers ?? [], "company:plan:read")}
      showSignals={showDashboard && hasAccessPower(user?.powers ?? [], "company:signals:update")}
      showIntegrations={showDashboard && hasAccessPower(user?.powers ?? [], SOURCE_APP_POWER)}
      runnersPaired={pairedRunners.length}
      runnersRunning={runnersRunning}
      showDashboard={showDashboard}
      showGettingStarted={showGettingStarted}
      onReopenGettingStarted={() => setDismissed(false)}
      actions={showDashboard ? <ScanNewDialog variant={pageHasOwnPrimary ? "outline" : "default"} /> : undefined}
    >
      <TeamOwnershipOffer />
      <Outlet />
    </ShellFrame>
  );
}
