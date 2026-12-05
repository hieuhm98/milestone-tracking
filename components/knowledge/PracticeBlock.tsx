"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, RotateCcw, X } from "lucide-react";
import { useLang } from "@/context/lang";
import { useProgress } from "@/context/progress";
import BlitzItemCard from "@/components/blitz/BlitzItemCard";
import QuestionText from "@/components/knowledge/QuestionText";
import { itemKey, type BlitzItem } from "@/lib/blitz";
import { gradeDrill, localizeDrill, type Drill, type DrillResponse, type DrillType } from "@/lib/drills";
import { recordDrills } from "@/lib/progress";
import { cn } from "@/lib/utils";

/** The order the format filter lists them in. */
const FORMAT_ORDER: DrillType[] = ["truefalse", "multi", "fill", "match", "order", "spot", "recall"];

type Filter = DrillType | "all";

interface Props {
  slug: string;
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];

  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));

    [out[i], out[j]] = [out[j], out[i]];
  }

  return out;
}

/**
 * Deal a round: shuffled, then spread so the same format rarely appears twice
 * in a row — changing format is half the point of this block.
 */
function deal(drills: Drill[]): Drill[] {
  const byType = new Map<DrillType, Drill[]>();

  for (const d of shuffle(drills)) byType.set(d.type, [...(byType.get(d.type) ?? []), d]);

  const out: Drill[] = [];
  let last: DrillType | null = null;

  while (out.length < drills.length) {
    const entries = Array.from(byType.entries());
    const candidates = entries.filter(([type, list]) => list.length > 0 && type !== last);
    const pool = candidates.length > 0 ? candidates : entries.filter(([, list]) => list.length > 0);
    // Prefer the format with the most left, so no single format bunches up at the end.
    const [type, list] = pool.sort((a, b) => b[1].length - a[1].length)[0];

    out.push(list.shift()!);
    last = type;
  }

  return out;
}

/**
 * Mixed-format practice for one topic: true/false, fill in the blanks,
 * choose several, matching, ordering, spot the inconsistency and recall —
 * the formats the four-option quiz cannot ask.
 *
 * Untimed, one drill at a time, with the explanation after every answer. It
 * uses the drill cards in `components/blitz/` (built for the since-removed
 * Blitz run) and writes only to the recall store (`${slug}#d…`), never the
 * quiz score.
 */
