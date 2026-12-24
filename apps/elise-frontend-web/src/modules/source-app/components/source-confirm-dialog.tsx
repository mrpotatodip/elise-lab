import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";

type SourceConfirmDialogProps = {
  trigger: string;
  title: string;
  description: string;
  cancel: string;
  action: string;
  destructive?: boolean;
  disabled: boolean;
  onConfirm: () => void;
};

export function SourceConfirmDialog({
  trigger,
  title,
  description,
  cancel,
  action,
  destructive = false,
  disabled,
  onConfirm,
}: SourceConfirmDialogProps) {
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" size="lg" variant="outline" disabled={disabled} />}>
        {trigger}
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>{cancel}</DialogClose>
          <DialogClose
            render={<Button type="button" variant={destructive ? "destructive" : "default"} onClick={onConfirm} />}
          >
            {action}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
