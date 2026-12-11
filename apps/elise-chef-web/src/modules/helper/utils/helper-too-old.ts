import { CHEF_JOB_KIND_VALUES, CHEF_JOB_NEEDS, type ChefJobKindValue } from "@repo/contracts/chef";

const JOB_LABELS = { job: "the agent's jobs", import: "Import docs" } satisfies Record<ChefJobKindValue, string>;

export const helperTooOldFor = (protocol: number): ChefJobKindValue[] =>
  CHEF_JOB_KIND_VALUES.filter((kind) => protocol < CHEF_JOB_NEEDS[kind]);

export const tooOldText = (kind: ChefJobKindValue) =>
  `Your elise is too old for ${JOB_LABELS[kind]}. Update it and run \`elise chef run\` again.`;
