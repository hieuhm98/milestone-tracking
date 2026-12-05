"use client";

import { useEffect, useState } from "react";
import { BookOpen, ClipboardCheck, RotateCcw, type LucideIcon } from "lucide-react";
import { useLang } from "@/context/lang";
import TopicCatalogue from "@/components/knowledge/TopicCatalogue";
import ReviewSession from "@/components/knowledge/ReviewSession";
import ExamTracks from "@/components/exam/ExamTracks";
import { cn } from "@/lib/utils";

type Tab = "topics" | "review" | "exam";

const TABS: { id: Tab; icon: LucideIcon; vi: string; en: string }[] = [
  { id: "topics", icon: BookOpen, vi: "Chủ đề", en: "Topics" },
  { id: "review", icon: RotateCcw, vi: "Ôn tập", en: "Review" },
  { id: "exam", icon: ClipboardCheck, vi: "Thi cuối khoá", en: "Final test" },
];

const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab.id === value);

/**
 * Knowledge, Random Review and the Final Test in one page, one tab each.
 * The tab lives in `?tab=` (read without useSearchParams, to avoid Suspense),
 * so the old /knowledge-review and /exam addresses can redirect straight to it.
 */
export default function KnowledgePage() {
  const { pick } = useLang();
  const [tab, setTab] = useState<Tab>("topics");

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");

    if (isTab(requested)) setTab(requested);
  }, []);

  function choose(next: Tab) {
    setTab(next);

    const url = new URL(window.location.href);

    if (next === "topics") {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", next);
    }

    window.history.replaceState(null, "", url.toString());
  }

  return (
    <div className="max-w-6xl space-y-5">
      <h1 className="text-2xl font-bold">{pick("Kiến thức & Ôn tập", "Knowledge & Review")}</h1>

      <div
        role="tablist"
        aria-label={pick("Mục", "Sections")}
        className="flex gap-1 border-b border-zinc-200 dark:border-zinc-800 overflow-x-auto"
      >
        {TABS.map(({ id, icon: Icon, vi, en }) => {
          const active = tab === id;

          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={active}
              aria-controls={`panel-${id}`}
              onClick={() => choose(id)}
              className={cn(
                "inline-flex items-center gap-2 px-3 sm:px-4 py-2.5 -mb-px border-b-2 text-sm whitespace-nowrap transition-colors",
                active
                  ? "border-blue-600 text-blue-700 dark:text-blue-300 font-medium"
                  : "border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {pick(vi, en)}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "topics" && <TopicCatalogue />}
        {tab === "review" && <ReviewSession />}
        {tab === "exam" && <ExamTracks />}
      </div>
    </div>
  );
}
