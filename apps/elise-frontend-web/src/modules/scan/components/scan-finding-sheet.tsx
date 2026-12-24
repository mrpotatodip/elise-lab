import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "#/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader } from "#/components/ui/sheet";
import { cn } from "#/lib/utils";
import { FULL_SCREEN_DIALOG } from "../constants";
import type { Finding } from "../schemas";
import { scanFindingNeighbours } from "../utils/scan-finding-neighbours";
import { ScanCrossCheck } from "./scan-cross-check";
import { ScanFindingDetail } from "./scan-finding-detail";
import { ScanFindingHeader } from "./scan-finding-header";

type ScanFindingSheetProps = {
  ids: readonly string[];
  finding: Finding | undefined;
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
  status?: ReactNode;
  facts?: ReactNode;
  decision?: ReactNode;
  decisionHint?: ReactNode;
  comment?: ReactNode;
};

// -----
// One finding at a time in a side panel: the reviewer reads the impact, the
// evidence and the fix in a single column, then steps to the next finding
// without going back to the list. The list keeps the selection, so closing
// the panel leaves the reviewer where they were.
// -----
export function ScanFindingSheet({
  ids,
  finding,
  selected,
  onSelect,
  status,
  facts,
  decision,
  decisionHint,
  comment,
}: ScanFindingSheetProps) {
  const [closing, setClosing] = useState(false);
  const [lastIndex, setLastIndex] = useState(0);
  const visibleIndex = selected === undefined ? -1 : ids.indexOf(selected);
  if (visibleIndex >= 0 && visibleIndex !== lastIndex) setLastIndex(visibleIndex);
  const { previous, next, position } = scanFindingNeighbours(ids, selected ?? "", lastIndex);
  const covered = finding?.detail?.crossCheck?.verdict === "mitigated";

  return (
    <Sheet
      open={finding !== undefined && !closing}
      onOpenChange={(open) => {
        if (!open) setClosing(true);
      }}
      onOpenChangeComplete={(open) => {
        if (!open && closing) {
          setClosing(false);
          onSelect(undefined);
        }
      }}
    >
      <SheetContent
        className={cn(
          "max-w-[48rem] [transition-property:transform,right] data-[nested-dialog-open]:right-[36rem]",
          FULL_SCREEN_DIALOG.sheetClassName,
        )}
        aria-keyshortcuts="ArrowLeft ArrowRight"
        onKeyDown={(event) => {
          if (
            selected === undefined ||
            event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLTextAreaElement ||
            event.target instanceof HTMLSelectElement
          )
            return;
          if (event.target instanceof HTMLElement && event.target.getAttribute("role") === "combobox") return;
          if (event.key === "ArrowLeft" && previous !== undefined) onSelect(previous);
          if (event.key === "ArrowRight" && next !== undefined) onSelect(next);
        }}
      >
        {finding && selected !== undefined && (
          <>
            <SheetHeader>
              <ScanFindingHeader
                finding={finding}
                aside={position === undefined ? undefined : `${position} of ${ids.length}`}
              />
            </SheetHeader>
            <SheetBody className="grid content-start gap-8">
              {covered && <ScanCrossCheck crossCheck={finding.detail?.crossCheck} />}
              {status}
              {!covered && <ScanCrossCheck crossCheck={finding.detail?.crossCheck} />}
              <ScanFindingDetail finding={finding} layout="sheet" />
              {finding.detail && (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-6">
                  {!finding.detail.plain && (
                    <div className="grid content-start gap-0.5">
                      <dt className="text-xs text-muted-foreground">Type</dt>
                      <dd className="text-sm font-medium">{finding.detail.class}</dd>
                    </div>
                  )}
                  {facts}
                </dl>
              )}
            </SheetBody>
            <SheetFooter>
              <div className="flex items-center gap-3">
                {decision}
                {comment}
              </div>
              <p className="sr-only">Use the left and right arrow keys to move between findings.</p>
              <div className="ml-auto flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={previous === undefined}
                  focusableWhenDisabled
                  className="data-[disabled]:opacity-50"
                  onClick={() => onSelect(previous)}
                >
                  <ArrowLeft aria-hidden="true" />
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={next === undefined}
                  focusableWhenDisabled
                  className="data-[disabled]:opacity-50"
                  onClick={() => onSelect(next)}
                >
                  Next
                  <ArrowRight aria-hidden="true" />
                </Button>
              </div>
              {decisionHint && <div className="basis-full">{decisionHint}</div>}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
