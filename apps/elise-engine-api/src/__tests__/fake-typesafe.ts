import type { TypeSafeGateway } from "#/modules/typesafe";

export const fakeTypeSafe = (probability = 0.5) => {
  const calls: { state: unknown; question: string }[] = [];

  const gateway: TypeSafeGateway = {
    noul: async (input) => {
      calls.push(input);
      return { probability, modelVersion: "jev-fake" };
    },
  };

  return { gateway, calls };
};
