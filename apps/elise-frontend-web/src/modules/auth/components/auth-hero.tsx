import { ShellLogo } from "#/modules/shell";
import { AUTH_HERO_COPY, MARKETING_HOME_URL, MARKETING_LINK_LABEL } from "../constants";

const LINK_CLASS =
  "inline-flex min-h-6 items-center rounded-sm text-sm text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const headlineLead = AUTH_HERO_COPY.headline.slice(0, -AUTH_HERO_COPY.headlineEmphasis.length);

export function AuthTopBar() {
  return (
    <header data-slot="page-header" className="flex w-full max-w-[1120px] items-center justify-between py-6 pr-14">
      <a href={MARKETING_HOME_URL} className="inline-flex min-h-6 items-center gap-2.5 rounded-sm">
        <ShellLogo className="size-8 shrink-0" />
        <span className="text-lg font-semibold tracking-tight">Elise</span>
      </a>
      <a href={MARKETING_HOME_URL} className={LINK_CLASS}>
        {MARKETING_LINK_LABEL}
      </a>
    </header>
  );
}

export function AuthHero() {
  return (
    <div data-slot="page-header" className="mt-6 grid max-w-[60rem] justify-items-center gap-5 text-center lg:mt-10">
      <p className="auth-headline text-balance text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.02]">
        {headlineLead}
        <em>{AUTH_HERO_COPY.headlineEmphasis}</em>
      </p>
      <p className="auth-lede max-w-[46ch] text-balance text-lg leading-relaxed">{AUTH_HERO_COPY.subline}</p>
      <a href={AUTH_HERO_COPY.trustHref} className={LINK_CLASS}>
        {AUTH_HERO_COPY.trustLink}
      </a>
    </div>
  );
}

export function AuthPicture() {
  return (
    <div aria-hidden="true" className="auth-fade-foot pointer-events-none mt-14 hidden w-full max-w-[1120px] md:block">
      <img
        src="/auth-overview-light.png"
        alt={AUTH_HERO_COPY.pictureAlt}
        width={1361}
        height={704}
        loading="lazy"
        className="auth-scene-light w-full rounded-xl shadow-raised"
      />
      <img
        src="/auth-overview-dark.png"
        alt={AUTH_HERO_COPY.pictureAlt}
        width={1361}
        height={704}
        loading="lazy"
        className="auth-scene-dark w-full rounded-xl shadow-raised"
      />
    </div>
  );
}
