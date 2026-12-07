import type { ComponentProps } from "react";
import { TabsTab } from "@ui-sdk/react/tabs";

type FileTabProps = Omit<ComponentProps<typeof TabsTab>, "className">;

export function FileTab(props: FileTabProps) {
  return (
    <TabsTab
      className="inline-flex h-8 items-center gap-2 rounded-lg border border-transparent px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:border-primary/30 data-[selected]:bg-primary/12 data-[selected]:text-primary-ink [&_svg]:size-3.5"
      {...props}
    />
  );
}
