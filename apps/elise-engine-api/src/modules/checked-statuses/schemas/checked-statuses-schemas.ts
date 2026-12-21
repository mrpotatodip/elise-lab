import { z } from "zod";

export const EntriesSchema = z.array(z.unknown());
