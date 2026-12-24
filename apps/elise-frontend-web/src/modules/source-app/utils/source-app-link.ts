const SOURCE_URL = "https://source.tanstack.com";
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const sourceAppInstallUrl = (slug: string | null | undefined): string | null =>
  slug && SLUG.test(slug) ? `${SOURCE_URL}/apps/${slug}` : null;

export const sourcePullUrl = (repo: string, prNumber: number): string =>
  `${SOURCE_URL}/@${repo.split("/").map(encodeURIComponent).join("/")}/pull/${prNumber}`;

export const sourceInstallName = (installId: string, repos: readonly { repo: string }[]): string =>
  repos[0]?.repo.split("/")[0] ?? `Install ${installId.slice(0, 8)}`;
