export type NoulAnswer = { probability: number; modelVersion: string };

export type TypeSafeGateway = {
  noul: (input: { state: unknown; question: string }) => Promise<NoulAnswer>;
};
