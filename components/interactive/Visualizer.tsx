"use client";

import { useMemo, useState, type FormEvent } from "react";
import { BarChart3 } from "lucide-react";
import type { VizAlgo, VizBlock } from "@/lib/interactive";
import { MAX_ITEMS, buildFrames, isOpsAlgo, isSearchAlgo, isTreeAlgo, type Frame, type Mark, type TreeNode } from "@/lib/vizSteps";
import { cn } from "@/lib/utils";
import { BlockFrame, CONTROL, PlayerControls, useBlockLang, usePlayer } from "./shared";

const TITLES: Record<VizAlgo, [string, string]> = {
  "bubble-sort": ["Sắp xếp nổi bọt", "Bubble sort"],
  "selection-sort": ["Sắp xếp chọn", "Selection sort"],
  "insertion-sort": ["Sắp xếp chèn", "Insertion sort"],
  "merge-sort": ["Sắp xếp trộn", "Merge sort"],
  "quick-sort": ["Sắp xếp nhanh", "Quick sort"],
  "linear-search": ["Tìm kiếm tuần tự", "Linear search"],
  "binary-search": ["Tìm kiếm nhị phân", "Binary search"],
  stack: ["Stack (ngăn xếp)", "Stack"],
  queue: ["Queue (hàng đợi)", "Queue"],
  "bst-insert": ["Chèn vào cây tìm kiếm nhị phân", "Binary search tree insertion"],
  "tree-bfs": ["Duyệt theo chiều rộng (BFS)", "Breadth-first traversal (BFS)"],
  "tree-preorder": ["Duyệt tiền thứ tự (pre-order)", "Pre-order traversal"],
  "tree-inorder": ["Duyệt trung thứ tự (in-order)", "In-order traversal"],
  "tree-postorder": ["Duyệt hậu thứ tự (post-order)", "Post-order traversal"],
};

const CELL: Record<Mark, string> = {
  compare: "bg-amber-400 dark:bg-amber-500",
  move: "bg-rose-500",
  done: "bg-emerald-500",
  active: "bg-violet-500",
  out: "bg-zinc-200 dark:bg-zinc-800",
};
const IDLE = "bg-sky-500";

const parseNumbers = (value: string) =>
  value
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n) && Math.abs(n) <= 999)
    .slice(0, MAX_ITEMS);

function Bars({ frame }: { frame: Frame }) {
  const max = Math.max(1, ...frame.array.map(Math.abs));

  return (
    <div className="flex h-40 items-end justify-center gap-1">
      {frame.array.map((value, i) => (
        <div key={i} className="flex min-w-0 max-w-[3rem] flex-1 flex-col items-center justify-end gap-1">
          <span className="text-[11px] tabular-nums">{value}</span>
          <span className={cn("w-full rounded-t transition-all", frame.marks[i] ? CELL[frame.marks[i]] : IDLE)} style={{ height: `${8 + (Math.abs(value) / max) * 100}px` }} />
          <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">{i}</span>
        </div>
      ))}
    </div>
  );
}

function Boxes({ frame, stack }: { frame: Frame; stack: boolean }) {
  const { say } = useBlockLang();

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {stack ? say("Đỉnh ở bên phải", "Top is on the right") : say("Đầu hàng ở bên trái, cuối hàng bên phải", "Front on the left, back on the right")}
      </p>

      <div className="flex min-h-[3rem] flex-wrap items-center gap-1.5 rounded-lg border-2 border-dashed border-zinc-300 dark:border-zinc-700 p-2">
        {frame.array.map((value, i) => (
          <span key={i} className={cn("flex h-9 min-w-9 items-center justify-center rounded-md px-2 font-mono font-semibold text-white", frame.marks[i] ? CELL[frame.marks[i]] : IDLE)}>
            {value}
          </span>
        ))}
      </div>

      <p className="text-xs">
        {say("Đã lấy ra", "Removed")}: <span className="font-mono">{frame.out?.join(", ") || "—"}</span>
      </p>
    </div>
  );
}

const FILL: Record<Mark, string> = {
  compare: "fill-amber-500",
  move: "fill-rose-500",
  done: "fill-emerald-500",
  active: "fill-violet-500",
  out: "fill-zinc-400",
};

/** Nodes are spread by in-order position, so a child can never overlap another. */
function layout(tree: TreeNode[]) {
  const places = new Map<number, { x: number; y: number }>();
  let column = 0;

  const walk = (i: number | null, depth: number) => {
    if (i === null) return;

    walk(tree[i].left, depth + 1);
    places.set(i, { x: column++, y: depth });
    walk(tree[i].right, depth + 1);
  };

  if (tree.length) walk(0, 0);

  return places;
}

