import type { ChefDocs } from "@repo/contracts/chef";
import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "#/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { DocList } from "#/modules/doc";

type SessionAsideProps = { children: ReactNode; docs: ChefDocs; docsSetup?: ReactNode };

export function SessionAside({ children, docs, docsSetup }: SessionAsideProps) {
  return (
    <Tabs defaultValue="decisions">
      <Card>
        <CardHeader className="pb-7">
          <TabsList>
            <TabsTrigger value="decisions">Decisions</TabsTrigger>
            <TabsTrigger value="docs">Docs</TabsTrigger>
          </TabsList>
        </CardHeader>
        <CardContent className="max-h-[calc(100svh-12rem)] overflow-y-auto">
          <TabsContent value="decisions">{children}</TabsContent>
          <TabsContent value="docs" className="flex flex-col items-start gap-4">
            {docs.imported ? null : docsSetup}
            <DocList docs={docs} />
          </TabsContent>
        </CardContent>
      </Card>
    </Tabs>
  );
}
