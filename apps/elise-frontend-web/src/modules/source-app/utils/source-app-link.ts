const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const sourceAppInstallUrl = (slug: string | null | undefined): string | null =>
  slug && SLUG.test(slug) ? `https://source.tanstack.com/apps/${slug}` : null;
