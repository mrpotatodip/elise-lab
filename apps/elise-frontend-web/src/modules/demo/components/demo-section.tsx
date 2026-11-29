import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play, RotateCcw, SkipForward } from "lucide-react";
import { useReducedMotion } from "motion/react";
import type { DemoApp } from "@repo/contracts/elise";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { SkeletonBar } from "#/components/ui/skeleton";
import { retryRead } from "#/lib/engine-timeout";
import { useNow } from "#/lib/use-now";
import { ScanFindingsRows, TraceShell, TraceView, scanReplayQuery, type ScanReplaySource } from "#/modules/scan";
import { demoProgress, demoReplay, demoReplayFrame } from "../utils";
import { DemoCredit } from "./demo-credit";
import { DemoReplayReport } from "./demo-replay-report";

type DemoSectionProps = {
  scanId: string;
  app: DemoApp;
  autoPlay: boolean;
  afterReplay?: ReactNode;
  children: ReactNode;
};

type DemoPlaybackProps = Omit<DemoSectionProps, "autoPlay"> & { onAgain: () => void };

type DemoRunProps = DemoPlaybackProps & { source: ScanReplaySource };

function DemoRun({ scanId, app, afterReplay, children, onAgain, source }: DemoRunProps) {
  const [startedAt] = useState(() => Date.now());
  const [skipped, setSkipped] = useState(false);
  const now = useNow();
  const reduce = useReducedMotion();
  const timeline = demoReplay(source.trace, source.findings);
  const elapsed = reduce || skipped ? timeline.durationMs : now - startedAt;
  const { entries, findings, clockMs, done } = demoReplayFrame(timeline, elapsed);

  const trace = (
    <TraceView
      entries={entries}
      candidateFindings={null}
      now={clockMs}
      active={!done}
      failed={false}
      quiet={false}
      empty={<p>Replay starting.</p>}
    />
  );

  return (
    <>
      <DemoCredit app={app} status={demoProgress(entries, findings.length, done)}>
        {done ? (
          <Button variant="outline" onClick={onAgain}>
            <RotateCcw aria-hidden="true" />
            Play again
          </Button>
        ) : (
          <Button variant="outline" onClick={() => setSkipped(true)}>
            <SkipForward aria-hidden="true" />
            Skip to the Report
          </Button>
        )}
      </DemoCredit>
      {!done && (
        <>
          <Card>
            <CardHeader className="gap-1.5">
              <CardTitle>Trace</CardTitle>
              <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                What the stored scan did, played back.
              </p>
            </CardHeader>
            <CardContent>{trace}</CardContent>
          </Card>
          <Card>
            <CardHeader className="gap-1.5">
              <CardTitle>Findings so far</CardTitle>
              <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                In the order the stored scan found them.
              </p>
            </CardHeader>
            <CardContent className="overflow-hidden p-0">
              <ScanFindingsRows findings={findings} live />
            </CardContent>
          </Card>
        </>
      )}
      <DemoReplayReport scanId={scanId} shown={done} />
      {done && (
        <>
          {afterReplay}
          <TraceShell active={false} narrow={false}>
            {trace}
          </TraceShell>
          {children}
        </>
      )}
    </>
  );
}

function DemoPlayback(props: DemoPlaybackProps) {
  const { data, error } = useQuery({ ...scanReplayQuery(props.scanId), retry: retryRead });

  if (data) return <DemoRun {...props} source={data} />;
  if (error) {
    return (
      <>
        <DemoCredit app={props.app}>
          <Button variant="outline" onClick={props.onAgain}>
            Try again
          </Button>
        </DemoCredit>
        <Alert variant="destructive">
          <AlertDescription>We could not load the Replay: {error.message}</AlertDescription>
        </Alert>
        {props.children}
      </>
    );
  }
  return (
    <>
      <DemoCredit app={props.app} status="Replay starting." />
      <SkeletonBar className="h-64" />
    </>
  );
}

export function DemoSection({ autoPlay, ...props }: DemoSectionProps) {
  const [run, setRun] = useState(0);

  if (!autoPlay && run === 0) {
    return (
      <>
        <DemoCredit app={props.app}>
          <Button variant="outline" onClick={() => setRun(1)}>
            <Play aria-hidden="true" />
            Play the Replay
          </Button>
        </DemoCredit>
        {props.children}
      </>
    );
  }

  return <DemoPlayback key={run} {...props} onAgain={() => setRun(run + 1)} />;
}
