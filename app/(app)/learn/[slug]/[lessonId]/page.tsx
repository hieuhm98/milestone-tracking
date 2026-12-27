"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import { useLang } from "@/context/lang";
import { useProgress } from "@/context/progress";
import ArticleRenderer from "@/components/knowledge/ArticleRenderer";
import BilingualArticle from "@/components/knowledge/BilingualArticle";
import LessonTest, { type TestQuestion } from "@/components/learn/LessonTest";
import LessonPdfExport from "@/components/learn/LessonPdfExport";
import LessonAudio from "@/components/learn/LessonAudio";
import { PageError, PageLoading } from "@/components/learn/PageState";
import { type Question } from "@/components/knowledge/QuizBlock";
import {
  courseWarmup,
  lessonKey,
  nextLesson,
  questionKey,
  reviewCandidates,
  sliceSections,
  type Lesson,
  type LessonTopic,
} from "@/lib/lessons";
import {
  PASS_PCT,
  rankForReview,
  recordLessonPhase,
  recordVocab,
  warmupDoneToday,
  type AnsweredQuestion,
} from "@/lib/progress";
import { lessonVocab, unseenVocabCount, vocabRound, type VocabItem } from "@/lib/vocab";
import { courseTopics, topicGroup } from "@/lib/courses";
import { useVocabStep } from "@/lib/useVocabStep";
import { getGroup } from "@/lib/groups";
import { cn } from "@/lib/utils";

/**
 * The warm-up runs once per course per day and asks one question from every
 * lesson finished in the course, at least WARMUP_MIN (topped up from those
 * lessons) and at most WARMUP_MAX (weakest/stalest lessons first, the rest
 * rotate in on later days).
 */
const WARMUP_MIN = 5;
const WARMUP_MAX = 20;
/** How many earlier-lesson questions the check mixes in: a range, drawn per session. */
const CHECK_REVIEW: [number, number] = [1, 3];
/** Recently studied topics the review draws from. */
const REVIEW_TOPICS = 6;

const between = ([min, max]: [number, number]) => min + Math.floor(Math.random() * (max - min + 1));
/** Questions drawn from the whole topic for a recap lesson's check. */
const RECAP_CHECK = 5;

type Phase = "warmup" | "read" | "check" | "vocab" | "done";

interface TopicData {
  content: string;
  contentEn?: string | null;
  questions: Question[];
  vocab?: VocabItem[];
}

