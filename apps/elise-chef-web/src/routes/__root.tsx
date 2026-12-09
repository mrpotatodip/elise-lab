import type { QueryClient } from "@tanstack/react-query";
import { HeadContent, Link, Scripts, createRootRouteWithContext } from "@tanstack/react-router";
import { Toaster } from "#/components/ui/sonner";
import appCss from "../styles/globals.css?url";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Chef" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="bg-background font-sans text-foreground antialiased [overflow-wrap:anywhere]">
        <nav className="flex items-center gap-4 border-b border-border px-6 py-2 text-sm">
          <Link to="/" className="hover:underline">
            Sessions
          </Link>
          <Link to="/instructions" className="hover:underline">
            Instructions
          </Link>
          <Link to="/tokens" className="hover:underline">
            Tokens
          </Link>
        </nav>
        {children}
        <Toaster />
        <Scripts />
      </body>
    </html>
  );
}