export default function PracticeBlock({ slug }: Props) {
  const { lang, t, pick } = useLang();
  const { update } = useProgress();
  const [drills, setDrills] = useState<Drill[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [deck, setDeck] = useState<Drill[]>([]);
  const [cursor, setCursor] = useState(0);
  const [responses, setResponses] = useState<Record<string, DrillResponse>>({});
  const [round, setRound] = useState(0);

  useEffect(() => {
    let cancelled = false;

    fetch(`/api/drills/${slug}`)
      .then((r) => (r.ok ? r.json() : { drills: [] }))
      .then((data) => {
        if (!cancelled) setDrills(Array.isArray(data.drills) ? data.drills : []);
      })
      .catch(() => {
        if (!cancelled) setDrills([]);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  const counts = useMemo(() => {
    const out = new Map<DrillType, number>();

    for (const d of drills ?? []) out.set(d.type, (out.get(d.type) ?? 0) + 1);

    return out;
  }, [drills]);

  const start = useCallback(
    (next: Filter) => {
      const pool = (drills ?? []).filter((d) => next === "all" || d.type === next);

      setFilter(next);
      setDeck(deal(pool));
      setCursor(0);
      setResponses({});
      setRound((r) => r + 1);
    },
    [drills]
  );

  useEffect(() => {
    if (drills && drills.length > 0) start("all");
  }, [drills, start]);

  if (!drills || drills.length === 0) return null;

  const finished = deck.length > 0 && cursor >= deck.length;
  const current = finished ? null : deck[cursor];
  const currentResponse = current ? responses[current.id] ?? null : null;
  const answered = currentResponse !== null;
  const correctCount = deck.filter((d) => responses[d.id] !== undefined && gradeDrill(d, responses[d.id])).length;

  function submit(response: DrillResponse) {
    if (!current || responses[current.id] !== undefined) return;

    const correct = gradeDrill(current, response);

    setResponses((prev) => ({ ...prev, [current.id]: response }));
    update((prev) => recordDrills(prev, [{ key: itemKey(slug, current.id), correct }]));
  }

  function skip() {
    submit([]);
  }

  const item: BlitzItem | null = current
    ? { key: `${itemKey(slug, current.id)}@${round}`, slug, format: current.type, drill: current }
    : null;
  const isRight = current && answered ? gradeDrill(current, currentResponse) : false;
  const explanation = current ? localizeDrill(current, lang).explanation : "";

  return (
    <section className="mt-10 border-t border-zinc-300 dark:border-zinc-700 pt-8" aria-labelledby="practice-heading">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 id="practice-heading" className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
          {pick("Luyện tập nhiều dạng", "Mixed-format practice")}
        </h2>
        <span className="text-xs text-zinc-500 shrink-0">
          {drills.length} {pick("câu", drills.length === 1 ? "item" : "items")}
        </span>
      </div>
      <p className="text-sm text-zinc-500 mb-4">
        {pick(
          "Đúng/Sai, điền chỗ trống, ghép cặp, sắp thứ tự, tìm chỗ mâu thuẫn — kiểm tra bạn thật sự hiểu, không chỉ nhận ra đáp án.",
          "True/false, fill in the blanks, matching, ordering, spotting inconsistencies — checks that you understand, not just recognise."
        )}
      </p>

      {/* Format filter */}
      <div className="flex flex-wrap gap-2 mb-5" role="group" aria-label={pick("Lọc theo dạng", "Filter by format")}>
        {(["all", ...FORMAT_ORDER.filter((f) => counts.has(f))] as Filter[]).map((f) => {
          const active = filter === f;

          return (
            <button
              key={f}
              type="button"
              onClick={() => start(f)}
              aria-pressed={active}
              className={cn(
                "px-3 py-1.5 rounded-full border text-xs font-medium transition-colors",
                active
                  ? "bg-blue-600 border-blue-600 text-white"
                  : "border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              )}
            >
              {f === "all" ? pick("Tất cả", "All") : t(`blitz.format.${f}`)}
              <span className={cn("ml-1.5 tabular-nums", active ? "text-blue-100" : "text-zinc-400")}>
                {f === "all" ? drills.length : counts.get(f)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Progress */}
      {deck.length > 0 && (
        <div className="flex gap-1 mb-4" aria-hidden="true">
          {deck.map((d, i) => {
            const r = responses[d.id];
            const done = r !== undefined;
            const ok = done && gradeDrill(d, r);

            return (
              <span
                key={d.id}
                className={cn(
                  "h-1.5 flex-1 rounded-full",
                  done ? (ok ? "bg-green-500" : "bg-red-500") : i === cursor ? "bg-blue-500" : "bg-zinc-200 dark:bg-zinc-800"
                )}
              />
            );
          })}
        </div>
      )}

      {item && current && (
        <div className="card space-y-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-500">
            <span className="font-medium uppercase tracking-wider">{t(`blitz.format.${current.type}`)}</span>
            <span className="font-mono">
              {cursor + 1}/{deck.length}
            </span>
          </div>

          <BlitzItemCard
            key={item.key}
            item={item}
            locked={answered}
            response={currentResponse}
            onSubmit={submit}
            keyboard={false}
          />

          {answered ? (
            <div className="space-y-3">
              <div
                role="status"
                className={cn(
                  "rounded-lg px-3 py-2.5 text-sm leading-relaxed",
                  isRight
                    ? "bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200"
                    : "bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-200"
                )}
              >
                <p className="flex items-center gap-1.5 font-semibold mb-1">
                  {isRight ? <Check className="h-4 w-4" aria-hidden="true" /> : <X className="h-4 w-4" aria-hidden="true" />}
                  {isRight ? t("blitz.correct") : t("blitz.wrong")}
                </p>
                <p className="text-zinc-700 dark:text-zinc-300">
                  <QuestionText text={explanation} />
                </p>
              </div>
              <div className="flex justify-end">
                <button type="button" onClick={() => setCursor((c) => c + 1)} className="btn-primary text-sm px-4 py-2 inline-flex items-center gap-1.5">
                  {cursor + 1 < deck.length ? pick("Câu tiếp", "Next") : pick("Xem kết quả", "See results")}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end">
              <button type="button" onClick={skip} className="text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 py-2 -my-1">
                {pick("Bỏ qua", "Skip")}
              </button>
            </div>
          )}
        </div>
      )}

      {finished && (
        <div className="card bg-zinc-100 dark:bg-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">
              {correctCount}/{deck.length}
            </div>
            <div className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
              {Math.round((correctCount / deck.length) * 100)}% {t("quiz.correct")}
            </div>
          </div>
          <button type="button" onClick={() => start(filter)} className="btn-secondary text-sm inline-flex items-center gap-1.5">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {pick("Luyện lại", "Practice again")}
          </button>
        </div>
      )}
    </section>
  );
}
