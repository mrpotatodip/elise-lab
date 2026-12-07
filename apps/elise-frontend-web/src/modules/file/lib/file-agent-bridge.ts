import { createAgent } from "@ui-sdk/react/agent";
import { fileAgentAllows } from "../utils";

Object.assign(window, { agent: createAgent({ allow: fileAgentAllows }) });
