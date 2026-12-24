import { Button } from "#/components/ui/button";

type RepoBulkBarProps = {
  count: number;
  duplicates: number;
  decided: boolean;
  pending: boolean;
  onFixed: () => void;
  onFalsePositive: () => void;
  onDuplicates: () => void;
  onReopen: () => void;
  onClear: () => void;
};

export function RepoBulkBar({
  count,
  duplicates,
  decided,
  pending,
  onFixed,
  onFalsePositive,
  onDuplicates,
  onReopen,
  onClear,
}: RepoBulkBarProps) {
  return (
    <section
      aria-label="Decide on the selected findings"
      className="mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border bg-popover py-2 pl-4 pr-2 shadow-raised"
    >
      <output className="mr-2 text-sm font-medium tabular-nums">{pending ? "Saving" : `${count} selected`}</output>
      {decided ? (
        <Button size="sm" variant="outline" disabled={pending} onClick={onReopen}>
          Reopen
        </Button>
      ) : (
        <>
          <Button size="sm" variant="outline" disabled={pending} onClick={onFixed}>
            Mark fixed
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={onFalsePositive}>
            False positive
          </Button>
          {duplicates > 0 && (
            <Button size="sm" variant="outline" disabled={pending} onClick={onDuplicates}>
              {duplicates === 1 ? "Mark 1 duplicate" : `Mark ${duplicates} duplicates`}
            </Button>
          )}
        </>
      )}
      <Button size="sm" variant="ghost" disabled={pending} onClick={onClear}>
        Clear
      </Button>
    </section>
  );
}
