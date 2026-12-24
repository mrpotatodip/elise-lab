import { startTransition, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";

export function RepoFindingSearch({ onSearch }: { onSearch: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <div className="relative w-full sm:w-64">
      <Label htmlFor="repo-finding-search" className="sr-only">
        Search this repository's findings by title, file or type
      </Label>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        id="repo-finding-search"
        name="search"
        type="search"
        autoComplete="off"
        placeholder="Search findings"
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          startTransition(() => onSearch(next));
        }}
        className="pl-9"
      />
    </div>
  );
}
