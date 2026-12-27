// Interactive blocks inside course articles. An author writes a fenced code
// block whose language names the block — ```flow, ```viz, ```predict,
// ```scenario, ```bughunt or ```playground — in the article's own language, so
// there are no bilingual fields. All but `playground` hold JSON.
//
// Fences never contain a `## ` line, so blocks leave section numbering (and
// therefore saved lesson progress) alone. `scripts/validate-content.mjs` checks
// every block; keep its rules in step with `parseBlock`.

export const BLOCK_KINDS = ["flow", "viz", "predict", "scenario", "bughunt", "playground"] as const;

export type BlockKind = (typeof BLOCK_KINDS)[number];

export const VIZ_ALGOS = [
  "bubble-sort",
  "selection-sort",
  "insertion-sort",
  "merge-sort",
  "quick-sort",
  "linear-search",
  "binary-search",
  "stack",
  "queue",
  "bst-insert",
  "tree-bfs",
  "tree-preorder",
  "tree-inorder",
  "tree-postorder",
] as const;

export type VizAlgo = (typeof VIZ_ALGOS)[number];

export interface FlowStep {
  /** Index into `actors`. `from === to` is work done inside one actor. */
  from: number;
  to: number;
  label: string;
  note?: string;
}

export interface FlowBlock {
  kind: "flow";
  title: string;
  actors: string[];
  steps: FlowStep[];
}

export interface VizBlock {
  kind: "viz";
  algo: VizAlgo;
  title?: string;
  data: number[];
  target?: number;
  /** For `stack` and `queue`: "push 4", "pop". */
  ops?: string[];
}

export interface PredictBlock {
  kind: "predict";
  question: string;
  code?: string;
  options: string[];
  answer: number;
  explanation: string;
}

export type Verdict = "best" | "ok" | "bad";

export interface ScenarioChoice {
  label: string;
  outcome: string;
  tradeoff: string;
  verdict: Verdict;
}

export interface ScenarioBlock {
  kind: "scenario";
  situation: string;
  choices: ScenarioChoice[];
}

export interface BugHuntBlock {
  kind: "bughunt";
  question: string;
  code: string;
  /** 1-based line numbers of the faulty lines. */
  bugs: number[];
  explanation: string;
  fix?: string;
}

export interface PlaygroundBlock {
  kind: "playground";
  code: string;
}

export type Block = FlowBlock | VizBlock | PredictBlock | ScenarioBlock | BugHuntBlock | PlaygroundBlock;

export function isBlockKind(value: string): value is BlockKind {
  return (BLOCK_KINDS as readonly string[]).includes(value);
}

/** Reads a markdown `<pre>` node (hast) and says whether it is one of our blocks. */
export function fencedBlock(pre: unknown): { kind: BlockKind; source: string } | null {
  const code = (pre as any)?.children?.[0];
  const classes: string[] = code?.properties?.className ?? [];
  const kind = classes.find((c) => c.startsWith("language-"))?.slice("language-".length);

  if (!kind || !isBlockKind(kind)) return null;

  return { kind, source: (code.children ?? []).map((c: any) => c.value ?? "").join("") };
}

const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const list = <T>(v: unknown, item: (x: unknown) => x is T, min = 1): v is T[] =>
  Array.isArray(v) && v.length >= min && v.every(item);
const int = (v: unknown, below: number): boolean => Number.isInteger(v) && (v as number) >= 0 && (v as number) < below;

/** The block a fence describes, or null when it is malformed (the page then shows the source). */
export function parseBlock(kind: BlockKind, source: string): Block | null {
  if (kind === "playground") return source.trim() ? { kind, code: source.replace(/\n+$/, "") } : null;

  let raw: any;

  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }

  if (!raw || typeof raw !== "object") return null;

  if (kind === "flow") {
    const actors = raw.actors;

    if (!text(raw.title) || !list(actors, text, 2)) return null;

    const ok =
      Array.isArray(raw.steps) &&
      raw.steps.length > 0 &&
      raw.steps.every((s: any) => int(s?.from, actors.length) && int(s?.to, actors.length) && text(s?.label));

    return ok ? { ...raw, kind } : null;
  }

  if (kind === "viz") {
    if (!(VIZ_ALGOS as readonly string[]).includes(raw.algo)) return null;

    const data = Array.isArray(raw.data) ? raw.data.filter((n: unknown) => Number.isFinite(n)) : [];

    return { ...raw, kind, data };
  }

  if (kind === "predict") {
    const ok = text(raw.question) && list(raw.options, text, 2) && int(raw.answer, raw.options.length) && text(raw.explanation);

    return ok ? { ...raw, kind } : null;
  }

  if (kind === "scenario") {
    const ok =
      text(raw.situation) &&
      Array.isArray(raw.choices) &&
      raw.choices.length >= 2 &&
      raw.choices.every(
        (c: any) => text(c?.label) && text(c?.outcome) && text(c?.tradeoff) && ["best", "ok", "bad"].includes(c?.verdict)
      );

    return ok ? { ...raw, kind } : null;
  }

  if (!text(raw.question) || !text(raw.code) || !text(raw.explanation)) return null;

  const lines = raw.code.split("\n").length;
  const ok = Array.isArray(raw.bugs) && raw.bugs.length > 0 && raw.bugs.every((n: unknown) => int((n as number) - 1, lines));

  return ok ? { ...raw, kind } : null;
}
