"use client";

import { useState } from "react";
import { GitBranch } from "lucide-react";
import QuestionText from "@/components/knowledge/QuestionText";
import type { ScenarioBlock, Verdict } from "@/lib/interactive";
import { cn } from "@/lib/utils";
import { BlockFrame, useBlockLang } from "./shared";

const VERDICT: Record<Verdict, { vi: string; en: string; className: string }> = {
  best: { vi: "Hợp lý nhất", en: "Strongest choice", className: "bg-emerald-600" },
  ok: { vi: "Được, nhưng phải trả giá", en: "Works, at a price", className: "bg-amber-600" },
  bad: { vi: "Không giải quyết đúng vấn đề", en: "Misses the problem", className: "bg-red-600" },
};

/** A situation with several moves; every move shows what it costs, so all are worth trying. */
export default function Scenario({ block }: { block: ScenarioBlock }) {
  const { say } = useBlockLang();
  const [picked, setPicked] = useState<number | null>(null);
  const [tried, setTried] = useState<number[]>([]);
  const choice = picked === null ? null : block.choices[picked];

  const choose = (i: number) => {
    setPicked(i);
    setTried((seen) => (seen.includes(i) ? seen : [...seen, i]));
  };

  return (
    <BlockFrame icon={GitBranch} label={say("Tình huống: bạn chọn gì?", "Scenario: what would you do?")}>
      <p className="font-semibold">
        <QuestionText text={block.situation} />
      </p>

      <div className="space-y-2">
        {block.choices.map((c, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={picked === i}
            onClick={() => choose(i)}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left hover:border-indigo-500",
              picked === i ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60" : "border-zinc-300 dark:border-zinc-700"
            )}
          >
            <span className="min-w-0 flex-1">
              <QuestionText text={c.label} />
            </span>
            {tried.includes(i) && <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", VERDICT[c.verdict].className)} aria-hidden="true" />}
          </button>
        ))}
      </div>

      <div aria-live="polite">
        {choice && (
          <div className="space-y-2 rounded-lg bg-zinc-100 dark:bg-zinc-800/70 px-3 py-3">
            <span className={cn("inline-block rounded px-2 py-0.5 text-xs font-semibold text-white", VERDICT[choice.verdict].className)}>
              {say(VERDICT[choice.verdict].vi, VERDICT[choice.verdict].en)}
            </span>
            <p>
              <strong>{say("Điều xảy ra: ", "What happens: ")}</strong>
              <QuestionText text={choice.outcome} />
            </p>
            <p>
              <strong>{say("Đánh đổi: ", "Trade-off: ")}</strong>
              <QuestionText text={choice.tradeoff} />
            </p>
          </div>
        )}
      </div>

      {tried.length > 0 && tried.length < block.choices.length && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {say(
            `Đã thử ${tried.length}/${block.choices.length} phương án — xem cả phương án còn lại để biết vì sao.`,
            `${tried.length}/${block.choices.length} tried — open the others to see why.`
          )}
        </p>
      )}
    </BlockFrame>
  );
}
