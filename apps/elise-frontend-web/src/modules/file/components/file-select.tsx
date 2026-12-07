import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectScrollDownArrow,
  SelectScrollUpArrow,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "#/lib/utils";

const OFFSET_PAST_ITEM_INDICATOR = -24;

type FileSelectProps = {
  id: string;
  value: string;
  items: { value: string; label: string }[];
  onValueChange: (value: string | null) => void;
  className: string;
};

export function FileSelect({ id, value, items, onValueChange, className }: FileSelectProps) {
  return (
    <Select value={value} items={items} onValueChange={onValueChange}>
      <SelectTrigger
        id={id}
        className={cn(
          "flex h-10 items-center justify-between rounded-lg border border-input bg-background/60 px-3 py-2 text-sm shadow-control transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&>span]:line-clamp-1",
          className,
        )}
      >
        <SelectValue />
        <ChevronDown aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger
        alignOffset={OFFSET_PAST_ITEM_INDICATOR}
        className="z-50 max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-y-auto overflow-x-hidden rounded-xl border bg-popover p-1 text-popover-foreground shadow-raised origin-[var(--transform-origin)] data-open:animate-in data-closed:animate-out data-ending-style:fade-out-0 data-starting-style:fade-in-0 data-ending-style:zoom-out-95 data-starting-style:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
      >
        <SelectScrollUpArrow className="flex cursor-default items-center justify-center py-1">
          <ChevronUp className="h-4 w-4" />
        </SelectScrollUpArrow>
        {items.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            className="relative flex w-full cursor-default select-none items-center rounded-lg py-2 pl-8 pr-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
          >
            <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
              <SelectItemIndicator>
                <Check className="h-4 w-4" />
              </SelectItemIndicator>
            </span>
            <SelectItemText>{item.label}</SelectItemText>
          </SelectItem>
        ))}
        <SelectScrollDownArrow className="flex cursor-default items-center justify-center py-1">
          <ChevronDown className="h-4 w-4" />
        </SelectScrollDownArrow>
      </SelectContent>
    </Select>
  );
}
