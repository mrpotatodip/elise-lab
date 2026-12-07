import { Input as AgentInput } from "@ui-sdk/react/input";
import { Search } from "lucide-react";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { FILE_FILTER_LABELS } from "../constants";

type FileSearchFieldProps = {
  defaultValue: string;
};

export function FileSearchField({ defaultValue }: FileSearchFieldProps) {
  return (
    <div className="relative w-full">
      <Label htmlFor="file-search" className="sr-only">
        {FILE_FILTER_LABELS.search}
      </Label>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <AgentInput
        id="file-search"
        name="q"
        type="search"
        autoComplete="off"
        placeholder="Search repositories, press Enter"
        defaultValue={defaultValue}
        render={<Input className="pl-9" />}
      />
    </div>
  );
}