export default function LessonPlayerPage() {
  const { slug, lessonId } = useParams<{ slug: string; lessonId: string }>();
  const { pick, lang, dual } = useLang();
  const { progress, ready, update } = useProgress();

  const [topics, setTopics] = useState<LessonTopic[]>([]);
  const [topicData, setTopicData] = useState<TopicData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>("warmup");
  const [warmupPct, setWarmupPct] = useState<number | null>(null);
  const [checkPct, setCheckPct] = useState<number | null>(null);
  const [built, setBuilt] = useState(false);
  const [warmupQs, setWarmupQs] = useState<TestQuestion[]>([]);
  const [checkQs, setCheckQs] = useState<TestQuestion[]>([]);
  const [vocabQs, setVocabQs] = useState<TestQuestion[]>([]);
  const [vocabPct, setVocabPct] = useState<number | null>(null);
  // Bumped per vocabulary round so LessonTest remounts with fresh state.
  const [vocabRoundNo, setVocabRoundNo] = useState(0);
  // The learner's choice to include the English step at all (per browser).
  const [vocabOn, setVocabOn] = useVocabStep();

  const key = lessonKey(slug, lessonId);
  const topic = topics.find((tp) => tp.slug === slug) ?? null;
  const lesson: Lesson | null = topic?.lessons.find((l) => l.id === lessonId) ?? null;
  const state = progress.lessons[key];
  const wordsInLesson = useMemo(
    () => (topicData?.vocab && lesson ? lessonVocab(topicData.vocab, lesson.id) : []),
    [topicData, lesson]
  );

  const toVocabQuestions = useCallback(
    (items: VocabItem[]): TestQuestion[] =>
      items.map((item) => ({ ...item, slug, key: questionKey(slug, item.id) })),
    [slug]
  );

  // Curriculum map + this topic's content and questions.
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setLoadError(false);

      // A network failure is an error worth a retry; a 404 for the article is
      // simply "not found" and falls through to that message below.
      let failed = false;
      const [map, data] = await Promise.all([
        fetch("/api/lessons")
          .then((r) => {
            if (!r.ok) throw new Error(String(r.status));

            return r.json();
          })
          .catch(() => {
            failed = true;

            return [];
          }),
        fetch(`/api/knowledge/${slug}?vocab=1`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => {
            failed = true;

            return null;
          }),
      ]);

      if (cancelled) return;

      setTopics(Array.isArray(map) ? map : []);
      setTopicData(data);
      setLoadError(failed);
      setLoading(false);
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  // Build the warm-up and check sets once — they must not reshuffle mid-session.
  useEffect(() => {
    if (built || loading || !ready || !lesson || !topicData) return;

    let cancelled = false;

    async function build() {
      const activeLesson = lesson as Lesson;
      const own = topicData!.questions;
      const ownById = new Map(own.map((q) => [q.id, q]));

      // Review stays inside the course: an IT Fundamentals lesson must never
      // recall AWS questions just because AWS lessons were studied more recently.
      const course = topic ? topicGroup(topic) : null;
      const sameCourse = course ? courseTopics(topics, course) : [];
      const candidates = reviewCandidates(sameCourse, progress, { excludeKey: key, maxTopics: REVIEW_TOPICS });
      // The warm-up is once a day per course; later lessons that day skip it.
      const warmCandidates =
        course && !warmupDoneToday(progress, course)
          ? courseWarmup(sameCourse, progress, { excludeKey: key, min: WARMUP_MIN, max: WARMUP_MAX })
          : [];
      const otherSlugs = Array.from(new Set([...candidates, ...warmCandidates].map((c) => c.slug))).filter(
        (s) => s !== slug
      );

      const fetched = await Promise.all(
        otherSlugs.map((s) =>
          fetch(`/api/knowledge/${s}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => [s, (d?.questions ?? []) as Question[]] as const)
            .catch(() => [s, [] as Question[]] as const)
        )
      );

      if (cancelled) return;

      const byslug: Record<string, Question[]> = { [slug]: own };
      fetched.forEach(([s, qs]) => {
        byslug[s] = qs;
      });

      const toTestQuestion = (s: string, id: string, review: boolean): TestQuestion | null => {
        const source = s === slug ? ownById.get(id) : byslug[s]?.find((q) => q.id === id);

        return source ? { ...source, slug: s, key: questionKey(s, id), review } : null;
      };

      const rankedReview = rankForReview(progress, candidates);
      const reviewQuestions = rankedReview
        .map((c) => toTestQuestion(c.slug, c.questionId, true))
        .filter((q): q is TestQuestion => q !== null);

      // The warm-up recalls ONLY material already studied — it never previews
      // the lesson about to be read. A lesson with nothing behind it (mini-lesson
      // 1 of a fresh study path) therefore has no warm-up at all, so a learner is
      // never shown a question before reading the content it is drawn from.
      const warmReview = warmCandidates
        .map((c) => toTestQuestion(c.slug, c.questionId, true))
        .filter((q): q is TestQuestion => q !== null);

      // Check: this lesson's own questions (or a topic-wide draw for a recap),
      // plus review questions the warm-up did not already use.
      let checkOwn: TestQuestion[];

      if (activeLesson.questionIds.length > 0) {
        checkOwn = activeLesson.questionIds
          .map((id) => toTestQuestion(slug, id, false))
          .filter((q): q is TestQuestion => q !== null);
      } else {
        const topicPool = own.map((q) => ({ key: questionKey(slug, q.id), id: q.id }));
        checkOwn = rankForReview(progress, topicPool)
          .slice(0, RECAP_CHECK)
          .map((item) => toTestQuestion(slug, item.id, false))
          .filter((q): q is TestQuestion => q !== null);
      }

      const usedInWarmup = new Set(warmReview.map((q) => q.key));
      const checkReview = reviewQuestions.filter((q) => !usedInWarmup.has(q.key)).slice(0, between(CHECK_REVIEW));

      setWarmupQs(warmReview);
      setCheckQs([...checkOwn, ...checkReview]);
      setVocabQs(toVocabQuestions(vocabRound(lessonVocab(topicData!.vocab ?? [], activeLesson.id), slug, progress)));
      // Nothing to recall yet: open straight on the reading phase.
      if (warmReview.length === 0) setPhase("read");
      setBuilt(true);
    }

    void build();

    return () => {
      cancelled = true;
    };
    // Intentionally built once per lesson: `progress` changes as answers are
    // recorded, and rebuilding mid-session would swap the questions underfoot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, loading, ready, lesson, topicData, slug, key]);

  const finishWarmup = useCallback(
    (answered: AnsweredQuestion[], pct: number) => {
      setWarmupPct(pct);
      update((prev) => recordLessonPhase(prev, key, "warmup", pct, answered, topic ? topicGroup(topic) : undefined));
      setPhase("read");
    },
    [key, update, topic]
  );

  const finishCheck = useCallback(
    (answered: AnsweredQuestion[], pct: number) => {
      setCheckPct(pct);
      update((prev) => recordLessonPhase(prev, key, "check", pct, answered));
      // The English step comes after the IT result is already recorded, so
      // skipping or failing it can never cost the lesson its completion.
      setPhase(vocabOn && vocabQs.length > 0 ? "vocab" : "done");
    },
    [key, update, vocabQs.length, vocabOn]
  );

  // Switching English off mid-round ends the round; nothing half-answered is recorded.
  useEffect(() => {
    if (!vocabOn && phase === "vocab") setPhase("done");
  }, [vocabOn, phase]);

  const finishVocab = useCallback(
    (answered: AnsweredQuestion[], pct: number) => {
      setVocabPct(pct);
      update((prev) => recordVocab(prev, answered));
      setPhase("done");
    },
    [update]
  );

  // Another round of this lesson's words. `progress` already holds the last
  // round's answers, so unseen words come first and the whole lesson gets covered.
  const startVocabRound = useCallback(() => {
    setVocabQs(toVocabQuestions(vocabRound(wordsInLesson, slug, progress)));
    setVocabPct(null);
    setVocabRoundNo((n) => n + 1);
    setPhase("vocab");
  }, [toVocabQuestions, wordsInLesson, slug, progress]);

  const body = useMemo(() => {
    if (!topicData || !lesson) return "";

    const source = lang === "en" && topicData.contentEn ? topicData.contentEn : topicData.content;

    return sliceSections(source, lesson.sections);
  }, [topicData, lesson, lang]);

  if (loading || !ready) return <PageLoading />;

  if (loadError) return <PageError onRetry={() => setAttempt((n) => n + 1)} />;

  if (!topic || !lesson) {
    return (
      <div className="text-center py-20">
        <p className="text-zinc-500">{pick("Không tìm thấy bài học.", "Mini-lesson not found.")}</p>
        <Link href="/learn" className="text-blue-600 dark:text-blue-400 text-sm mt-2 py-2 inline-block hover:underline">
          {pick("← Khoá học của tôi", "← My courses")}
        </Link>
      </div>
    );
  }

  const position = topic.lessons.findIndex((l) => l.id === lesson.id) + 1;
  // "Next lesson" stays inside the course: finishing AWS should not roll into DSA.
  const course = getGroup(topicGroup(topic));
  const courseHref = course ? `/learn/course/${course.id}` : "/learn";
  const upcoming = nextLesson(courseTopics(topics, topicGroup(topic)), slug, lesson.id);
  const passed = checkPct !== null && checkPct >= PASS_PCT;
  const unseenWords = unseenVocabCount(wordsInLesson, slug, progress);
  const bilingual = dual && Boolean(topicData?.contentEn);
  // The lesson's own check questions, in lesson order, for the PDF's practice section.
  const lessonQuestions = lesson.questionIds
    .map((id) => topicData?.questions.find((q) => q.id === id))
    .filter((q): q is Question => q !== undefined);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <nav aria-label={pick("Đường dẫn", "Breadcrumb")} className="flex min-w-0 items-center gap-1 text-xs text-zinc-500">
          <Link
            href={courseHref}
            className="py-2 -my-2 hover:text-zinc-700 dark:hover:text-zinc-300 shrink-0"
          >
            {course ? pick(course.label, course.labelEn) : pick("Khoá học của tôi", "My courses")}
          </Link>
          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <Link
            href={`/learn/${slug}`}
            className="min-w-0 py-2 -my-2 hover:text-zinc-700 dark:hover:text-zinc-300 truncate"
          >
            {pick(topic.title, topic.titleEn)}
          </Link>
        </nav>
        <h1 className="text-2xl font-bold mt-1">{pick(lesson.title, lesson.titleEn)}</h1>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mt-1">
          <p className="text-xs text-zinc-500">
            {pick("Bài", "Lesson")} {position}/{topic.lessons.length}
            {state?.completed && (
              <span className="ml-2 inline-flex items-center gap-1 text-green-600 dark:text-green-400">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {pick("đã hoàn thành", "completed")}
              </span>
            )}
          </p>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {topicData && (
              <LessonPdfExport
                courseLabel={course?.label ?? "Khoá học"}
                courseLabelEn={course?.labelEn ?? "Course"}
                topicTitle={topic.title}
                topicTitleEn={topic.titleEn}
                lessonTitle={lesson.title}
                lessonTitleEn={lesson.titleEn}
                position={position}
                total={topic.lessons.length}
                sections={lesson.sections}
                content={topicData.content}
                contentEn={topicData.contentEn}
                questions={lessonQuestions}
              />
            )}

            {wordsInLesson.length > 0 && (
              <button
                type="button"
                role="switch"
                aria-checked={vocabOn}
                onClick={() => setVocabOn(!vocabOn)}
                title={pick(
                  "Bật/tắt bước từ vựng tiếng Anh ở cuối mỗi bài nhỏ. Áp dụng cho mọi bài.",
                  "Turn the English vocabulary step at the end of each mini-lesson on or off. Applies to every lesson."
                )}
                className="flex items-center gap-2 py-1.5 -my-1.5 text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                <span>{pick("Từ vựng tiếng Anh", "English vocabulary")}</span>
                <span
                  aria-hidden
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                    vocabOn ? "bg-blue-600" : "bg-zinc-300 dark:bg-zinc-700"
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
                      vocabOn ? "translate-x-[18px]" : "translate-x-0.5"
                    )}
                  />
                </span>
                <span className="w-6 text-left font-medium">{vocabOn ? pick("Bật", "On") : pick("Tắt", "Off")}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Phase rail */}
      <ol aria-label={pick("Các bước của bài", "Lesson steps")} className="flex flex-wrap items-center gap-2 text-xs">
        {[
          // The warm-up step only exists when there is earlier material to recall.
          ...(warmupQs.length > 0 ? [["warmup", pick("Khởi động", "Warm-up")] as [Phase, string]] : []),
          ["read", pick("Đọc", "Read")] as [Phase, string],
          ["check", pick("Kiểm tra", "Check")] as [Phase, string],
          ...(vocabOn && wordsInLesson.length > 0
            ? [["vocab", pick("Từ vựng", "Vocabulary")] as [Phase, string]]
            : []),
        ].map(([id, label], i) => {
          const order: Phase[] = ["warmup", "read", "check", "vocab", "done"];
          const done = order.indexOf(phase) > order.indexOf(id);
          const active = phase === id;

          return (
            <li
              key={id}
              aria-current={active ? "step" : undefined}
              className={cn(
                "inline-flex items-center gap-1 px-2.5 py-1 rounded-full border",
                active && "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800",
                done && "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800",
                !active && !done && "bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border-zinc-200 dark:border-zinc-700"
              )}
            >
              {done && <Check className="h-3 w-3" aria-hidden="true" />}
              {i + 1} · {label}
              {done && <span className="sr-only">{pick("(đã xong)", "(done)")}</span>}
            </li>
          );
        })}
      </ol>

      {!built && <PageLoading className="min-h-[12rem]" />}

      {built && phase === "warmup" && warmupQs.length > 0 && (
        <div className="space-y-3">
          <LessonTest
            questions={warmupQs}
            heading={pick("Khởi động", "Warm-up")}
            blurb={pick(
              "Khởi động của hôm nay cho khóa này: mỗi bài bạn đã học có một câu ôn. Làm xong một lần là các bài sau trong ngày bỏ qua bước này. Sai cũng không sao — đây là để đo, không phải để chấm.",
              "Today's warm-up for this course: one question from each lesson you have finished. Do it once and the rest of today's lessons skip it. Getting these wrong is fine — it is a gauge, not a grade."
            )}
            ctaLabel={pick("Bắt đầu đọc →", "Start reading →")}
            onFinish={finishWarmup}
          />
          {/* Nothing is recorded, so a skipped warm-up neither counts toward
              the streak nor marks the course as warmed up today. Emptying the
              set also drops the step from the rail instead of ticking it. */}
          <button
            type="button"
            onClick={() => {
              setWarmupQs([]);
              setPhase("read");
            }}
            className="inline-block py-2 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
          >
            {pick("Bỏ qua khởi động →", "Skip warm-up →")}
          </button>
        </div>
      )}

      {built && phase === "read" && (
        <div className="space-y-5">
          {warmupPct !== null && (
            <div className="text-xs text-zinc-500">
              {pick("Khởi động", "Warm-up")}: {warmupPct}%
            </div>
          )}

          <LessonAudio
            slug={slug}
            sections={lesson.sections}
            content={topicData!.content}
            contentEn={topicData!.contentEn}
          />

          {bilingual ? (
            <BilingualArticle
              vi={topicData!.content}
              en={topicData!.contentEn!}
              sections={lesson.sections}
              accent={course?.accent}
            />
          ) : (
            <ArticleRenderer content={body} accent={course?.accent} />
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <button type="button" onClick={() => setPhase("check")} className="btn-primary text-sm px-4 py-2">
              {pick("Làm bài kiểm tra →", "Take the check test →")}
            </button>
            <Link
              href={`/knowledge/${slug}`}
              className="inline-block py-2 -my-2 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
            >
              {pick("Xem toàn bộ bài viết", "View the full article")}
            </Link>
          </div>
        </div>
      )}

      {built && phase === "check" && (
        checkQs.length > 0 ? (
          <LessonTest
            questions={checkQs}
            heading={pick("Kiểm tra", "Check")}
            blurb={pick(
              `Câu hỏi của bài này cộng vài câu ôn lại. Đạt ${PASS_PCT}% để hoàn thành bài.`,
              `This lesson's questions plus a few from earlier. Score ${PASS_PCT}% to complete the lesson.`
            )}
            ctaLabel={pick("Xem kết quả →", "See result →")}
            onFinish={finishCheck}
          />
        ) : (
          <div className="card text-sm text-zinc-500">
            {pick("Bài này chưa có câu hỏi kiểm tra.", "No check questions for this lesson.")}
          </div>
        )
      )}

      {built && phase === "vocab" && vocabQs.length > 0 && (
        <div className="space-y-3">
          <LessonTest
            key={vocabRoundNo}
            questions={vocabQs}
            heading={pick("Từ vựng tiếng Anh", "English vocabulary")}
            blurb={pick(
              `Nghĩa của các từ tiếng Anh dùng trong bài này (${wordsInLesson.length} từ, mỗi lượt ${vocabQs.length}). Không tính vào điểm bài học.`,
              `The meaning of English words used in this lesson (${wordsInLesson.length} words, ${vocabQs.length} per round). Does not count towards the lesson score.`
            )}
            ctaLabel={pick("Xem kết quả →", "See result →")}
            onFinish={finishVocab}
          />
          <button
            type="button"
            onClick={() => setPhase("done")}
            className="inline-block py-2 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
          >
            {pick("Bỏ qua phần từ vựng →", "Skip vocabulary →")}
          </button>
        </div>
      )}

      {phase === "done" && (
        <div className="space-y-4">
          <div
            className={cn(
              "card border-l-4",
              passed ? "border-l-green-500" : "border-l-amber-500"
            )}
          >
            <div className="text-3xl font-bold">{checkPct}%</div>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              {passed
                ? pick("Đạt — bài học đã hoàn thành.", "Passed — mini-lesson completed.")
                : pick(
                    `Chưa đạt ${PASS_PCT}%. Đọc lại rồi thử lại — điểm cao nhất của bạn vẫn được giữ.`,
                    `Below ${PASS_PCT}%. Re-read and try again — your best score is kept.`
                  )}
            </p>
            {warmupPct !== null && (
              <p className="text-xs text-zinc-500 mt-2">
                {pick("Khởi động", "Warm-up")} {warmupPct}% → {pick("Kiểm tra", "Check")} {checkPct}%
              </p>
            )}
          </div>

          {wordsInLesson.length > 0 && !vocabOn && (
            <p className="text-xs text-zinc-500">
              {pick("Bước từ vựng tiếng Anh đang tắt.", "The English vocabulary step is off.")}{" "}
              <button
                type="button"
                onClick={() => setVocabOn(true)}
                className="py-2 -my-2 text-blue-600 dark:text-blue-400 hover:underline"
              >
                {pick("Bật lại", "Turn it on")}
              </button>
            </p>
          )}

          {wordsInLesson.length > 0 && vocabOn && (
            <div className="card flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm min-w-0">
                <div className="font-medium">
                  {pick("Từ vựng tiếng Anh", "English vocabulary")}
                  {vocabPct !== null && <span className="ml-2 text-zinc-500">{vocabPct}%</span>}
                </div>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {unseenWords > 0
                    ? pick(
                        `Còn ${unseenWords}/${wordsInLesson.length} từ chưa luyện trong bài này.`,
                        `${unseenWords} of ${wordsInLesson.length} words in this lesson not practised yet.`
                      )
                    : pick(
                        `Đã luyện cả ${wordsInLesson.length} từ — lượt tiếp theo ưu tiên từ bạn hay sai.`,
                        `All ${wordsInLesson.length} words practised — the next round favours the ones you miss.`
                      )}
                </p>
              </div>
              <button type="button" onClick={startVocabRound} className="btn-secondary text-sm">
                {vocabPct === null
                  ? pick("Luyện từ vựng", "Practise words")
                  : pick("Thêm một lượt từ", "Another round of words")}
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {upcoming ? (
              <Link
                href={`/learn/${upcoming.topic.slug}/${upcoming.lesson.id}`}
                className="btn-primary text-sm px-4 py-2"
              >
                {pick("Bài tiếp theo", "Next lesson")}: {pick(upcoming.lesson.title, upcoming.lesson.titleEn)} →
              </Link>
            ) : (
              <Link href={courseHref} className="btn-primary text-sm px-4 py-2">
                {pick("Hoàn thành khoá học 🎉", "Course complete 🎉")}
              </Link>
            )}
            <button
              type="button"
              onClick={() => {
                setPhase("read");
                setCheckPct(null);
                setVocabPct(null);
                setBuilt(false);
              }}
              className="btn-secondary text-sm"
            >
              {pick("Đọc lại & thử lại", "Re-read & retry")}
            </button>
            <Link href={`/learn/${slug}`} className="btn-secondary text-sm">
              {pick("Về chủ đề", "Back to topic")}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
