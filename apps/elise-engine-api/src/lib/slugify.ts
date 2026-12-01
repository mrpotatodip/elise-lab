const trimHyphens = (text: string): string => text.replace(/^-+|-+$/g, "");

export const slugify = (name: string, maxLength: number, fallback: string): string => {
  const slug = trimHyphens(
    name
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-"),
  );
  return trimHyphens(slug.slice(0, maxLength)) || fallback;
};

export const withSlugSuffix = (base: string, n: number, maxLength: number): string => {
  if (n === 1) return base;
  const suffix = `-${n}`;
  return `${trimHyphens(base.slice(0, maxLength - suffix.length))}${suffix}`;
};
