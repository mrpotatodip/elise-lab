# elise-marketing-web: Design

Generated 2026-11-15 from `apps/elise-frontend-web/DESIGN.md` as the baseline, then cut down to what a public landing page needs. **From here this file stands alone**: it is the only design reference for this site, and it changes when the site changes, without waiting for the dashboard. Where the dashboard's file and this one disagree, this one wins for the marketing site.

**Verified** means a file in this app defines it. **Rule** means a reviewer rejects a change that breaks it. **Baseline** means it came from the dashboard and has not been re-checked against the site yet: confirm it before relying on it, then promote it to Verified or change it.

The site is a landing page (`src/pages/index.astro`) with two legal pages (`privacy.astro`, `terms.astro`, through `layouts/Legal.astro`), static Astro, at `eliselab.com`. It shares no code with the dashboard and talks to no API: every call to action is a link to `SITE.appUrl` (the sign-in page) or, for "Create an account", `SITE.signUpUrl` (`/signup`).

## Direction

A bright, quiet page led by the product. Neutral surfaces carry the page, the primary action is a dark gray (one per view), and colour appears only where it means something. The first view is a painted sky, a headline and a picture of the real dashboard. A first visit gets Daylight.

- **Rule** The product is the content. The hero picture and the three step pictures redraw the real dashboard screens with its real words. Nothing is decoration.
- **Rule** Depth comes from lightness steps, a 1px highlight and soft shadows, not heavy borders. Surfaces get lighter as they come forward.
- **Rule** Colour carries meaning. Dark gray = act here. Status and severity colours = state, and appear only inside the pictures of the app. Never use an accent colour for decoration.
- **Rule** Honest content: no price, count or customer until it exists. A price is printed only while the live plans table holds it (`PRICING` in `src/constants/site.ts`). Anything drawn for a picture says it is made up in its alt text (`PICTURE_LABELS`); the home page pictures have no visible caption (owner, 2026-12-20).

## Tokens

