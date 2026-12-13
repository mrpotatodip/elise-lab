import { Markdown as TanStackMarkdown, type MarkdownComponents } from "@tanstack/markdown/react";
import { safeHref } from "#/lib/safe-href";
import { cn } from "#/lib/utils";

const HEADING = "font-semibold";

const components = {
  h1: ({ children }) => <h4 className={cn(HEADING, "text-[15px]")}>{children}</h4>,
  h2: ({ children }) => <h4 className={cn(HEADING, "text-[15px]")}>{children}</h4>,
  h3: ({ children }) => <h5 className={HEADING}>{children}</h5>,
  h4: ({ children }) => <h6 className={HEADING}>{children}</h6>,
  h5: ({ children }) => <h6 className={HEADING}>{children}</h6>,
  h6: ({ children }) => <h6 className={HEADING}>{children}</h6>,
  ul: (props) => <ul {...props} className="flex list-disc flex-col gap-1 pl-5" />,
  ol: (props) => <ol {...props} className="flex list-decimal flex-col gap-1 pl-5" />,
  blockquote: (props) => <blockquote {...props} className="border-l-2 border-border pl-3 text-muted-foreground" />,
  hr: () => <hr className="border-border" />,
  a: ({ children, href }) => {
    const opens = safeHref(href);
    return opens ? (
      <a href={opens} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    );
  },
  img: ({ alt }) => <span>{alt}</span>,
  code: (props) => <code {...props} className="rounded bg-accent px-1 font-mono text-[13px]" />,
  pre: (props) => (
    <pre
      {...props}
      className="overflow-x-auto rounded-lg bg-accent p-3 text-[13px] [&_code]:bg-transparent [&_code]:p-0"
    />
  ),
  table: (props) => (
    <div className="overflow-x-auto">
      <table {...props} className="w-full border-collapse text-left" />
    </div>
  ),
  th: (props) => <th {...props} className="border border-border px-2 py-1 align-bottom font-medium" />,
  td: (props) => <td {...props} className="border border-border px-2 py-1 align-top" />,
} satisfies MarkdownComponents;

type MarkdownProps = { children: string; className?: string };

export function Markdown({ children, className }: MarkdownProps) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2 break-words text-sm", className)}>
      <TanStackMarkdown components={components}>{children}</TanStackMarkdown>
    </div>
  );
}
