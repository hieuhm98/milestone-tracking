"use client";

import { Workflow } from "lucide-react";
import type { FlowBlock } from "@/lib/interactive";
import { cn } from "@/lib/utils";
import { BlockFrame, PlayerControls, useBlockLang, usePlayer } from "./shared";

/** A sequence diagram that is revealed one message at a time. */
export default function FlowSim({ block }: { block: FlowBlock }) {
  const { say } = useBlockLang();
  // Frame 0 is the actors alone; frame n shows the first n messages.
  const player = usePlayer(block.steps.length + 1);
  const columns = block.actors.length;
  const centre = (i: number) => ((i + 0.5) / columns) * 100;
  const current = player.index > 0 ? block.steps[player.index - 1] : null;

  return (
    <BlockFrame icon={Workflow} label={say("Mô phỏng từng bước", "Step-by-step simulation")}>
      <p className="font-semibold">{block.title}</p>

      <div>
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {block.actors.map((actor, i) => (
            <div
              key={actor}
              className={cn(
                "flex items-center justify-center break-words rounded-lg border px-1 py-1.5 text-center text-xs font-semibold",
                current && (current.from === i || current.to === i)
                  ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60"
                  : "border-zinc-300 dark:border-zinc-700"
              )}
            >
              {actor}
            </div>
          ))}
        </div>

        <ol className="relative min-h-[3rem] pt-2">
          {block.actors.map((actor, i) => (
            <li key={actor} aria-hidden="true" className="absolute bottom-0 top-0 border-l border-dashed border-zinc-200 dark:border-zinc-700" style={{ left: `${centre(i)}%` }} />
          ))}

          {block.steps.slice(0, player.index).map((step, n) => {
            const active = n === player.index - 1;
            const left = centre(Math.min(step.from, step.to));
            const width = Math.abs(centre(step.to) - centre(step.from));

            return (
              <li key={n} className={cn("relative py-1.5", !active && "opacity-60")}>
                <p className="text-center text-xs">
                  <span className="rounded bg-white dark:bg-zinc-900 px-1">
                    <span className="sr-only">
                      {block.actors[step.from]} → {block.actors[step.to]}:{" "}
                    </span>
                    <span className="font-bold text-indigo-700 dark:text-indigo-300">{n + 1}.</span> {step.label}
                  </span>
                </p>

                <div className="relative mt-1 h-3" aria-hidden="true">
                  {width === 0 ? (
                    <span className="absolute top-0 h-3 w-3 -translate-x-1/2 rounded-full bg-indigo-500" style={{ left: `${left}%` }} />
                  ) : (
                    <span className="absolute top-1.5 h-0.5 bg-indigo-500" style={{ left: `${left}%`, width: `${width}%` }}>
                      <span
                        className={cn(
                          "absolute -top-[5px] border-y-[6px] border-y-transparent",
                          step.to > step.from ? "right-0 border-l-[9px] border-l-indigo-500" : "left-0 border-r-[9px] border-r-indigo-500"
                        )}
                      />
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <p aria-live="polite" className="min-h-[2.75rem] rounded-lg bg-zinc-100 dark:bg-zinc-800/70 px-3 py-2">
        {current
          ? current.note ?? current.label
          : say("Bấm Chạy hoặc Bước tiếp. Thử đoán trước xem ai gửi gì cho ai.", "Press Play or Next step. Try to guess who sends what to whom first.")}
      </p>

      <PlayerControls player={player} />
    </BlockFrame>
  );
}