- **Verified** `src/styles/tokens.css` holds the `:root` tokens and the five theme blocks (Default, Midnight, Daylight, Greenfields, Moonlight). It started as a copy of the dashboard's `globals.css` and is **now this site's own file**. Edit it here; do not recopy the dashboard's lines over it. A new token is defined for every theme (the dark ones may share a block).
- **Verified** `src/styles/themes.css` is the site's layer over the tokens: page background and glow, the sky, the glass blur and the text halo.
- **Verified** Five themes, picked in a dialog that a button in the footer opens (one preview tile per theme, as the dashboard's `ShellThemeSwitch` does) and kept in `localStorage` under `elise.theme`. The dashboard uses the same key on another origin, so the choice is not shared. `FIRST_THEME` (`src/constants/themes.ts`) is `daylight`.
- **Verified** Skies: `public/theme-bgs/`, three WebP files per picture theme (Daylight, Greenfields, Moonlight), listed in `THEME_SKIES`. One is picked at random per load. Each is a 1778 by 592 banner centred at the top with its sides and bottom eased into the page colour; Daylight and Greenfields show it at 1.5 times, Moonlight at 1.1 times (capped at 1950px). No rotation: one sky per load.
- **Verified** Glass: in Daylight, Greenfields and Moonlight, cards, the outline button and the theme button blur what is behind them (`blur(10px) saturate(1.4)`), and the theme dialog blurs harder (`--dialog-blur`, 32px). Default and Midnight are solid.
- **Verified** Text halo: the hero sits on the sky with no glass behind it, so `--halo` and a stronger ink `--lede` keep it readable (a light halo in Daylight and Greenfields, a dark one in Moonlight).

| Role           | Token                | Default value (oklch)       |
| -------------- | -------------------- | --------------------------- |
| Page           | `--background`       | 0.958                       |
| Card           | `--card`             | 0.99                        |
| Popover        | `--popover`          | 0.998                       |
| Muted fill     | `--muted`            | 0.94                        |
| Text           | `--foreground`       | 0.22                        |
| Secondary text | `--muted-foreground` | 0.36                        |
| Border         | `--border`           | black at 9%                 |
| Field border   | `--input`            | black at 16%                |
| Hover fill     | `--accent`           | black at 5.5%               |
| Primary        | `--primary`          | 0.27, text on it near-white |

Baseline values, from the dashboard's table. Re-measure against `tokens.css` before quoting them.

- **Rule** Use a semantic token (`var(--card)`, `var(--muted-foreground)`, `var(--primary)`). No hex values and no new colours in a component.
- **Rule** Ink and mark are different jobs. A colour that carries **text** (an ink) clears 4.5:1. A colour used as a **shape** (a dot, a bar, a ring) is a mark, opaque, and clears 3:1 against its card. Never fill a shape with an ink at partial opacity. Colour is never the only signal.
- **Verified** System font stacks only (`--font-sans`, `--font-mono`). No web fonts. Code, file paths and model names use mono. **Exception (owner, 2026-12-20):** the hero headline sets its last words (`HERO.titleEmphasis`) in a bold serif italic: Iowan Old Style, then Palatino on Windows. Still installed faces, so the look differs by system.
- **Verified** Radius `--radius: 0.75rem`: cards use it, buttons and the theme button use 8px, the theme dialog 16px and its tiles 12px.
- **Verified** Elevation tokens: `--shadow-card` (cards), `--shadow-control` (outline button), `--shadow-primary` (filled button).

## Layout

- **Verified** One column, `.wrap` is `min(70rem, 100% - 2rem)`, centred. Sections have `clamp(2.5rem, 6vw, 4rem)` of vertical padding.
- **Verified** The anchor links in the nav sit in a second row under the brand and Sign in below 48rem, and beside them from 48rem up. Reading text in the facts and section notes is capped at 50ch, because the audit's script counts about 53 letters in a 52ch box.
- **Verified** Page order: nav (brand, How it works, Pricing, Install, Docs, FAQ, Sign in alone, outline (the nav's Start free was removed by the owner, 2026-12-20); one `layouts/SiteHeader.astro` on every page, the footer likewise in `SiteFooter.astro`: Install, Docs, FAQ, Open source, GitHub, Privacy, Terms, Sign in, theme picker), hero, the Overview picture (a still, no caption), the problem (split, owner 2026-12-20: the question at `clamp(2rem, 4.5vw, 3.25rem)` on the left, its last words in the hero's serif italic; on the right "You can." in the serif italic at 1.75rem, then the text at 1.15rem and 44ch; side by side from 56rem, stacked below), the three values (numbered, owner 2026-12-20: a centred heading, its last word in the serif italic; three columns from 48rem, each led by a 48px serif italic numeral "01" to "03" in muted ink, then an h3 and one sentence; then the Ship still, no caption), How it works (terminal, owner 2026-12-20: a centred heading, its last word in the serif italic; one terminal picture, `HowItWorksTerminal` in `Steps.tsx`, whose shell comments are the three steps and which plays once in view; the steps as an ordered list, visually hidden from 43rem up and shown above the picture below it; then "Full setup →" to `/install`; the three older step animations in `Steps.tsx` stay in the repository, unmounted), Pricing (featured, owner 2026-12-20: a centred "Pricing" heading in the serif italic, the note at 1.15rem, a pill Monthly/Yearly toggle, two rounded plan cards 52rem wide in all (Free, Team; side by side from 48rem, stacked below), each with a 48px price, its summary, a full-width pill "Start free" and check-marked points; Team is raised (`--shadow-raised`) with a "For teams" badge and holds the section's one filled button, Free's is outline; one one-time offer card (Team) only while `LIFETIME_ON_SALE` is on; then the link to the plan limits on `/faq`), trust (statement, owner 2026-12-20: split like the problem; on the left "Trust" in the serif italic and the links to Install, FAQ and Open source, one per line with an arrow; on the right the three lines as statements at `clamp(1.35rem, 2.4vw, 1.75rem)` weight 600 and 34ch, each led by a serif italic numeral "01" to "03" in muted ink; side by side from 56rem, stacked below), the closing (terminal, owner 2026-12-20: a centred heading at `clamp(2.25rem, 5.5vw, 4rem)`, "one repository" in the serif italic; the pill "Start free →"; then the install command (`layouts/Command.astro`) inside a full-width terminal window with three grey dots, "Install the Elise CLI" as its title and a `$` prompt; `RUNNER` in `src/constants/site.ts` keeps the command equal to the dashboard's Getting started guide), footer (above the © line, a centred "Sponsored by" with Neon's logo, 24px high, its dark-theme file on Midnight and Moonlight; wordmark, owner 2026-12-20: the links in one row, no underline, with the theme picker on the right; then "EliseLAB" in the serif italic at `clamp(4rem, 17vw, 14.5rem)`, centred, fading downward at 22% opacity and hidden from screen readers; then the © line centred under it). The full setup is on `/install`, the facts on `/faq`.
- **Verified** The sponsor: a section on the home page between Trust and the closing (centred heading and line, then `SponsorPanel`: a card with the logo at 64px beside the text and two pill buttons, and a dashed bar that links to GitHub Sponsors), and `/sponsors` with the same panel in the inner page layout. "Visit Neon" is a second filled button on the home page (owner picked this layout from prototypes). The footer links to it first.
- **Verified** `/self-host` renders `docs/self-hosting.md` in the same layout, with its code blocks on card fill and no syntax colours. The footer links to it after Open source.
- **Verified** `/docs` lists the guides (a title and one line each, sorted by `order`), then links to `/install`. A guide is a Markdown file in `src/pages/docs` that names `layouts/Docs.astro`: the inner page layout with a 14px "Docs" link above the title. One guide covers one task for both the dashboard and the Elise CLI, in the words each one shows. Add each new guide to `public/sitemap.xml`.
- **Rule** A guide shows a screenshot where the reader has to find or recognise something on a screen: a card, a panel, a button, or terminal output whose colour or layout carries meaning (owner, 2026-12-24). A step that words cover gets none. Commands and plain output stay as code blocks, so people can copy them.
- **Rule** Guide screenshots are real captures, not redrawn: the live dashboard in the Default theme or real `elise` output, from the smoke test repository. Crop to the card or panel, at 2x and about 768px wide, so its text stays near full size. No account name, email, computer name or real repository name may show: replace it before the capture. The alt text says what the picture shows. Files are PNG in `src/assets/docs/<guide>/` (the build makes the WebP). Retake a picture when its screen changes.
- **Verified** Inner pages (install, FAQ, open source, privacy, terms; `layouts/Legal.astro`) use the docs layout (owner, 2026-12-20). The page's `intro` slot (its h1 and opening paragraphs) runs across the top: the h1 in the serif italic at `clamp(2.5rem, 6vw, 4.25rem)`, the paragraphs at 1.15rem and 60ch, a "Last updated" line at 14px in muted ink. Below it, from 60rem, an "On this page" list sits in a sticky 15rem column on the left (14px links, a 1px rule on its left, the section being read in full ink and semibold; a long list scrolls inside itself), with the text on the right at 48rem. Below 60rem the list is hidden. The list holds every h2 and any h3 marked `data-toc` (the four install steps); the layout gives a heading without an id one from its text. The install steps have no numbered circles here; the OS toggle is a pill and command boxes have 12px corners.
- **Verified** Hero is one centred column so the picture starts high (owner, 2026-12-20): the headline (one line from 64rem up; below that two balanced lines, capped at 18ch), the paragraph at 46ch, the two pill buttons ("Start free →", "See how it works") side by side, then one trust link alone in a hint ("Where your code goes", `HERO.trustLink`; the sentence before it was cut by the owner, 2026-12-20). The paragraph is balanced so no line ends on a single word.
- **Rule** A picture's `.frame--*` aspect ratio in `global.css` equals its stage's width and height in `Steps.tsx` or `RunnerScene.tsx` (the steps are 760 by 740, 660 and 860). Change one, change the other: a taller stage in an unchanged frame spills over the text after it.
- **Verified** Each picture of the app sits in a `.frame` that reserves its exact box (its design ratio, or 358 by 440 below 43rem) and stays invisible until its island has hydrated, so nothing shifts when it arrives. Below 640px the tour switches to a second, narrower design.
- **Rule** One `main` landmark, one `h1`. Each section has an `h2`; anything under it that needs a heading is `h3`. A picture of the app is a `role="img"` with a label (`PICTURE_LABELS`) and its contents hidden from screen readers.
- **Rule** A skip-to-content link comes first and targets `main`. Every anchor in the nav has a section with a matching id.

## Components

All hand-written CSS classes in `src/styles/global.css`; there is no component library on this site.

- **Button** (`.button`): 36px high, 40px where a page needs a larger one (`.lg`), 8px radius, 14px medium text. The filled one is the primary action with `--shadow-primary`; the outline one has a hairline and `--shadow-control`. Press moves it down 1px; focus is a 2px ring with a 2px offset (`:focus-visible`). **Rule** One filled button per view.
- **Pill button** (`.button.pill`, the hero's two, the plan cards' and the closing's "Start free"): 48px high, fully round, 15px semibold text. The filled one ends in an arrow that moves 3px right on hover (pointer devices only); press scales it to 0.97. Both transitions are off under `prefers-reduced-motion`.
- **Card** (`.plan`): 32px padding, 20px radius, 1px `--border`, `--card` fill, `--shadow-card`, glass in the picture themes; the lead card (`.plan--lead`) takes `--input` for its border and `--shadow-raised`. Cards in a row are 24px apart, the same width, and stretch to the same height (the shorter one has empty space at the bottom). On a phone they stack and each is as tall as its own text.
- **Fact** (`.facts > div`): an h3 at 18px, text at 16px. Open source runs three across from 64rem (`.facts--three`); What to know runs two.
- **Rule** No divider lines between sections, steps, facts, inside a plan card or above the footer: space separates them (owner, 2026-12-07). Card and control outlines stay.
- **Theme picker** (`ThemeSelect.astro`, `.theme-trigger` and `.theme-dialog`), copied from the dashboard's `ShellThemeSwitch`. The button (40px high, 8px radius, `--muted` fill, 1px `--border`) shows the current theme's icon, "Theme" and the theme's name; the icon and name follow `<html data-theme>` through CSS. It opens a native `<dialog>` (focus trap, Esc, a click on the backdrop closes it): 34rem wide, 16px radius, `--popover` fill, a tinted header ("Theme" and one line saying it is saved in this browser), and a body of tiles, two across from 40rem and one below. A tile is a `<button aria-pressed>`: a miniature of the theme (page, card and ink, fixed literals in `themes.css`, the one place a component names another theme's colours), then its icon (lucide, 1.5 stroke), name and a one-line note in the dashboard's words. The chosen tile has a `--primary` border, a tinted fill and a check, so it never rests on colour alone. Picking a tile applies the theme and closes the dialog. Tile notes are 14px here (the dashboard uses 12px).
- **Stageshow pictures** (`src/stageshow/`): the redrawn dashboard screens. They animate once when scrolled into view and end on their payoff. They follow the page theme, live, with no reload: `.dl` (`daylight.css`) sets no colours, so a picture reads the same tokens as the page, including `--sky` (none in Default and Midnight), `--halo` and the glass blur. A new colour in a picture is a token, never a literal. `REHEARSAL.md` there says how to preview one.
- **Rule** A control is a real element: a link is `<a>`, an action is `<button>`, a choice is a `<select>`, or a dialog of `aria-pressed` buttons when each option needs a preview (the theme picker).

## Text and spacing

- **Verified** Body text uses `line-height: 1.6`; the hero lede is 1.15rem at 46ch.
- **Verified** Headings: `h1` is `clamp(2.2rem, 5.5vw, 3.75rem)` at 1.08 line height, except the hero's, which is `clamp(2.4rem, 6.5vw, 4.5rem)` at 1.02, weight 700; `h2` is `clamp(1.5rem, 3vw, 2rem)`; step and plan `h3` are 1.25rem; fact `h3` is 1.125rem.
- **Rule** Type follows the `uiux-audit` skill's references (`PUBLIC-PAGES.md`: body text at least 16px; `WCAG-22-AA.md` 1.4.3, 1.4.4, 1.4.12: contrast, resize to 200%, line height 1.5). Reading text (a paragraph, a step, a plan line, a fact, a section note) is **16px**, has a line height of 1.5 or more, and runs 52ch or less (Tailwind's 65ch fits 71 to 80 letters of this font; 52ch is the site's choice).
- **Rule** The 50ch, 52ch and 80ch caps apply from 64rem up. Below that every one of them is 70ch: text fills a narrow column, and a tablet gets a middle width instead of edge-to-edge lines (owner, 2026-12-07).
- **Rule** A title is at least 2px larger than the text under it (and bolder), never 1px apart. Secondary text (a hint under a button, a caption, a nav or footer link, the price unit, a control label) is 14px at the smallest. 12px is for labels only.
- **Rule** Sizes are in `rem`, so the text follows the browser's font setting and zoom to 200% without loss.
- **Rule** A link or control is at least 24px tall, a button or select at least 32px (the theme button is 40px). The nav and footer links set `min-height: 1.5rem`.
- **Rule** Space follows one scale, in multiples of 4px: 6px from a heading to its text, 24px between groups and inside a card, 32px between cards. Measure it with `evidence.js` in the `uiux-audit` skill; do not judge it by eye.
- **Rule** Copy follows the `unslop` skill: plain words, no em dashes, one name per thing. The brand in running text is **EliseLAB**; the product, and anything drawn from the dashboard, says **Elise**. Site copy names no model vendor (demo pictures and the og image may).
- **Rule** A button names the action ("Audit a repository", "Create an account"), not "Submit". A hint beside it says where it leads. **Exception:** the hero and closing "Start free" buttons have no hint of their own: the hero's "Where your code goes" link stands in, and the closing sits beside the install command it leads to.

## Motion

- **Rule** The pictures animate once when scrolled into view. The only loops are the small "in progress" pulse and spinner inside a picture, as the real dashboard has. `prefers-reduced-motion` stops them. There is no on-page pause control (removed 2026-11-23, by the owner's choice): each picture plays once and rests on its last frame.
- **Rule** Animate only transform and opacity. Nothing moves the layout.

## Performance and delivery

- **Verified** Static build (`astro build`), served from a Worker's static assets. `public/_headers` sets the security headers, a content security policy and cache rules.
- **Verified** The tour hydrates when the browser is idle; the three step pictures when they scroll into view. Sky pictures are WebP.
- **Verified** Link preview `public/og.jpg` is 1200 by 630. `public/sitemap.xml` and the structured data in `Base.astro` state only what the page says.
- **Rule** Body text on a phone is at least 16px where it sits next to a field, so the browser does not zoom. The page has no sideways scroll at 320px.

## Design standard

The ten items below are a checklist, read for a landing page. A reviewer reports each as a finding or "clean" and gives no score (the `uiux-audit` skill is unscored). Items about tables, filters and scan pills from the dashboard do not apply here.

1. **Hierarchy**: the eye lands on the headline, then the picture of the app, then the call to action.
2. **Consistency**: one icon style, one radius family, one spacing rhythm (multiples of 4px, gaps of 24 and 32).
3. **Contrast**: text 4.5:1 or better, large text and UI edges 3:1 or better, measured. Text on glass over a sky cannot be measured by `evidence.js`; judge it on a screenshot and say so.
4. **Colour meaning**: one accent for action; status and severity colour only inside the pictures of the app; nothing decorative.
5. **Content honesty**: no invented numbers, customers or prices; every made-up picture says so in its alt text; a claim is something a dashboard screen states.
6. **Interaction**: hover, focus-visible, pressed and disabled all visible; no dead controls; every call to action leads to the app and says so.
7. **Accessibility**: one `main`, one `h1`, labelled controls, links announced as links, a skip link, a page title, reduced motion respected, and Lighthouse accessibility 100.
8. **Polish**: nothing clipped, misaligned, unexplained or shifting as it loads.
9. **Balance**: a few aligned rows, not a pile of cards. Plan cards share one header shape. The page leads with one thing to do.
10. **Restraint**: colour marks state, not decoration; each colour keeps one meaning; the page is neutral surfaces and the sky.

## Known gaps

- The Overview and Ship pictures have no visible "made up" label (the "Example data" captions were removed on 2026-12-20, by the owner's choice). Their alt text says "with example data". A sighted visitor reads no label next to either picture.
- Text contrast on the glass cards in Moonlight and Daylight is judged on screenshots only.
- The pictures follow the page theme, but their text and glass in Moonlight, Midnight and Greenfields have been checked on screenshots only, at 1440px and one frame of each animation. The kit's own `data-theme="dark"` rules (code blocks, the circle cursor) are not applied: only the arrow cursor is switched.
- The logo file in the page has an opaque white background and shows as a tile in the dark themes. A transparent version needs new artwork.
- The "On this page" list is built by matching headings in the rendered HTML of each page (`Legal.astro`), not from data, so a heading written with unusual markup could be missed. It was checked on all five pages on 2026-12-20: every entry has its anchor and no id repeats.
- The privacy and terms pages run text at 80ch, not 52ch, and show the sub-processor cards two across, by the owner's request (2026-11-23). The landing page keeps 52ch.
- The privacy and terms wording needs a person's approval (spec #326) before the site deploys.
- The page says a new account can run a scan today (confirmed by the owner 2026-11-15), and the monthly scan allowance resets on the 1st in UTC (the server's time zone). Re-check both when sign-up or the engine changes.
- Mobile CLS is 0.366 in Lighthouse on the production build but 0.0009 in a real browser; the cause under Lighthouse's throttling is untraced. The console reports 3 unlabelled form fields that are not in the page's DOM; also untraced.
- The 16px reading size and the 18px fact title were set 2026-11-15 after a `uiux-audit` run; the page has not been re-audited at those sizes.
- The Baseline values in the token table and the 52ch and 24px rules have not been re-measured against the built page since this file was generated.
- Widths other than desktop and the narrowest phone have not been reviewed.
- Nothing here covers a second page: there is only the landing page, so there is no per-page `DESIGN-SCREENS.md`. Add one when a second route exists.
