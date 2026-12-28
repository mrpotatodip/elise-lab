import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { orNotFound } from "#/lib/or-not-found";
import {
  SourcePullError,
  SourcePullLinkSchema,
  SourcePullNotFound,
  SourcePullPage,
  sourcePullQuery,
} from "#/modules/source-app";

export const Route = createFileRoute("/source-app/pull")({
  head: () => ({ meta: [{ title: "Pull request check · Elise" }] }),
  validateSearch: SourcePullLinkSchema,
  beforeLoad: ({ context, search }) => {
    if (search.pr === undefined) throw notFound();
    if (context.user?.twoFactorSetupRequired) throw redirect({ to: "/two-factor-setup" });
    if (!context.user) {
      const query = new URLSearchParams({ install: search.install, repo: search.repo, pr: String(search.pr) });
      throw redirect({ to: "/signin", search: { redirect: `/source-app/pull?${query.toString()}` } });
    }
    return { pull: search };
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context }) => context.queryClient.query(sourcePullQuery(context.pull)).catch(orNotFound),
  errorComponent: SourcePullError,
  notFoundComponent: SourcePullNotFound,
  component: PullPage,
});

function PullPage() {
  const { pull } = Route.useRouteContext();
  return <SourcePullPage search={pull} />;
}
