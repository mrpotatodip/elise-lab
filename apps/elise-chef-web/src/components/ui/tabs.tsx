import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "#/lib/utils";

export const Tabs = TabsPrimitive.Root;
export const TabsPanel = TabsPrimitive.Panel;

export function TabsList({ className, ...props }: TabsPrimitive.List.Props) {
  return <TabsPrimitive.List className={cn("flex gap-4 border-b border-border", className)} {...props} />;
}

export function TabsTab({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      className={cn(
        "-mb-px border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-active:border-foreground data-active:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
