import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { routeTree } from "./routeTree.gen";
import { createQueryClient } from "#/lib/query-client";
import { watchScanEnds } from "#/lib/scan-end-watcher";
import { ShellRouteError, ShellRouteNotFound, ShellRoutePending } from "#/modules/shell";

let stopWatching: (() => void) | undefined;

export function getRouter() {
  const queryClient = createQueryClient();

  const router = createTanStackRouter({
    routeTree,
    context: {
      queryClient,
      user: null,
    },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadDelay: 30,
    defaultPreloadStaleTime: 0,
    defaultPendingMs: 150,
    defaultPendingMinMs: 250,
    defaultPendingComponent: ShellRoutePending,
    defaultErrorComponent: ShellRouteError,
    defaultNotFoundComponent: ShellRouteNotFound,
  });

  // -----
  // Dehydrates the server-populated query cache (e.g. loader query()
  // calls) into the SSR payload and rehydrates it client-side, so hydration
  // reuses that data instead of silently re-fetching from scratch.
  // -----
  setupRouterSsrQueryIntegration({ router, queryClient });

  if (!import.meta.env.SSR && stopWatching === undefined) stopWatching = watchScanEnds(queryClient);

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
