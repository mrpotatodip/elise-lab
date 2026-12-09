import type { ChefDocs } from "@repo/contracts/chef";
import type { ReactNode } from "react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "#/components/ui/tabs";
import { DocList } from "#/modules/doc";

type SessionAsideProps = { children: ReactNode; docs: ChefDocs };

export function SessionAside({ children, docs }: SessionAsideProps) {
  return (
    <Tabs defaultValue="decisions" className="flex flex-col gap-3">
      <TabsList>
        <TabsTab value="decisions">Decisions</TabsTab>
        <TabsTab value="docs">Docs</TabsTab>
      </TabsList>
      <TabsPanel value="decisions">{children}</TabsPanel>
      <TabsPanel value="docs">
        <DocList docs={docs} />
      </TabsPanel>
    </Tabs>
  );
}
