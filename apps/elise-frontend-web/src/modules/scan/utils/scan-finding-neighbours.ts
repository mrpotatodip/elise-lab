export function scanFindingNeighbours(ids: readonly string[], openId: string, lastIndex: number) {
  const index = ids.indexOf(openId);
  if (index >= 0) return { previous: ids[index - 1], next: ids[index + 1], position: index + 1 };
  const slot = Math.min(lastIndex, ids.length);
  return { previous: ids[slot - 1], next: ids[slot], position: undefined };
}
