import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronUp } from "lucide-react";
import type { FindingPlain } from "@repo/contracts/elise";
import { Badge } from "#/components/ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "#/components/ui/collapsible";
import { cn } from "#/lib/utils";
import {
  DETAIL_HEADINGS,
  DEVELOPER_TITLES,
  DEVELOPER_TITLES_BESIDE_PLAIN,
  SCAN_FINDING_STATE_COPY,
} from "../constants";
import type { Finding, FindingDetail } from "../schemas";
import { findingExposureNotes, scanFindingPrompt } from "../utils";
import { ScanEvidence } from "./scan-evidence";
import { ScanFindingCopy } from "./scan-finding-copy";
import { ScanAttackPath } from "./scan-attack-path";

function StatusReused({ scanId }: { scanId: string | null | undefined }) {
  if (!scanId) return null;
  return (
    <span>
      Status kept from{" "}
      <Link to="/scans/$scanId" params={{ scanId }} className="underline underline-offset-2">
        an earlier Scan
      </Link>{" "}
      of this commit
    </span>
  );
}

type SectionProps = { title: string; children: string | null | undefined; mono?: boolean };

function Section({ title, children, mono = false }: SectionProps) {
  if (!children) return null;
  return (
    <div className="grid content-start gap-1">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{title}</h3>
      <p className={cn("whitespace-pre-wrap text-sm leading-relaxed", mono && "font-mono text-[13px]")}>{children}</p>
    </div>
  );
}

const SHEET_TONE = {
  danger: "text-status-danger/80",
  success: "text-status-success/80",
  warning: "text-status-warning/80",
  neutral: "text-muted-foreground",
} as const;

