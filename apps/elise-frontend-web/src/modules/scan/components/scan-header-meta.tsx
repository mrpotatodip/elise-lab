import { Link } from "@tanstack/react-router";
import { ChevronRight, ExternalLink, FileArchive, FolderGit2, GitBranch } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { repoCommitUrl, repoSiteName } from "#/lib/repo-site-name";
import { useHydrated } from "#/lib/use-hydrated";
import { useNow } from "#/lib/use-now";
import { SCAN_PROFILE_NAMES } from "../constants";
import type { ScanStatus } from "../schemas";
import { hasScanComparison, scanArchiveNote, scanDuration, scanShowsCoverage, scanStarterInStatus } from "../utils";
import { ScanChain } from "./scan-chain";
import { ScanFirstLink } from "./scan-first-link";
import { ScanStatusBadge } from "./scan-status-badge";
import { ScanTime } from "./scan-time";

const CHIP = "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-md border bg-card px-3 text-sm";
const CHIP_LINK = `${CHIP} transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`;
const ICON_LINK =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const TEXT_LINK =
  "inline-flex min-h-6 items-center gap-1 rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const githubUrl = (repo: string) => repo.replace(/\.git$/, "").replace(/\/$/, "");

// -----
// Which branch the scan read, laid out as on the branch page: a chip, and
// beside it a way to open that branch on its code host. For a scan with a tracked
// branch the chip is the way to that branch's history. A scan of a pasted
// commit has no branch: it is a one-off scan, so it says so and links to the
// repository's history instead.
// -----
function ScanBranchRow({ scan }: { scan: ScanStatus }) {
  const label = scan.branch ?? scan.ref;
  const zip = scanArchiveNote(scan.archive);

  // -----
  // An upload Scan read one zip of an app: the chip names the zip (or says
  // the file is gone) and leads to the app's History. It has no page
  // elsewhere to open.
  // -----
  if (zip !== null) {
    const chip = (
      <>
        <FileArchive aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate" title={zip}>
          {zip}
        </span>
      </>
    );
    return (
      <div className="flex min-w-0 items-center gap-2">
        {scan.branchId ? (
          <Link
            to="/repos/$repoId/branches/$branchId"
            params={{ repoId: scan.repoId, branchId: scan.branchId }}
            className={CHIP_LINK}
            title="Open this app's history"
          >
            {chip}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="sr-only">, open this app's history</span>
          </Link>
        ) : (
          <span className={CHIP}>{chip}</span>
        )}
      </div>
    );
  }

  if (!label && !scan.commitSha) return null;

  if (!label) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <span
          className={CHIP}
          title="A one-off scan of this commit. Its findings count toward the commit's answer but are not added to a branch's findings."
        >
          <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          One-off scan
        </span>
        <Link to="/repos/$repoId" params={{ repoId: scan.repoId }} className={TEXT_LINK}>
          <FolderGit2 aria-hidden="true" className="size-3.5" />
          Repository history
        </Link>
      </div>
    );
  }

  const chip = (
    <>
      <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate font-mono" title={label}>
        {label}
      </span>
    </>
  );

  return (
    <div className="flex min-w-0 items-center gap-2">
      {scan.branchId ? (
        <Link
          to="/repos/$repoId/branches/$branchId"
          params={{ repoId: scan.repoId, branchId: scan.branchId }}
          className={CHIP_LINK}
          title="Open this branch's history"
        >
          {chip}
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="sr-only">, open this branch's history</span>
        </Link>
      ) : (
        <span className={CHIP}>{chip}</span>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <a
              href={`${githubUrl(scan.repo)}/tree/${encodeURI(label)}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open this branch on ${repoSiteName(scan.repo)}`}
              className={ICON_LINK}
            />
          }
        >
          <ExternalLink aria-hidden="true" className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Open this branch on {repoSiteName(scan.repo)}</TooltipContent>
      </Tooltip>
    </div>
  );
}

// -----
// What the run was, in one line, so the page opens as calm as the branch
// page: the status, when it started, how long it took, the coverage it asked
// for, and the commit it read. Model and effort are in Run details, lower down.
// -----
function RunningFor({ since }: { since: string }) {
  const hydrated = useHydrated();
  const now = useNow();

  return <>{hydrated ? scanDuration(Math.max(0, now - Date.parse(since))) : "a moment"}</>;
}

function ScanStatusLine({ scan }: { scan: ScanStatus }) {
  const wallClockMs = scan.finishedAt ? Date.parse(scan.finishedAt) - Date.parse(scan.createdAt) : null;
  const duration = scanDuration(scan.usage?.durationMs ?? wallClockMs);
  const commit = scan.commitSha?.slice(0, 7);
  const starter = scanStarterInStatus(scan);
  const coverage = scanShowsCoverage(scan)
    ? SCAN_PROFILE_NAMES.find((option) => option.value === scan.profile)?.label
    : undefined;

  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-relaxed text-muted-foreground">
      <ScanStatusBadge status={scan.status} />
      <span>
        Started <ScanTime value={scan.createdAt} />
        {starter && ` ${starter}`}
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {scan.finishedAt ? (
          <>Took {duration ?? "an unknown time"}</>
        ) : (
          <>
            Running for <RunningFor since={scan.createdAt} />
          </>
        )}
      </span>
      {coverage && (
        <>
          <span aria-hidden="true">·</span>
          <span>Coverage {coverage}</span>
        </>
      )}
      <span aria-hidden="true">·</span>
      {scan.archive ? (
        <span title="The SHA-256 of the zip, which stands in for its commit">
          Zip hash <span className="font-mono text-foreground">{scan.archive.contentSha256.slice(0, 7)}</span>
        </span>
      ) : commit ? (
        <span>
          Commit{" "}
          <a
            href={repoCommitUrl(scan.repo, scan.commitSha ?? commit)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-6 items-center rounded-sm font-mono text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {commit}
            <span className="sr-only"> (opens on {repoSiteName(scan.repo)})</span>
          </a>
        </span>
      ) : (
        <span>{scan.ref ? `Scanning ${scan.ref}` : "Scanning the default branch"}</span>
      )}
    </p>
  );
}

export function ScanHeaderMeta({ scan }: { scan: ScanStatus }) {
  return (
    <div className="grid gap-3">
      <ScanBranchRow scan={scan} />
      <ScanStatusLine scan={scan} />
      <ScanChain scan={scan} />
      {scan.fixCheckOf && !hasScanComparison(scan) && (
        <p className="text-sm text-muted-foreground">
          <ScanFirstLink scanId={scan.fixCheckOf} verifyOnly={scan.verifyOnly} />
        </p>
      )}
    </div>
  );
}
