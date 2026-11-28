import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { useDemoOpen } from "#/modules/demo";
import { useDemoStep } from "../hooks";
import { demoPromptShown } from "../utils";

export function GettingStartedDemoPrompt() {
  const step = useDemoStep();
  const open = useDemoOpen();

  return (
    <Dialog open={step.known && demoPromptShown(step)} onOpenChange={(next) => !next && !open.isPending && step.skip()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>See a demo Scan first?</DialogTitle>
          <DialogDescription>
            Elise scanned a deliberately vulnerable app once, earlier. Watch that Scan played back in about a minute,
            then read its Report. No new scan runs and nothing is charged.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="border-t-0">
          <Button type="button" variant="outline" disabled={open.isPending} onClick={step.skip}>
            Skip
          </Button>
          <Button type="button" disabled={open.isPending} onClick={() => open.mutate()}>
            {open.isPending ? "Opening the demo…" : "Run demo scan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
