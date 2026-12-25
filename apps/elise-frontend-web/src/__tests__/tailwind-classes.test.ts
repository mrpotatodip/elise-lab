import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { __unstable__loadDesignSystem } from "tailwindcss";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..");
const STYLES = join(SRC, "styles");
const NOT_TAILWIND = new Set(["toast", "nodrag", "nopan"]);
const { resolve: resolvePackage } = createRequire(import.meta.url);

const filesUnder = (dir: string, ending: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : filesUnder(path, ending);
    return ending.test(entry.name) ? [path] : [];
  });

const stylesheetPath = (id: string, base: string) => {
  if (id === "tailwindcss") return join(dirname(resolvePackage("tailwindcss/package.json")), "index.css");
  return id.startsWith(".") ? resolve(base, id) : resolvePackage(id);
};

const tailwind = await __unstable__loadDesignSystem(readFileSync(join(STYLES, "globals.css"), "utf8"), {
  base: STYLES,
  loadStylesheet: async (id, base) => {
    const path = stylesheetPath(id, base);
    return { path, base: dirname(path), content: readFileSync(path, "utf8") };
  },
  loadModule: async (id, base) => {
    const path = resolvePackage(id);
    return { path, base, module: (await import(path)).default };
  },
});

const ownClasses = new Set(
  filesUnder(SRC, /\.css$/).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name),
  ),
);

const makesCss = (token: string) => tailwind.candidatesToCss([token])[0] !== null;
const isKnown = (token: string) =>
  makesCss(token) || ownClasses.has(token) || NOT_TAILWIND.has(token) || /^(?:group|peer)(?:\/|$)/.test(token);

const deadClasses = (source: string) =>
  [...source.replace(/^[ \t]*\/\/.*$/gm, "").matchAll(/"([^"\n]+)"/g)].flatMap(([, literal]) => {
    const tokens = literal.split(/\s+/).filter((token) => /^[a-z!*@[-]/.test(token));
    const isClassList = tokens.length > 1 && tokens.filter(makesCss).length * 2 >= tokens.length;
    return isClassList ? tokens.filter((token) => !isKnown(token)) : [];
  });

describe("Tailwind class names", () => {
  it.each(filesUnder(SRC, /\.tsx?$/))("%s uses only classes that make CSS", (file) => {
    expect(deadClasses(readFileSync(file, "utf8"))).toEqual([]);
  });

  it.each([
    ["two classes with no space between them", `"flex h-10 text-muted-foreground/75focus-visible:outline-none"`],
    ["a class from a plugin that is not installed", `"grid gap-6 animate-in"`],
  ])("catches %s", (_case, source) => {
    expect(deadClasses(source)).toHaveLength(1);
  });

  it.each([
    ["a group marker and an app class", `"group/link flex auth-lede"`],
    ["a sentence", `"Marked fixed by a person"`],
  ])("lets %s through", (_case, source) => {
    expect(deadClasses(source)).toEqual([]);
  });
});
