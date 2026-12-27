"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, type LucideIcon } from "lucide-react";
import { useLang } from "@/context/lang";
import { cn } from "@/lib/utils";

/** The language of the article a block sits in — it differs from the UI's in side-by-side mode. */
export const BlockLang = createContext<"vi" | "en" | null>(null);

export function useBlockLang() {
  const article = useContext(BlockLang);
  const { lang } = useLang();
  const active: "vi" | "en" = article ?? (lang === "en" ? "en" : "vi");

  return { lang: active, say: (vi: string, en: string) => (active === "en" ? en : vi) };
}

export function BlockFrame({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className="not-prose my-6 overflow-hidden rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-zinc-900 text-sm text-zinc-800 dark:text-zinc-200"
    >
      <p className="flex items-center gap-2 border-b border-indigo-200 dark:border-indigo-900/70 bg-indigo-50 dark:bg-indigo-950/50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-200">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {label}
      </p>

      <div className="space-y-3 p-3 sm:p-4">{children}</div>
    </section>
  );
}

export const CONTROL =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:hover:bg-transparent";

const SPEEDS = [0.5, 1, 2];

/** Play / step state over `total` frames. */
export function usePlayer(total: number) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const last = Math.max(total - 1, 0);
  const at = Math.min(index, last);

  useEffect(() => {
    if (!playing) return;

    if (at >= last) {
      setPlaying(false);

      return;
    }

    const timer = window.setTimeout(() => setIndex(at + 1), 1100 / speed);

    return () => window.clearTimeout(timer);
  }, [playing, at, last, speed]);

  return {
    index: at,
    last,
    playing,
    speed,
    setSpeed,
    toggle: () => {
      if (!playing && at >= last) setIndex(0);

      setPlaying(!playing);
    },
    step: (by: number) => {
      setPlaying(false);
      setIndex(Math.min(Math.max(at + by, 0), last));
    },
    reset: () => {
      setPlaying(false);
      setIndex(0);
    },
  };
}

export function PlayerControls({ player }: { player: ReturnType<typeof usePlayer> }) {
  const { say } = useBlockLang();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={player.toggle} className={cn(CONTROL, "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-500 dark:hover:bg-indigo-500")}>
        {player.playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
        {player.playing ? say("Dừng", "Pause") : say("Chạy", "Play")}
      </button>

      <button type="button" onClick={() => player.step(-1)} disabled={player.index === 0} className={CONTROL} aria-label={say("Lùi một bước", "Previous step")}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>

      <button type="button" onClick={() => player.step(1)} disabled={player.index >= player.last} className={CONTROL}>
        {say("Bước tiếp", "Next step")}
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>

      <button type="button" onClick={player.reset} className={CONTROL} aria-label={say("Làm lại từ đầu", "Reset")}>
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
      </button>

      <label className="ml-auto flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
        {say("Tốc độ", "Speed")}
        <select
          value={player.speed}
          onChange={(e) => player.setSpeed(Number(e.target.value))}
          className="h-9 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </label>

      <span className="w-full text-xs tabular-nums text-zinc-500 dark:text-zinc-400 sm:w-auto">
        {say("Bước", "Step")} {player.index + 1}/{player.last + 1}
      </span>
    </div>
  );
}
