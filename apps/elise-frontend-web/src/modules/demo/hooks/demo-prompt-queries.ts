import { queryOptions } from "@tanstack/react-query";
import { fetchDemoPrompt } from "../api";

export const demoKeys = {
  all: ["demo"] as const,
  prompt: () => [...demoKeys.all, "prompt"] as const,
};

export const demoPromptQuery = () =>
  queryOptions({
    queryKey: demoKeys.prompt(),
    queryFn: () => fetchDemoPrompt(),
    retry: false,
  });
