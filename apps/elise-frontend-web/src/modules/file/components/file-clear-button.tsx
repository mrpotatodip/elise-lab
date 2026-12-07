import { Button } from "@ui-sdk/react/button";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { FILE_FILTER_LABELS } from "../constants";

type FileClearButtonProps = Parameters<typeof buttonVariants>[0] & { onClick: () => void };

export function FileClearButton({ onClick, ...style }: FileClearButtonProps) {
  return (
    <Button className={cn(buttonVariants(style))} onClick={onClick}>
      {FILE_FILTER_LABELS.clear}
    </Button>
  );
}
