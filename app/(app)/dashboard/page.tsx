"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { useLang } from "@/context/lang";
import { useProgress } from "@/context/progress";
import { PASS_PCT, isCurriculumTopic, overallStats, topicStats, type ExamProgress } from "@/lib/progress";
import { GROUPS, DEFAULT_GROUP, GROUP_ACCENT } from "@/lib/groups";
import { cn } from "@/lib/utils";
import GroupIcon from "@/components/GroupIcon";
import { PageLoading } from "@/components/learn/PageState";
import ReviewSession from "@/components/knowledge/ReviewSession";

interface StaticTopic {
  slug: string;
  group: string;
  title: string;
  titleEn?: string;
  questionCount?: number;
}

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mt-1">{value}</div>
      {hint && <div className="text-xs text-zinc-500 mt-0.5">{hint}</div>}
    </div>
  );
}

/**
 * Home: the learner's progress at a glance — streak and totals, the Daily
 * Quick Test, final-test results, per-topic scores and review history.
 * Deliberately no links to other pages; the sidebar is the navigation.
 */
export default function HomePage() {
  const { t, pick, lang } = useLang();
  const { progress, ready } = useProgress();
  const [topics, setTopics] = useState<StaticTopic[]>([]);
  const [lessonTotal, setLessonTotal] = useState(0);
  useEffect(() => {
    fetch("/api/knowledge")
      .then((r) => r.json())
      .then((data: StaticTopic[]) => setTopics(data ?? []))
      .catch(() => setTopics([]));

    fetch("/api/lessons")
      .then((r) => r.json())
      .then((data: { lessons: unknown[] }[]) =>
        setLessonTotal(Array.isArray(data) ? data.reduce((n, tp) => n + (tp.lessons?.length ?? 0), 0) : 0)
      )
      .catch(() => setLessonTotal(0));
  }, []);

  const stats = useMemo(() => overallStats(progress), [progress]);

  // Tracks the learner has actually sat, in curriculum order.
  const examRows = useMemo(
    () =>
      GROUPS.map((group) => ({ group, exam: progress.exams[group.id] }))
        .filter((row): row is { group: (typeof GROUPS)[number]; exam: ExamProgress } =>
          Boolean(row.exam && row.exam.attempts > 0)
        ),
    [progress]
  );

  // Only topics with something recorded — the full catalogue lives on /knowledge.
  const startedTopics = useMemo(() => {
    const known = new Map(topics.map((tp) => [tp.slug, tp]));

    return Object.keys(progress.topics)
      .filter(isCurriculumTopic)
      .map((slug) => {
        const topic = known.get(slug);
        const stat = topicStats(progress, slug, topic?.questionCount);

        return { slug, topic, stat };
      })
      .filter((row) => row.stat.started)
      .sort((a, b) => (progress.topics[b.slug]?.updatedAt ?? "").localeCompare(progress.topics[a.slug]?.updatedAt ?? ""));
  }, [progress, topics]);

  const dateFmt = new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  if (!ready) return <PageLoading />;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">{pick("Tiến độ học tập", "Your progress")}</h1>
        <p className="text-zinc-600 dark:text-zinc-400 text-sm mt-1">
          {pick(
            "Chuỗi ngày học, test nhanh hằng ngày, kết quả thi và điểm từng chủ đề.",
            "Your study streak, the daily quick test, final-test results and per-topic scores."
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatTile
          label={t("progress.streak")}
          value={`${stats.streak} ${t("progress.streakDays")}`}
          hint={`${stats.activeDays} ${t("progress.activeDays")}`}
        />
        <StatTile
          label={pick("Bài nhỏ hoàn thành", "Mini-lessons done")}
          value={`${stats.lessonsCompleted}${lessonTotal ? `/${lessonTotal}` : ""}`}
          hint={`${stats.topicsCompleted}/${topics.length || "—"} ${pick("chủ đề", "topics")}`}
        />
        <StatTile label={t("progress.questionsAnswered")} value={String(stats.questionsAnswered)} />
        <StatTile label={t("progress.avgScore")} value={`${stats.avgBestPct}%`} />
      </div>

      <section aria-label={t("review.quickTitle")}>
        <ReviewSession quick />
      </section>

      {/* Final tests */}
      {examRows.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t("exam.indexTitle")}</h2>
          <div className="space-y-2">
            {examRows.map(({ group, exam }) => {
              const accent = GROUP_ACCENT[group.accent];

              return (
                <div key={group.id} className="card flex flex-wrap items-center gap-x-3 gap-y-2">
                  <GroupIcon group={group.id} className={cn("text-lg", accent.text)} />
                  <span className="flex-1 min-w-0 basis-full sm:basis-auto text-sm font-medium truncate">
                    {pick(group.label, group.labelEn)}
                  </span>
                  {exam.passed && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded border bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800 shrink-0">
                      {t("exam.passed")}
                    </span>
                  )}
                  <div
                    className="h-1.5 flex-1 sm:flex-none sm:w-28 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden"
                    aria-hidden="true"
                  >
                    <div
                      className={cn(
                        "h-full rounded-full",
                        exam.bestPct >= PASS_PCT ? "bg-green-500" : accent.bar
                      )}
                      style={{ width: `${exam.bestPct}%` }}
                    />
                  </div>
                  <span className="text-xs text-zinc-500 tabular-nums shrink-0">
                    {exam.bestPct}% · {exam.attempts} {t("exam.attempts").toLowerCase()}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* By topic */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("progress.byTopic")}</h2>

        {startedTopics.length === 0 ? (
          <p className="card text-sm text-zinc-500">{t("progress.notStarted")}</p>
        ) : (
          <div className="space-y-2">
            {startedTopics.map(({ slug, topic, stat }) => {
              const group = GROUPS.find((g) => g.id === (topic?.group ?? DEFAULT_GROUP));
              const accent = GROUP_ACCENT[group?.accent ?? "blue"];
              // Clamped: a topic that lost questions since the last attempt can
              // otherwise report over 100% and overrun its own bar.
              const pct = stat.total > 0 ? Math.min(100, Math.round((stat.answered / stat.total) * 100)) : 0;

              return (
                <div key={slug} className="card">
                  <div className="flex items-start sm:items-center gap-3">
                    <GroupIcon group={group?.id} className="text-base mt-0.5 sm:mt-0 text-zinc-600 dark:text-zinc-300" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {topic ? pick(topic.title, topic.titleEn) : slug}
                      </div>
                      <div className="mt-1.5 h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden" aria-hidden="true">
                        <div className={cn("h-full rounded-full transition-all", accent.bar)} style={{ width: `${pct}%` }} />
                      </div>

                      {/* Too little room for a side column on a phone, so the
                          same numbers sit under the bar instead. */}
                      <div className="sm:hidden mt-1.5 flex items-baseline gap-2 text-xs">
                        <span className="font-mono text-zinc-700 dark:text-zinc-300 shrink-0">
                          {stat.answered}/{stat.total || "?"}
                        </span>
                        <span className="text-zinc-500">
                          {stat.attempts > 0
                            ? `${t("progress.best")} ${stat.bestPct}% · ${stat.attempts} ${t("progress.attempts")}`
                            : "—"}
                        </span>
                      </div>
                    </div>
                    <div className="hidden sm:block text-right shrink-0">
                      <div className="text-sm font-mono text-zinc-700 dark:text-zinc-300">
                        {stat.answered}/{stat.total || "?"}
                      </div>
                      <div className="text-xs text-zinc-500">
                        {stat.attempts > 0
                          ? `${t("progress.best")} ${stat.bestPct}% · ${stat.attempts} ${t("progress.attempts")}`
                          : "—"}
                      </div>
                    </div>
                    {stat.completed && (
                      <span className="shrink-0 text-green-600 dark:text-green-400">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span className="sr-only">{pick("Hoàn thành", "Completed")}</span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Review history */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("progress.recentSessions")}</h2>
          {stats.reviewSessions > 0 && (
            <span className="text-xs text-zinc-500">
              {stats.reviewSessions} · {t("progress.reviewAccuracy")} {stats.reviewAccuracy}%
            </span>
          )}
        </div>

        {progress.reviews.length === 0 ? (
          <p className="card text-sm text-zinc-500">{t("progress.noSessions")}</p>
        ) : (
          // Spelled out rather than `.card`: its p-5 beats any p-0 utility, and
          // the rows need to own their own padding for the divider to reach.
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden divide-y divide-zinc-200 dark:divide-zinc-800">
            {progress.reviews.slice(0, 15).map((r) => {
              const pct = r.total > 0 ? Math.round((r.correct / r.total) * 100) : 0;

              return (
                <div
                  key={r.at}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 sm:px-4 py-2.5 text-sm"
                >
                  <span className="order-1 text-xs text-zinc-500 font-mono shrink-0 sm:w-40">
                    {dateFmt.format(new Date(r.at))}
                  </span>
                  <span className="order-4 sm:order-2 flex flex-wrap gap-x-2 gap-y-0.5 w-full sm:w-auto sm:flex-1 min-w-0">
                    {r.groups.map((id) => {
                      const g = GROUPS.find((x) => x.id === id);

                      return (
                        <span key={id} className="text-xs text-zinc-500">
                          {g ? <><GroupIcon group={g.id} className="inline mr-1 -mt-0.5" />{pick(g.label, g.labelEn)}</> : id}
                        </span>
                      );
                    })}
                  </span>
                  <span className="order-2 sm:order-3 ml-auto sm:ml-0 font-mono text-zinc-700 dark:text-zinc-300 shrink-0">
                    {r.correct}/{r.total}
                  </span>
                  <span
                    className={cn(
                      "order-3 sm:order-4 text-xs font-medium shrink-0 w-10 text-right",
                      pct >= 80
                        ? "text-green-600 dark:text-green-400"
                        : pct >= 50
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-red-600 dark:text-red-400"
                    )}
                  >
                    {pct}%
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
