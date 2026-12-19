import { ListChecks, ScanSearch, ShieldCheck } from "lucide-react";
import { ShellLogo } from "#/modules/shell";
import { AUTH_BRAND_COPY } from "../constants";

const POINT_ICONS = [ListChecks, ScanSearch, ShieldCheck];

// -----
// The left side of the split on wide screens, hidden below that where the form
// needs the width. It sits straight on the sky in the glass themes, so it
// takes the page header's slot name and with it the text halo that keeps text
// readable. Logo, headline, points and picture share one left edge (96px). The
// picture runs off the bottom and right edge; the aside clips it. The
// stylesheet shows the light or the dark picture by theme (`auth-scene-*`).
// -----
export function AuthBrandPanel() {
  return (
    <aside data-slot="page-header" className="relative hidden overflow-hidden lg:block">
      <div className="absolute left-24 top-12 flex items-center gap-3">
        <ShellLogo className="size-10 shrink-0" />
        <span className="text-xl font-semibold tracking-tight">Elise</span>
      </div>
      <div className="absolute inset-0 grid grid-cols-[minmax(0,1fr)] content-start justify-items-start gap-9 pl-24 pr-16 pt-32">
        <p className="max-w-[470px] text-balance text-4xl font-semibold leading-tight tracking-tight">
          {AUTH_BRAND_COPY.headline}
        </p>
        <ul className="grid w-full max-w-[640px] grid-cols-3 gap-7">
          {AUTH_BRAND_COPY.points.map((point, index) => {
            const Icon = POINT_ICONS[index];
            return (
              <li key={point.title} className="grid content-start gap-2">
                {Icon && <Icon aria-hidden="true" className="size-5 text-muted-foreground" strokeWidth={1.5} />}
                <p className="text-[15px] font-medium">{point.title}</p>
                <p className="text-sm leading-relaxed text-muted-foreground">{point.text}</p>
              </li>
            );
          })}
        </ul>
        <p className="-mt-3 max-w-[640px] text-sm leading-relaxed text-muted-foreground">{AUTH_BRAND_COPY.trust}</p>
        <figure className="grid gap-2">
          <figcaption className="text-xs text-muted-foreground">{AUTH_BRAND_COPY.pictureLabel}</figcaption>
          <img
            src="/auth-overview-light.png"
            alt={AUTH_BRAND_COPY.pictureAlt}
            width={1362}
            height={704}
            loading="lazy"
            className="auth-scene-light w-[1040px] max-w-none rounded-xl shadow-raised"
          />
          <img
            src="/auth-overview-dark.png"
            alt={AUTH_BRAND_COPY.pictureAlt}
            width={1362}
            height={704}
            loading="lazy"
            className="auth-scene-dark w-[1040px] max-w-none rounded-xl shadow-raised"
          />
        </figure>
      </div>
    </aside>
  );
}
