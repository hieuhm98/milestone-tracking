"use client";

import { useState } from "react";
import { Bug, Check, X } from "lucide-react";
import QuestionText from "@/components/knowledge/QuestionText";
import type { BugHuntBlock } from "@/lib/interactive";
import { cn } from "@/lib/utils";
import { BlockFrame, CONTROL, useBlockLang } from "./shared";

/** Broken on purpose: tap the faulty line(s), then check. */
export default function BugHunt({ block }: { block: BugHuntBlock }) {
  const { say } = useBlockLang();
  const [picked, setPicked] = useState<number[]>([]);
  const [checked, setChecked] = useState(false);
  const lines = block.code.split("\n");
  const found = picked.filter((n) => block.bugs.includes(n)).length;
  const solved = checked && found === block.bugs.length && picked.length === block.bugs.length;

  const toggle = (n: number) => {
    setChecked(false);
    setPicked((now) => (now.includes(n) ? now.filter((x) => x !== n) : [...now, n]));
  };

  const reveal = () => {
    setPicked(block.bugs);
    setChecked(true);
  };

  return (
    <BlockFrame icon={Bug} label={say("Săn bug", "Bug hunt")}>
      <p className="font-semibold">
        <QuestionText text={block.question} />
      </p>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {say(`Chạm vào ${block.bugs.length} dòng có lỗi.`, `Tap the ${block.bugs.length === 1 ? "faulty line" : `${block.bugs.length} faulty lines`}.`)}
      </p>

      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 py-1 font-mono text-[0.8125rem]">
        <div className="w-max min-w-full">
          {lines.map((line, i) => {
            const n = i + 1;
            const chosen = picked.includes(n);
            const bug = block.bugs.includes(n);

            return (
              <button
                key={n}
                type="button"
                aria-pressed={chosen}
                onClick={() => toggle(n)}
                className={cn(
                  "flex w-full items-center gap-3 px-3 py-0.5 text-left leading-6 hover:bg-indigo-100 dark:hover:bg-indigo-950/60",
                  chosen && !checked && "bg-indigo-200 dark:bg-indigo-900/70",
                  chosen && checked && (bug ? "bg-emerald-200 dark:bg-emerald-900/60" : "bg-red-200 dark:bg-red-900/60")
                )}
              >
                <span className="w-6 shrink-0 select-none text-right text-zinc-500">{n}</span>
                <span className="whitespace-pre">{line || " "}</span>
                {chosen && checked && (bug ? <Check className="h-4 w-4 shrink-0" aria-label={say("Đúng", "Correct")} /> : <X className="h-4 w-4 shrink-0" aria-label={say("Không phải", "Not this one")} />)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setChecked(true)} disabled={picked.length === 0} className={cn(CONTROL, "border-indigo-600")}>
          {say("Kiểm tra", "Check")}
        </button>
        <button type="button" onClick={reveal} className={CONTROL}>
          {say("Xem đáp án", "Show answer")}
        </button>
      </div>

      <div aria-live="polite">
        {checked && (
          <div className="space-y-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/70 px-3 py-3">
            {solved ? (
              <>
                <p>
                  <QuestionText text={block.explanation} />
                </p>
                {block.fix && (
                  <pre className="overflow-x-auto rounded-md border border-emerald-500/60 bg-white dark:bg-zinc-950 p-2 font-mono text-[0.8125rem]">
                    {block.fix}
                  </pre>
                )}
              </>
            ) : (
              <p>{say(`Đúng ${found}/${block.bugs.length} dòng. Đọc lại và thử tiếp.`, `${found}/${block.bugs.length} found. Read it again and retry.`)}</p>
            )}
          </div>
        )}
      </div>
    </BlockFrame>
  );
}
