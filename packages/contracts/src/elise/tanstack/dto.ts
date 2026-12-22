import { z } from "zod";
import { TANSTACK_ADDRESS_MESSAGE, TANSTACK_ADDRESS_PATTERN } from "../constants";

// -----
// A repository on TanStack Source, read to its owner and name as
// typed. The '@' of the address is not part of either.
// -----
export const TanstackAddressSchema = z
  .string()
  .regex(TANSTACK_ADDRESS_PATTERN, TANSTACK_ADDRESS_MESSAGE)
  .transform((address) => {
    const [, owner = "", name = ""] = TANSTACK_ADDRESS_PATTERN.exec(address) ?? [];
    return { owner, name };
  });

export type TanstackAddress = z.infer<typeof TanstackAddressSchema>;
