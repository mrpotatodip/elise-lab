import { Stage, Window } from "./kit";
import { DASHBOARD_LOOK } from "./look";
import { ScanPage, Transcript, initial, poster, script } from "./hero-parts";
import "./daylight.css";
import "./card.css";
import "./scenes.css";
import "./runner.css";
import "./hero.css";

// The hero (#865): a person asks their coding agent to scan the repository with Elise. A large
// terminal sits front-left over the dashboard's Scan page, which runs off the right edge and moves in
// step with the terminal (the timeline in hero-parts.tsx). Plays once and rests on the poster, the
// agent reading the findings back. Below 640px it is the terminal only.

// Characters per terminal row, so the findings table fits without wrapping (see hero.css for the widths).
const COLS = { wide: 80, compact: 48 } as const;

// The phone design is wider than tall, so the terminal's window keeps a desktop shape (global.css
// gives `.frame--tour` the same 358 by 340 below 43rem).
const SIZE = { width: 1440, height: 760, compact: { below: 640, width: 358, height: 340 } } as const;

export default function HeroScene() {
  return (
    <Stage
      {...SIZE}
      initial={initial}
      poster={poster}
      script={script}
      play="once"
      tokens={DASHBOARD_LOOK}
      className="dl ed-card rn hx"
    >
      {(s, _rect, layout) => (
        <>
          {layout === "wide" && (
            <Window url="app.eliselab.com" className="ed-window hx-win ss-fade-b" body={{ className: "ed-body" }}>
              <ScanPage s={s} />
            </Window>
          )}
          <Window chrome="terminal" lights="grey" title="notes-app" className="hx-term">
            <Transcript s={s} cols={layout === "wide" ? COLS.wide : COLS.compact} />
          </Window>
        </>
      )}
    </Stage>
  );
}
