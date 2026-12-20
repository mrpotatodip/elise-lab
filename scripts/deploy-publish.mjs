// After a deploy: push the moved `live/*` tag to GitHub, then start the mirror so Source gets
// it too (a force-moved tag does not start the mirror by itself). The deploy already happened,
// so a failure here warns and never throws. `run(command, args)` returns an exit status.
import { spawnSync } from "node:child_process";

const defaultRun = (command, args) => spawnSync(command, args, { stdio: "inherit" }).status;

export const publishLiveTag = (tag, run = defaultRun) => {
  const steps = [
    ["git", ["push", "-f", "origin", tag]],
    ["gh", ["workflow", "run", "mirror-to-source"]],
  ];
  for (const [command, args] of steps) {
    if (run(command, args) !== 0) {
      return { ok: false, note: `\`${command} ${args.join(" ")}\` failed; run it by hand` };
    }
  }
  return { ok: true, note: `${tag} pushed, mirror to Source started` };
};