function Tree({ frame }: { frame: Frame }) {
  const { say } = useBlockLang();
  const tree = frame.tree ?? [];
  const places = layout(tree);
  const depth = Math.max(0, ...Array.from(places.values(), (p) => p.y));
  const width = Math.max(places.size, 6) * 44;
  const x = (i: number) => (places.get(i)!.x + 0.5) * 44 + (width - places.size * 44) / 2;
  const y = (i: number) => places.get(i)!.y * 56 + 24;

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${depth * 56 + 48}`} className="mx-auto block" style={{ width, maxWidth: "100%" }} role="img" aria-label={say("Cây tìm kiếm nhị phân", "Binary search tree")}>
          {Array.from(places.keys()).flatMap((i) =>
            [tree[i].left, tree[i].right].map((child) =>
              child !== null && places.has(child) ? (
                <line key={`${i}-${child}`} x1={x(i)} y1={y(i)} x2={x(child)} y2={y(child)} className="stroke-zinc-400 dark:stroke-zinc-600" strokeWidth={2} />
              ) : null
            )
          )}

          {Array.from(places.keys()).map((i) => (
            <g key={i}>
              <circle cx={x(i)} cy={y(i)} r={17} className={frame.marks[i] ? FILL[frame.marks[i]] : "fill-sky-600"} />
              <text x={x(i)} y={y(i)} textAnchor="middle" dominantBaseline="central" className="fill-white text-[13px] font-semibold">
                {tree[i].value}
              </text>
            </g>
          ))}
        </svg>
      </div>

      {frame.out && frame.out.length > 0 && (
        <p className="text-xs">
          {say("Đã thăm", "Visited")}: <span className="font-mono">{frame.out.join(", ")}</span>
        </p>
      )}
    </div>
  );
}

export default function Visualizer({ block }: { block: VizBlock }) {
  const { lang, say } = useBlockLang();
  const ops = isOpsAlgo(block.algo);
  const search = isSearchAlgo(block.algo);
  const initialText = ops ? (block.ops ?? []).join(", ") : block.data.join(", ");
  const initialTarget = block.target ?? block.data[0] ?? 0;
  const [draft, setDraft] = useState(initialText);
  const [targetDraft, setTargetDraft] = useState(String(initialTarget));
  const [input, setInput] = useState({ text: initialText, target: initialTarget });

  const frames = useMemo(
    () =>
      buildFrames(
        block.algo,
        { data: parseNumbers(input.text), ops: input.text.split(","), target: input.target },
        lang
      ),
    [block.algo, input, lang]
  );
  const player = usePlayer(frames.length);
  const frame = frames[player.index];

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setInput({ text: draft, target: Number(targetDraft) || 0 });
    player.reset();
  };

  const field = "h-9 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 font-mono text-sm";

  return (
    <BlockFrame icon={BarChart3} label={say("Trực quan hoá thuật toán", "Algorithm visualizer")}>
      <p className="font-semibold">{block.title ?? say(...TITLES[block.algo])}</p>

      {frame && (ops ? <Boxes frame={frame} stack={block.algo === "stack"} /> : isTreeAlgo(block.algo) ? <Tree frame={frame} /> : <Bars frame={frame} />)}

      <p aria-live="polite" className="min-h-[2.75rem] rounded-lg bg-zinc-100 dark:bg-zinc-800/70 px-3 py-2">
        {frame?.note}
      </p>

      <PlayerControls player={player} />

      <form onSubmit={apply} className="flex flex-wrap items-end gap-2 border-t border-zinc-200 dark:border-zinc-800 pt-3">
        <label className="flex min-w-0 flex-1 basis-52 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
          {ops
            ? say("Thử thao tác của bạn (push 5, pop)", "Try your own operations (push 5, pop)")
            : say(`Thử dữ liệu của bạn (tối đa ${MAX_ITEMS} số nguyên)`, `Try your own input (up to ${MAX_ITEMS} integers)`)}
          <input value={draft} onChange={(e) => setDraft(e.target.value)} className={cn(field, "w-full text-zinc-900 dark:text-zinc-100")} />
        </label>

        {search && (
          <label className="flex w-24 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
            {say("Cần tìm", "Target")}
            <input value={targetDraft} onChange={(e) => setTargetDraft(e.target.value)} inputMode="numeric" className={cn(field, "w-full text-zinc-900 dark:text-zinc-100")} />
          </label>
        )}

        <button type="submit" className={CONTROL}>
          {say("Áp dụng", "Apply")}
        </button>
      </form>
    </BlockFrame>
  );
}
