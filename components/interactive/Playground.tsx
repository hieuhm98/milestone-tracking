"use client";

import { useEffect, useRef, useState } from "react";
import { Play, RotateCcw, Square, Terminal } from "lucide-react";
import type { PlaygroundBlock } from "@/lib/interactive";
import { cn } from "@/lib/utils";
import { BlockFrame, CONTROL, useBlockLang } from "./shared";

const TIME_LIMIT_MS = 3000;

// Runs inside a Web Worker: no DOM, and the page can kill it, so an endless loop
// only costs the learner the time limit. Output is capped before it is posted,
// or a loop that logs would flood the page.
const RUNNER = `
let lines = 0;
const show = (v) => {
  if (typeof v === "string") return v;
  if (v === undefined || typeof v === "function" || typeof v === "symbol") return String(v);
  if (v instanceof Error) return v.name + ": " + v.message;
  try { return JSON.stringify(v, (k, x) => typeof x === "bigint" ? x + "n" : x); } catch { return String(v); }
};
const post = (text, error) => {
  if (lines > 200) return;
  lines += 1;
  self.postMessage({ text: lines > 200 ? "…" : text.slice(0, 2000), error });
};
for (const name of ["log", "info", "warn", "debug", "table"]) console[name] = (...args) => post(args.map(show).join(" "), false);
console.error = (...args) => post(args.map(show).join(" "), true);
self.addEventListener("unhandledrejection", (e) => post("Uncaught (in promise) " + show(e.reason), true));
self.addEventListener("error", (e) => { e.preventDefault(); post(e.message, true); });
self.onmessage = (e) => {
  try { (0, eval)(e.data); } catch (err) { post(show(err), true); }
};
`;

interface Line {
  text: string;
  error: boolean;
}

export default function Playground({ block }: { block: PlaygroundBlock }) {
  const { say } = useBlockLang();
  const [code, setCode] = useState(block.code);
  const [output, setOutput] = useState<Line[] | null>(null);
  const [running, setRunning] = useState(false);
  const worker = useRef<Worker | null>(null);
  const timer = useRef<number>();

  const stop = () => {
    window.clearTimeout(timer.current);
    worker.current?.terminate();
    worker.current = null;
    setRunning(false);
  };

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      worker.current?.terminate();
    },
    []
  );

  const run = () => {
    stop();
    setOutput([]);
    setRunning(true);

    const url = URL.createObjectURL(new Blob([RUNNER], { type: "text/javascript" }));
    const next = new Worker(url);

    URL.revokeObjectURL(url);
    next.onmessage = (e: MessageEvent<Line>) => setOutput((lines) => [...(lines ?? []), e.data]);
    next.postMessage(code);
    worker.current = next;
    // Timers and promises may still be pending, so the worker lives until the limit.
    timer.current = window.setTimeout(stop, TIME_LIMIT_MS);
  };

  const reset = () => {
    stop();
    setCode(block.code);
    setOutput(null);
  };

  return (
    <BlockFrame icon={Terminal} label={say("Thử sửa và chạy (JavaScript)", "Edit and run (JavaScript)")}>
      <textarea
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run();
        }}
        rows={Math.min(Math.max(code.split("\n").length, 4), 22)}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        wrap="off"
        aria-label={say("Mã JavaScript", "JavaScript code")}
        className="w-full resize-y rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 p-3 font-mono text-[0.8125rem] leading-relaxed"
      />

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={run} className={cn(CONTROL, "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-500 dark:hover:bg-indigo-500")}>
          <Play className="h-4 w-4" aria-hidden="true" />
          {say("Chạy", "Run")}
        </button>
        {running && (
          <button type="button" onClick={stop} className={CONTROL}>
            <Square className="h-4 w-4" aria-hidden="true" />
            {say("Dừng", "Stop")}
          </button>
        )}
        <button type="button" onClick={reset} className={CONTROL}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          {say("Khôi phục", "Reset")}
        </button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Ctrl + Enter</span>
      </div>

      {output && (
        <div role="log" className="max-h-64 overflow-auto rounded-lg bg-zinc-900 dark:bg-black p-3 font-mono text-[0.8125rem] text-zinc-100">
          {output.map((line, i) => (
            <div key={i} className={cn("whitespace-pre-wrap", line.error && "text-red-300")}>
              {line.text}
            </div>
          ))}
          {output.length === 0 && (
            <div className="text-zinc-300">{running ? say("Đang chạy…", "Running…") : say("(không in ra gì)", "(nothing was printed)")}</div>
          )}
        </div>
      )}
    </BlockFrame>
  );
}
