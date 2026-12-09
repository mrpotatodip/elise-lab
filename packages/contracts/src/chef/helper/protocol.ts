import { Schema } from "effect";

export const CHEF_PROTOCOL_OLDEST = 1;

export const CHEF_JOB_NEEDS = { job: 1, import: 2 } as const;

export type ChefJobKind = keyof typeof CHEF_JOB_NEEDS;

const CHEF_JOB_LABELS: Record<ChefJobKind, string> = { job: "the agent's jobs", import: "Import docs" };

export const ChefHelperHelloSchema = Schema.Struct({
  type: Schema.Literal("hello"),
  protocol: Schema.Int.pipe(Schema.positive()),
});

export type ChefHelperHello = Schema.Schema.Type<typeof ChefHelperHelloSchema>;

export const chefHelperTooOldFor = (protocol: number): ChefJobKind[] =>
  (Object.keys(CHEF_JOB_NEEDS) as ChefJobKind[]).filter((kind) => protocol < CHEF_JOB_NEEDS[kind]);

export const chefTooOldText = (kind: ChefJobKind) =>
  `Your elise is too old for ${CHEF_JOB_LABELS[kind]}. Update it and run \`elise chef run\` again.`;
