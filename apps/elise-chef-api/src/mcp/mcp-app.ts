import { McpServer } from "@effect/ai";
import { HttpLayerRouter, HttpServer } from "@effect/platform";
import { Layer } from "effect";
import type { ChefDeps } from "#/deps";
import { chefToolHandlers, chefToolkit } from "./mcp-tools";

export const mcpWebHandler = (deps: ChefDeps) =>
  HttpLayerRouter.toWebHandler(
    McpServer.toolkit(chefToolkit).pipe(
      Layer.provide(chefToolHandlers(deps)),
      Layer.provideMerge(McpServer.layerHttpRouter({ name: "chef", version: "0.1.0", path: "/mcp" })),
      Layer.provideMerge(HttpServer.layerContext),
    ),
    { disableLogger: true },
  );
