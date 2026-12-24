const MINUTE_MS = 60_000;

export const refreshHint = (updatedAt: number | null, nowMs: number): string => {
  if (updatedAt === null) return "Refresh this page";
  const minutes = Math.floor((nowMs - updatedAt) / MINUTE_MS);
  if (minutes < 1) return "Refresh. Updated just now";
  return minutes < 60 ? `Refresh. Updated ${minutes} min ago` : `Refresh. Updated ${Math.floor(minutes / 60)} h ago`;
};
