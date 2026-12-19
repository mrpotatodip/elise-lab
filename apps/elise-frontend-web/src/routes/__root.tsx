import { HeadContent, Scripts, createRootRouteWithContext } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { Toaster } from "#/components/ui/sonner";
import { sessionQuery, type SessionUser } from "#/modules/auth";
import { ShellRouteNotFound, themeInitScript } from "#/modules/shell";
import appCss from "../styles/globals.css?url";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient; user: SessionUser | null }>()({
  beforeLoad: async ({ context }) => ({ user: await context.queryClient.query(sessionQuery()) }),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Elise" },
      {
        name: "description",
        content:
          "Security findings that stay fixed. Your coding agent runs the audit on your computer. Elise remembers every finding, re-checks each fix and tells you whether a commit can ship.",
      },
      { name: "theme-color", content: "#f1f2f4" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.json" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png" },
      { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16.png" },
      { rel: "icon", sizes: "any", href: "/favicon.ico" },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: () => (
    <main id="main" ref={titleNotFound}>
      <ShellRouteNotFound />
    </main>
  ),
});

function titleNotFound(node: HTMLElement | null) {
  if (node) document.title = "Page not found · Elise";
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <HeadContent />
      </head>
      <body className="font-sans antialiased [overflow-wrap:anywhere]">
        {children}
        <Toaster />
        <Scripts />
      </body>
    </html>
  );
}
