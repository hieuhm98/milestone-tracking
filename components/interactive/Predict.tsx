"use client";

import { useState } from "react";
import { Check, HelpCircle, X } from "lucide-react";
import QuestionText from "@/components/knowledge/QuestionText";
import type { PredictBlock } from "@/lib/interactive";
import { cn } from "@/lib/utils";
import { BlockFrame, CONTROL, useBlockLang } from "./shared";

/** "What happens next?" — asked before the article explains it. */
export default function Predict({ block }: { block: PredictBlock }) {
  const { say } = useBlockLang();
  const [picked, setPicked] = useState<number | null>(null);
  const answered = picked !== null;

  return (
    <BlockFrame icon={HelpCircle} label={say("Đoán trước đã", "Predict first")}>
      <p className="font-semibold">
        <QuestionText text={block.question} />
      </p>

      {block.code && (
        <pre className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 p-3 font-mono text-[0.8125rem] leading-relaxed">
          {block.code}
        </pre>
      )}

      <div className="space-y-2">
        {block.options.map((option, i) => {
          const correct = answered && i === block.answer;
          const wrong = picked === i && !correct;

          return (
            <button
              key={i}
              type="button"
              disabled={answered}
              onClick={() => setPicked(i)}
              className={cn(
                "flex w-full items-start gap-2 whitespace-pre-wrap rounded-lg border px-3 py-2 text-left",
                correct
                  ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50"
                  : wrong
                    ? "border-red-500 bg-red-50 dark:bg-red-950/50"
                    : "border-zinc-300 dark:border-zinc-700",
                !answered && "hover:border-indigo-500"
              )}
            >
              <span className="min-w-0 flex-1">
                <QuestionText text={option} />
              </span>
              {correct && <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-label={say("Đúng", "Correct")} />}
              {wrong && <X className="h-4 w-4 shrink-0 text-red-600" aria-label={say("Sai", "Wrong")} />}
            </button>
          );
        })}
      </div>

      <div aria-live="polite">
        {answered && (
          <p className="rounded-lg bg-zinc-100 dark:bg-zinc-800/70 px-3 py-2">
            <strong>{picked === block.answer ? say("Bạn đoán đúng. ", "You called it. ") : say("Không hẳn. ", "Not quite. ")}</strong>
            <QuestionText text={block.explanation} />
          </p>
        )}
      </div>

      {answered && (
        <button type="button" onClick={() => setPicked(null)} className={CONTROL}>
          {say("Đoán lại", "Try again")}
        </button>
      )}
    </BlockFrame>
  );
}
