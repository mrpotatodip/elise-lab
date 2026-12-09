import type { ChefDecision } from "@repo/contracts/chef";

export type DecisionNode = { decision: ChefDecision; children: DecisionNode[] };

export const decisionNodesOf = (decisions: readonly ChefDecision[]): DecisionNode[] => {
  const nodes = new Map(decisions.map((decision) => [decision.id, { decision, children: [] as DecisionNode[] }]));
  const roots: DecisionNode[] = [];
  for (const node of nodes.values()) {
    const parent = nodes.get(node.decision.dependsOn[0] ?? "");
    (parent?.children ?? roots).push(node);
  }
  return roots;
};
