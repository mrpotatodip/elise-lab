import { createFileRoute } from "@tanstack/react-router";
import { SessionHome } from "#/modules/session";

export const Route = createFileRoute("/")({ component: SessionHome });