function ExposureNotes({ detail }: { detail: FindingDetail }) {
  const notes = findingExposureNotes(detail);
  if (notes.length === 0) return null;
  return (
    <div className="grid gap-1 text-sm leading-relaxed text-muted-foreground">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

type SheetSectionProps = {
  title: string;
  tone: keyof typeof SHEET_TONE;
  code?: boolean;
  children: string | null | undefined;
};

function SheetSection({ title, tone, code = false, children }: SheetSectionProps) {
  if (!children) return null;
  return (
    <section className="grid content-start gap-2">
      <h3 className={cn("text-xs font-medium uppercase tracking-wider", SHEET_TONE[tone])}>{title}</h3>
      {code ? (
        <ScanEvidence text={children} />
      ) : (
        <p className="whitespace-pre-wrap text-[15px] leading-[1.65] text-foreground">{children}</p>
      )}
    </section>
  );
}

type ScanFindingDetailProps = {
  finding: Finding;
  layout?: "table" | "sheet";
};

type PlainSectionsProps = { finding: Finding; plain: FindingPlain };

function PlainSections({ finding, plain }: PlainSectionsProps) {
  const prompt = scanFindingPrompt(finding);
  const confirmed = finding.state !== "needs_validation";
  return (
    <div className="grid gap-6">
      <p className="text-base font-medium leading-relaxed text-foreground">{plain.summary}</p>
      <SheetSection title="Who could do it" tone="warning">
        {plain.who}
      </SheetSection>
      <SheetSection title={DETAIL_HEADINGS.harm} tone="danger">
        {plain.what_happens}
      </SheetSection>
      <ScanAttackPath finding={finding} />
      {confirmed ? (
        <div className="grid gap-4">
          <SheetSection title={DETAIL_HEADINGS.fix} tone="success">
            {plain.fix}
          </SheetSection>
          {prompt && <ScanFindingCopy text={prompt} />}
        </div>
      ) : (
        <SheetSection title="What to check" tone="warning">
          {plain.check}
        </SheetSection>
      )}
    </div>
  );
}

type DeveloperDetailsProps = { finding: Finding; children: ReactNode };

function DeveloperDetails({ finding, children }: DeveloperDetailsProps) {
  const { detail } = finding;
  if (!detail) return null;
  return (
    <Collapsible className="border-t pt-4">
      <CollapsibleTrigger className="group flex min-h-8 w-full items-center justify-between gap-3 rounded-sm text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Details for developers
        <ChevronUp
          aria-hidden="true"
          className="size-4 shrink-0 rotate-180 text-muted-foreground transition-transform group-data-[panel-open]:rotate-0"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="grid gap-6 pt-4">
          {children}
          <span className="text-xs text-muted-foreground">
            Type <Badge variant="outline">{detail.class}</Badge>
          </span>
          <span className="text-xs text-muted-foreground">
            <StatusReused scanId={detail.statusReusedFrom} />
          </span>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

const developerTitlesOf = (finding: Finding) =>
  finding.detail?.plain ? DEVELOPER_TITLES_BESIDE_PLAIN : DEVELOPER_TITLES;

type SheetDeveloperSectionsProps = { finding: Finding };

function SheetDeveloperSections({ finding }: SheetDeveloperSectionsProps) {
  const { detail } = finding;
  if (!detail) return null;
  const prompt = scanFindingPrompt(finding);
  const titles = developerTitlesOf(finding);
  return (
    <>
      <ExposureNotes detail={detail} />
      <SheetSection title={titles.impact} tone="danger">
        {detail.impact}
      </SheetSection>
      <SheetSection title="Evidence in the code" tone="neutral" code>
        {detail.evidence}
      </SheetSection>
      {detail.fix && (
        <div className="grid gap-4">
          <SheetSection title={titles.fix} tone="success">
            {detail.fix}
          </SheetSection>
          {prompt && !detail.plain && <ScanFindingCopy text={prompt} />}
        </div>
      )}
      {finding.state === "needs_validation" ? (
        <SheetSection title={titles.needs} tone="warning">
          {detail.needs}
        </SheetSection>
      ) : (
        !detail.plain && (
          <SheetSection title="Who could exploit it" tone="warning">
            {detail.actor}
          </SheetSection>
        )
      )}
    </>
  );
}

export function ScanFindingDetail({ finding, layout = "table" }: ScanFindingDetailProps) {
  const { detail } = finding;
  if (!detail) return null;
  const state = SCAN_FINDING_STATE_COPY[finding.state];

  if (detail.plain && layout === "sheet") {
    return (
      <div className="grid gap-8">
        <PlainSections finding={finding} plain={detail.plain} />
        <DeveloperDetails finding={finding}>
          <SheetDeveloperSections finding={finding} />
        </DeveloperDetails>
      </div>
    );
  }

  if (layout === "sheet") {
    return (
      <div className="grid gap-8">
        <SheetDeveloperSections finding={finding} />
      </div>
    );
  }

  if (detail.plain) {
    return (
      <div className="grid gap-6 px-5 py-4">
        <PlainSections finding={finding} plain={detail.plain} />
        <DeveloperDetails finding={finding}>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="lg:col-span-2">
              <ExposureNotes detail={detail} />
            </div>
            <Section title={DEVELOPER_TITLES_BESIDE_PLAIN.impact}>{detail.impact}</Section>
            <Section title={DEVELOPER_TITLES_BESIDE_PLAIN.fix}>{detail.fix}</Section>
            <Section title="Evidence in the code" mono>
              {detail.evidence}
            </Section>
            {finding.state === "needs_validation" && (
              <Section title={DEVELOPER_TITLES_BESIDE_PLAIN.needs}>{detail.needs}</Section>
            )}
          </div>
        </DeveloperDetails>
        <span className="text-xs text-muted-foreground">{state.note}</span>
      </div>
    );
  }

  return (
    <div className="grid gap-4 px-5 py-4 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <ExposureNotes detail={detail} />
      </div>
      <Section title="What could happen">{detail.impact}</Section>
      <Section title="Suggested fix">{detail.fix}</Section>
      <Section title="Evidence in the code" mono>
        {detail.evidence}
      </Section>
      {finding.state === "needs_validation" ? (
        <Section title="What a person should check">{detail.needs}</Section>
      ) : (
        <Section title="Who could exploit it">{detail.actor}</Section>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground lg:col-span-2">
        <span>
          Type <Badge variant="outline">{detail.class}</Badge>
        </span>
        <span>{state.note}</span>
        <StatusReused scanId={detail.statusReusedFrom} />
      </div>
    </div>
  );
}
