"use client";

import { useMemo } from "react";
import { parseBlock, type BlockKind } from "@/lib/interactive";
import BugHunt from "./BugHunt";
import FlowSim from "./FlowSim";
import Playground from "./Playground";
import Predict from "./Predict";
import Scenario from "./Scenario";
import Visualizer from "./Visualizer";

export default function InteractiveBlock({ kind, source }: { kind: BlockKind; source: string }) {
  const block = useMemo(() => parseBlock(kind, source), [kind, source]);

  // The validator rejects malformed blocks; showing the source beats hiding it.
  if (!block) {
    return (
      <pre>
        <code>{source}</code>
      </pre>
    );
  }

  switch (block.kind) {
    case "flow":
      return <FlowSim block={block} />;
    case "viz":
      return <Visualizer block={block} />;
    case "predict":
      return <Predict block={block} />;
    case "scenario":
      return <Scenario block={block} />;
    case "bughunt":
      return <BugHunt block={block} />;
    default:
      return <Playground block={block} />;
  }
}
