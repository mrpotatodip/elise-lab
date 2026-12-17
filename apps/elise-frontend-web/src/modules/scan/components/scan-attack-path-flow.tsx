import { useRef, useState, type FocusEvent, type RefObject } from "react";
import {
  Background,
  BaseEdge,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Button as AgentButton } from "@ui-sdk/react/button";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "#/components/ui/popover";
import { cn } from "#/lib/utils";
import { DETAILS_BUTTON_LABEL, HARM_END_LABEL } from "../constants";
import { attackPathCardText, type AttackPathCard, type AttackPathGraph } from "../utils";
import { ScanAttackPathCard } from "./scan-attack-path-card";
// oxlint-disable-next-line import/no-unassigned-import
import "./scan-attack-path-flow.css";

const CARD_WIDTH = 320;
const CARD_HEIGHT = 112;
const ROW = 152;
const TOP = 32;

type CardNodeData = {
  card: AttackPathCard;
  selected: boolean;
  dimmed: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  container: RefObject<HTMLDivElement | null>;
};
type CardNode = Node<CardNodeData, "card">;

function CardDetails({ card }: { card: AttackPathCard }) {
  return (
    <div className="grid gap-3">
      <PopoverTitle className="text-sm font-semibold leading-snug">
        {card.type === "harm" ? HARM_END_LABEL : card.label}
      </PopoverTitle>
      {card.details.map(({ heading, text }) => (
        <div key={heading} className="grid gap-1">
          <h4 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{heading}</h4>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>
        </div>
      ))}
      {card.place && <span className="break-all font-mono text-xs text-muted-foreground">{card.place}</span>}
    </div>
  );
}

function CardNodeView({ id, data }: NodeProps<CardNode>) {
  const { card, selected, dimmed, open, onOpenChange, container } = data;
  const { getViewport, setCenter, getNode } = useReactFlow();

  const reveal = (event: FocusEvent<HTMLElement>) => {
    const target = event.target;
    const frame = target.closest(".react-flow");
    const node = getNode(id);
    if (!frame || !node || !target.matches(":focus-visible")) return;
    const { x, y, zoom } = getViewport();
    const left = node.position.x * zoom + x;
    const top = node.position.y * zoom + y;
    const inView =
      left >= 0 &&
      top >= 0 &&
      left + CARD_WIDTH * zoom <= frame.clientWidth &&
      top + CARD_HEIGHT * zoom <= frame.clientHeight;
    if (inView) return;
    void setCenter(node.position.x + CARD_WIDTH / 2, node.position.y + CARD_HEIGHT / 2, { zoom });
  };

  return (
    <div className={cn("relative h-full", dimmed && "opacity-50")} onFocus={reveal}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <div aria-hidden="true" className="h-full">
        <ScanAttackPathCard card={card} className={cn("h-full pr-12", selected && "ring-2 ring-ring")} />
      </div>
      <AgentButton
        aria-pressed={selected}
        aria-label={attackPathCardText(card)}
        className="nodrag nopan absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger
          aria-label={`${DETAILS_BUTTON_LABEL}: ${attackPathCardText(card)}`}
          onClick={(event) => event.stopPropagation()}
          className="nodrag nopan absolute right-2 top-2 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Info aria-hidden="true" className="size-4" />
        </PopoverTrigger>
        <PopoverContent container={container} onClick={(event) => event.stopPropagation()}>
          <CardDetails card={card} />
        </PopoverContent>
      </Popover>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

type ArrowEdge = Edge<{ color: string }, "arrow">;

function ArrowEdgeView({ sourceX, sourceY, targetX, targetY, style, data }: EdgeProps<ArrowEdge>) {
  return (
    <>
      <BaseEdge path={`M ${sourceX} ${sourceY} L ${targetX} ${targetY}`} style={style} />
      <polygon
        points={`${targetX - 5},${targetY - 8} ${targetX},${targetY} ${targetX + 5},${targetY - 8}`}
        fill={data?.color}
        opacity={style?.opacity}
      />
    </>
  );
}

const NODE_TYPES = { card: CardNodeView };
const EDGE_TYPES = { arrow: ArrowEdgeView };

type ScanAttackPathFlowProps = { graph: AttackPathGraph };

export function ScanAttackPathFlow({ graph }: ScanAttackPathFlowProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const lit = new Set(graph.arrows.flatMap(({ from, to }) => (from === selected || to === selected ? [from, to] : [])));

  const nodes: CardNode[] = graph.cards.map((card, index) => ({
    id: card.id,
    type: "card",
    position: { x: 0, y: index * ROW },
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    data: {
      card,
      selected: card.id === selected,
      dimmed: selected !== null && card.id !== selected && !lit.has(card.id),
      open: card.id === open,
      onOpenChange: (next) => setOpen(next ? card.id : null),
      container: frame,
    },
  }));

  const edges: ArrowEdge[] = graph.arrows.map(({ id, from, to }) => {
    const on = from === selected || to === selected;
    const color = on ? "var(--mark-info)" : "var(--muted-foreground)";
    return {
      id,
      source: from,
      target: to,
      type: "arrow",
      animated: on,
      data: { color },
      style: { stroke: color, strokeWidth: on ? 2 : 1, opacity: selected !== null && !on ? 0.25 : 1 },
    };
  });

  return (
    <div ref={frame} className="scan-attack-path-flow h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onInit={(flow) => {
          const width = frame.current?.clientWidth ?? CARD_WIDTH;
          void flow.setViewport({ x: (width - CARD_WIDTH) / 2, y: TOP, zoom: 1 });
        }}
        minZoom={0.2}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        onNodeClick={(_event, node) => setSelected((current) => (current === node.id ? null : node.id))}
        onPaneClick={() => setSelected(null)}
        onMoveStart={(event) => {
          if (event) setOpen(null);
        }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
