import { Effect } from "effect";
import { Invalid } from "#/lib/effect-query";
import type { SourceAppGateway } from "#/modules/source-app/types";

export const fakeSourceForge = () => {
  const codes = new Map<string, string>();
  const install = (installId: string) => {
    const code = `setup-${installId}-${codes.size + 1}`;
    codes.set(code, installId);
    return code;
  };
  const gateway: SourceAppGateway = {
    redeemSetupCode: (code) => {
      const installId = codes.get(code);
      if (installId === undefined) return Effect.fail(new Invalid({ message: "The setup code is not valid" }));
      codes.delete(code);
      return Effect.succeed({ installId });
    },
  };
  return { install, gateway };
};
