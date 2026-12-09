import type { ChefDocs } from "@repo/contracts/chef";
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button";
import { Tabs, TabsList, TabsPanel, TabsTab } from "#/components/ui/tabs";
import { DocList } from "#/modules/doc";

type SessionAsideProps = { children: ReactNode; docs: ChefDocs; onNoDocs?: () => void };

export function SessionAside({ children, docs, onNoDocs }: SessionAsideProps) {
  return (
    <Tabs defaultValue="decisions" className="flex flex-col gap-3">
      <TabsList>
        <TabsTab value="decisions">Decisions</TabsTab>
        <TabsTab value="docs">Docs</TabsTab>
      </TabsList>
      <TabsPanel value="decisions">{children}</TabsPanel>
      <TabsPanel value="docs" className="flex flex-col items-start gap-3">
        {!docs.imported && onNoDocs ? (
          <>
            <p className="text-sm text-muted-foreground">
              This Codebase's docs are not Imported, so Chef writes no term or ADR. If it has docs, run the import
              script. If it has none, say so here.
            </p>
            <Button variant="outline" onClick={onNoDocs}>
              This Codebase has no docs
            </Button>
          </>
        ) : null}
        <DocList docs={docs} />
      </TabsPanel>
    </Tabs>
  );
}
