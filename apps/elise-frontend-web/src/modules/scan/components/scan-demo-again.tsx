import { Button, buttonVariants } from "#/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";

export function ScanDemoAgain({ label }: { label: string }) {
  return (
    <Dialog>
      <DialogTrigger className={buttonVariants({ variant: "outline" })}>{label}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>The demo can't be scanned</DialogTitle>
          <DialogDescription>It is a stored scan, so there is nothing to run.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <p className="max-w-copy text-sm leading-relaxed">
            This is the demo repository. What you see is one real scan, run earlier and copied into your account. To run
            a scan of your own, add your own repository with "New scan".
          </p>
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
