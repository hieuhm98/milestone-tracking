// Learning-progress store.
//
// The app is public and accounts are optional, so the browser's localStorage is
// the live source of truth. Extra layers keep progress from being tied to a
// single browser session:
//
//   1. A committed snapshot at `data/progress.json` is copied into `public/` at
//      build time, so every deploy ships the latest committed state and a fresh
//      browser seeds from it instead of starting empty.
//   2. On hosts with a writable filesystem (local dev, Railway/Render/Fly, a
//      VPS, Docker) `/api/progress` writes the snapshot back to `data/`.
//      Vercel's runtime filesystem is read-only, so write-back is skipped there
//      and localStorage simply carries on alone.
//   3. A signed-in, approved account syncs the snapshot to Supabase
//      (`lib/cloudProgress.ts`), merged with the same `mergeProgress`.

export const PROGRESS_VERSION = 1;
export const STORAGE_KEY = "progress:v1";
/** Static seed shipped with the build (written by scripts/sync-progress.mjs). */
export const SEED_URL = "/progress.json";
/** Reviews are unbounded over time; keep the snapshot small. */
export const MAX_REVIEWS = 200;
/** A warm-up is at most once per course per day, so this is well over a year. */
export const MAX_WARMUP_LOG = 1000;

/** One topic's quiz state. `answers` maps question id → chosen option index. */
export interface TopicProgress {
  answers: Record<string, number>;
  /** Question count of the topic at the time of the last attempt. */
  total: number;
  /** Correct answers on the most recent attempt. */
  correct: number;
  /** Best percentage ever scored on this topic (0–100). */
  bestPct: number;
  /** How many times results were viewed for this topic. */
  attempts: number;
  updatedAt: string;
}

/** One finished Daily Quick Test / random review session. */
export interface ReviewEntry {
  at: string;
  total: number;
  correct: number;
  groups: string[];
}

/** One mini-lesson's state. Keyed by `${slug}#${lessonId}`. */
export interface LessonProgress {
  /** Score on the last warm-up test (0–100); diagnostic, never blocks. */
  warmupPct: number;
  /** Score on the last and best check tests (0–100). */
  lastCheckPct: number;
  bestCheckPct: number;
  attempts: number;
  completed: boolean;
  completedAt: string | null;
  updatedAt: string;
}

/** Per-question recall, so review draws favour what is weak or stale. */
export interface RecallStat {
  seen: number;
  correct: number;
  lastAt: string;
  /**
   * Whether the most recent answer was right. Optional: stats written before
   * 2026-10-29 lack it. Review ranking leans on this rather than on lifetime
   * accuracy, which never recovers from a single early miss.
   */
  lastCorrect?: boolean;
}

/**
 * One track's final-exam record, keyed by **group id** rather than by slug —
 * the exam is drawn from the whole track, so the track is the thing that gets
 * passed. `passed` and `passedAt` are sticky: a later failed retake never takes
 * a pass away, the same way a weak quiz retake never lowers `bestPct`.
 */
export interface ExamProgress {
  attempts: number;
  /** Best percentage ever scored on this track's exam (0-100). */
  bestPct: number;
  /** The most recent sitting. */
  lastPct: number;
  lastTotal: number;
  lastCorrect: number;
  /** How long the most recent sitting took, in seconds. */
  lastSeconds: number;
  passed: boolean;
  /** When the track was first passed. */
  passedAt: string | null;
  updatedAt: string;
}

/**
 * One track's Blitz record, keyed by **`${group}:${seconds}`** rather than by
 * group alone — a 60-second best and a 180-second best are not comparable
 * numbers, and folding them into one field would mean every longer run
 * permanently beat every shorter one.
 */
export interface BlitzProgress {
  runs: number;
  /** Best score ever posted on this track at this duration. */
  bestScore: number;
  /** Longest correct streak, and most correct answers, in any single run. */
  bestCombo: number;
  bestCorrect: number;
  /** The most recent run. */
  lastScore: number;
  lastCorrect: number;
  lastAnswered: number;
  updatedAt: string;
}

/**
 * One SQL challenge (/practice/sql/challenges), keyed by challenge id. Both
 * fields only ever grow: a solve is never undone, and merging two devices keeps
 * the earliest solve and the larger attempt count.
 */
export interface SqlChallengeProgress {
  /** Graded submissions, accepted or not. */
  attempts: number;
  /** First accepted submission; null while unsolved. */
  solvedAt: string | null;
}

export interface ProgressData {
  version: number;
  updatedAt: string;
  topics: Record<string, TopicProgress>;
  reviews: ReviewEntry[];
  /** Mini-lesson state, keyed by `${slug}#${lessonId}`. */
  lessons: Record<string, LessonProgress>;
  /** Question recall stats, keyed by `${slug}#${questionId}`. */
  recall: Record<string, RecallStat>;
  /** Final-exam results, keyed by **group id** (see `lib/groups.ts`). */
  exams: Record<string, ExamProgress>;
  /** Blitz records, keyed by `blitzKey(group, seconds)`. */
  blitz: Record<string, BlitzProgress>;
  /** SQL challenge results, keyed by challenge id. */
  sqlChallenges: Record<string, SqlChallengeProgress>;
  /**
   * When each course's lesson warm-up was last finished, keyed by **group id**.
   * The warm-up runs once per course per local day (see `warmupDoneToday`).
   */
  warmups: Record<string, string>;
  /**
   * Every finished warm-up (ISO, newest first, capped at MAX_WARMUP_LOG). Kept
   * as a history rather than read off `warmups` or lesson timestamps, which only
   * hold the latest time and would drop past days from the study streak.
   */
  warmupLog: string[];
}

/** A check test at or above this score marks the mini-lesson complete. */
export const PASS_PCT = 70;

export function emptyProgress(): ProgressData {
  return {
    version: PROGRESS_VERSION,
    updatedAt: new Date(0).toISOString(),
    topics: {},
    reviews: [],
    lessons: {},
    recall: {},
    exams: {},
    blitz: {},
    sqlChallenges: {},
    warmups: {},
    warmupLog: [],
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isoOr(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;

  const ms = Date.parse(value);

  return Number.isNaN(ms) ? fallback : new Date(ms).toISOString();
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A percentage, clamped into 0-100. */
function pct(value: unknown): number {
  return Math.max(0, Math.min(100, num(value)));
}

/**
 * Coerce anything (a hand-edited file, an imported backup, a stale localStorage
 * blob) into a valid ProgressData. Unknown fields are dropped rather than
 * trusted, so a malformed snapshot can never crash the app.
 */
export function normalize(raw: unknown): ProgressData {
  if (!isRecord(raw)) return emptyProgress();

  const epoch = new Date(0).toISOString();
  const topics: Record<string, TopicProgress> = {};

  if (isRecord(raw.topics)) {
    for (const [slug, value] of Object.entries(raw.topics)) {
      if (!isRecord(value)) continue;

      const answers: Record<string, number> = {};

      if (isRecord(value.answers)) {
        for (const [qid, choice] of Object.entries(value.answers)) {
          if (typeof choice === "number" && Number.isInteger(choice) && choice >= 0) {
            answers[qid] = choice;
          }
        }
      }

      topics[slug] = {
        answers,
        total: num(value.total),
        correct: num(value.correct),
        bestPct: Math.max(0, Math.min(100, num(value.bestPct))),
        attempts: num(value.attempts),
        updatedAt: isoOr(value.updatedAt, epoch),
      };
    }
  }

  const reviews: ReviewEntry[] = [];

  if (Array.isArray(raw.reviews)) {
    for (const value of raw.reviews) {
      if (!isRecord(value) || typeof value.at !== "string") continue;

      reviews.push({
        at: isoOr(value.at, epoch),
        total: num(value.total),
        correct: num(value.correct),
        groups: Array.isArray(value.groups) ? value.groups.filter((g): g is string => typeof g === "string") : [],
      });
    }
  }

  reviews.sort((a, b) => b.at.localeCompare(a.at));

  const lessons: Record<string, LessonProgress> = {};

  if (isRecord(raw.lessons)) {
    for (const [key, value] of Object.entries(raw.lessons)) {
      if (!isRecord(value)) continue;

      lessons[key] = {
        warmupPct: Math.max(0, Math.min(100, num(value.warmupPct))),
        lastCheckPct: Math.max(0, Math.min(100, num(value.lastCheckPct))),
        bestCheckPct: Math.max(0, Math.min(100, num(value.bestCheckPct))),
        attempts: num(value.attempts),
        completed: value.completed === true,
        completedAt: typeof value.completedAt === "string" ? isoOr(value.completedAt, epoch) : null,
        updatedAt: isoOr(value.updatedAt, epoch),
      };
    }
  }

  const recall: Record<string, RecallStat> = {};

  if (isRecord(raw.recall)) {
    for (const [key, value] of Object.entries(raw.recall)) {
      if (!isRecord(value)) continue;

      recall[key] = {
        seen: num(value.seen),
        correct: num(value.correct),
        lastAt: isoOr(value.lastAt, epoch),
        ...(typeof value.lastCorrect === "boolean" ? { lastCorrect: value.lastCorrect } : {}),
      };
    }
  }

  const exams: Record<string, ExamProgress> = {};

  if (isRecord(raw.exams)) {
    for (const [group, value] of Object.entries(raw.exams)) {
      if (!isRecord(value)) continue;

      exams[group] = {
        attempts: num(value.attempts),
        bestPct: pct(value.bestPct),
        lastPct: pct(value.lastPct),
        lastTotal: num(value.lastTotal),
        lastCorrect: num(value.lastCorrect),
        lastSeconds: num(value.lastSeconds),
        passed: value.passed === true,
        passedAt: typeof value.passedAt === "string" ? isoOr(value.passedAt, epoch) : null,
        updatedAt: isoOr(value.updatedAt, epoch),
      };
    }
  }

  const blitz: Record<string, BlitzProgress> = {};

  if (isRecord(raw.blitz)) {
    for (const [key, value] of Object.entries(raw.blitz)) {
      if (!isRecord(value)) continue;

      blitz[key] = {
        runs: num(value.runs),
        bestScore: num(value.bestScore),
        bestCombo: num(value.bestCombo),
        bestCorrect: num(value.bestCorrect),
        lastScore: num(value.lastScore),
        lastCorrect: num(value.lastCorrect),
        lastAnswered: num(value.lastAnswered),
        updatedAt: isoOr(value.updatedAt, epoch),
      };
    }
  }

  const sqlChallenges: Record<string, SqlChallengeProgress> = {};

  if (isRecord(raw.sqlChallenges)) {
    for (const [id, value] of Object.entries(raw.sqlChallenges)) {
      if (!isRecord(value)) continue;

      sqlChallenges[id] = {
        attempts: num(value.attempts),
        solvedAt: typeof value.solvedAt === "string" ? isoOr(value.solvedAt, epoch) : null,
      };
    }
  }

  const warmups: Record<string, string> = {};

  if (isRecord(raw.warmups)) {
    for (const [group, value] of Object.entries(raw.warmups)) {
      if (typeof value === "string" && !Number.isNaN(Date.parse(value))) warmups[group] = isoOr(value, epoch);
    }
  }

  const warmupLog = Array.isArray(raw.warmupLog)
    ? unionLog(
        raw.warmupLog
          .filter((v): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v)))
          .map((v) => isoOr(v, epoch)),
        []
      )
    : [];

  return {
    version: PROGRESS_VERSION,
    updatedAt: isoOr(raw.updatedAt, epoch),
    topics,
    reviews: reviews.slice(0, MAX_REVIEWS),
    lessons,
    recall,
    exams,
    blitz,
    sqlChallenges,
    warmups,
    warmupLog,
  };
}

/**
 * Combine two snapshots — used when the seed file and localStorage both hold
 * state (a returning browser after a deploy, or an imported backup). Per topic
 * the newer `updatedAt` wins; reviews are unioned and de-duped by timestamp.
 */
export function mergeProgress(a: ProgressData, b: ProgressData): ProgressData {
  const topics: Record<string, TopicProgress> = { ...a.topics };

  for (const [slug, incoming] of Object.entries(b.topics)) {
    const existing = topics[slug];

    if (!existing || incoming.updatedAt >= existing.updatedAt) {
      topics[slug] = { ...incoming, bestPct: Math.max(incoming.bestPct, existing?.bestPct ?? 0) };
    } else {
      topics[slug] = { ...existing, bestPct: Math.max(existing.bestPct, incoming.bestPct) };
    }
  }

  const byTime = new Map<string, ReviewEntry>();
  [...a.reviews, ...b.reviews].forEach((r) => byTime.set(r.at, r));

  const reviews = Array.from(byTime.values())
    .sort((x, y) => y.at.localeCompare(x.at))
    .slice(0, MAX_REVIEWS);

  const lessons: Record<string, LessonProgress> = { ...a.lessons };

  for (const [key, incoming] of Object.entries(b.lessons)) {
    const existing = lessons[key];
    const winner = !existing || incoming.updatedAt >= existing.updatedAt ? incoming : existing;

    // Best score and completion are monotonic — never undone by a merge.
    lessons[key] = {
      ...winner,
      bestCheckPct: Math.max(incoming.bestCheckPct, existing?.bestCheckPct ?? 0),
      attempts: Math.max(incoming.attempts, existing?.attempts ?? 0),
      completed: incoming.completed || (existing?.completed ?? false),
      completedAt: existing?.completedAt ?? incoming.completedAt,
    };
  }

  const recall: Record<string, RecallStat> = { ...a.recall };

  for (const [key, incoming] of Object.entries(b.recall)) {
    const existing = recall[key];

    recall[key] = existing ? mergeRecall(existing, incoming) : incoming;
  }

  const exams: Record<string, ExamProgress> = { ...a.exams };

  for (const [group, incoming] of Object.entries(b.exams)) {
    exams[group] = mergeExam(exams[group], incoming);
  }

  const blitz: Record<string, BlitzProgress> = { ...a.blitz };

  for (const [key, incoming] of Object.entries(b.blitz)) {
    blitz[key] = mergeBlitz(blitz[key], incoming);
  }

  return {
    version: PROGRESS_VERSION,
    updatedAt: a.updatedAt >= b.updatedAt ? a.updatedAt : b.updatedAt,
    topics,
    reviews,
    lessons,
    recall,
    exams,
    blitz,
    sqlChallenges: union(a.sqlChallenges, b.sqlChallenges, mergeSqlChallenge),
    warmups: union(a.warmups, b.warmups, laterIso),
    warmupLog: unionLog(a.warmupLog, b.warmupLog),
  };
}

// ------------------------------------------------------------------ course keys

/**
 * Sections outside the IT curriculum store their progress in the same object
 * under a namespaced slug (`grammar:01-present-time`). They are real progress —
 * they merge and sync like everything else — but they are not topics in
 * the curriculum, so the IT dashboard and the /progress topic list step over them.
 */
export function isCurriculumTopic(key: string): boolean {
  return !keySlug(key).includes(":");
}

/** Progress is keyed by `slug`, `slug#lessonId`, or `slug#questionId`. */
export function keySlug(key: string): string {
  const hash = key.indexOf("#");

  return hash === -1 ? key : key.slice(0, hash);
}

/**
 * Blitz records are keyed by `${group}:${seconds}`, so unlike every other key
 * in the store the course is the prefix rather than a slug that has to be
 * looked up in the catalogue.
 */
export function blitzKey(group: string, seconds: number): string {
  return `${group}:${seconds}`;
}

/** Fold `b` into `a`, reconciling the keys both of them hold. */
function union<T>(a: Record<string, T>, b: Record<string, T>, reconcile: (x: T, y: T) => T): Record<string, T> {
  const out: Record<string, T> = { ...a };

  for (const [key, incoming] of Object.entries(b)) {
    const existing = out[key];

    out[key] = existing ? reconcile(existing, incoming) : incoming;
  }

  return out;
}

/** Two timestamp logs combined: de-duplicated, newest first, capped. */
function unionLog(a: string[], b: string[]): string[] {
  return Array.from(new Set([...a, ...b]))
    .sort((x, y) => y.localeCompare(x))
    .slice(0, MAX_WARMUP_LOG);
}

/** The later of two ISO timestamps. */
function laterIso(a: string, b: string): string {
  return a >= b ? a : b;
}

/** The first time something was completed, ignoring nulls. */
function earliest(a: string | null, b: string | null): string | null {
  if (!a) return b;

  if (!b) return a;

  return a <= b ? a : b;
}

/**
 * Recall is a pair of lifetime tallies. An export is usually an earlier copy of
 * the same history rather than a separate one, so the larger tally is the true
 * count — summing them would double-count it.
 */
/**
 * Which of two sittings is the later one.
 *
 * `updatedAt` decides it almost always, but two records can carry the same
 * millisecond, and falling back to argument order there would make the merge
 * direction-dependent — merging A into B would not match merging B into A.
 * So the tie runs down every field the winner supplies, and only records that
 * agree on all of them are treated as interchangeable.
 */
function laterExam(a: ExamProgress, b: ExamProgress): ExamProgress {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;

  if (a.attempts !== b.attempts) return a.attempts > b.attempts ? a : b;

  if (a.lastPct !== b.lastPct) return a.lastPct > b.lastPct ? a : b;

  if (a.lastCorrect !== b.lastCorrect) return a.lastCorrect > b.lastCorrect ? a : b;

  if (a.lastTotal !== b.lastTotal) return a.lastTotal > b.lastTotal ? a : b;

  if (a.lastSeconds !== b.lastSeconds) return a.lastSeconds > b.lastSeconds ? a : b;

  return a;
}

/**
 * Two records of the same track's exam. Best score, attempts and the pass are
 * monotonic; only the "last sitting" fields follow recency. A record with no
 * attempts means that side never sat the exam, so its zeroed last-sitting
 * fields must never overwrite a real result from the other side.
 */
function mergeExam(a: ExamProgress | undefined, b: ExamProgress): ExamProgress {
  if (!a) return b;

  const newer = laterExam(a, b);
  const older = newer === a ? b : a;
  const lastFrom = newer.attempts > 0 ? newer : older;

  return {
    attempts: Math.max(a.attempts, b.attempts),
    bestPct: Math.max(a.bestPct, b.bestPct),
    lastPct: lastFrom.lastPct,
    lastTotal: lastFrom.lastTotal,
    lastCorrect: lastFrom.lastCorrect,
    lastSeconds: lastFrom.lastSeconds,
    passed: a.passed || b.passed,
    passedAt: earliest(a.passedAt, b.passedAt),
    updatedAt: newer.updatedAt,
  };
}

/**
 * Which of two Blitz records is the later one. Same reasoning as `laterExam`:
 * two records can share a millisecond, and breaking that tie by argument order
 * would make `mergeProgress(a, b)` disagree with `mergeProgress(b, a)`.
 */
function laterBlitz(a: BlitzProgress, b: BlitzProgress): BlitzProgress {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;

  if (a.runs !== b.runs) return a.runs > b.runs ? a : b;

  if (a.lastScore !== b.lastScore) return a.lastScore > b.lastScore ? a : b;

  if (a.lastCorrect !== b.lastCorrect) return a.lastCorrect > b.lastCorrect ? a : b;

  if (a.lastAnswered !== b.lastAnswered) return a.lastAnswered > b.lastAnswered ? a : b;

  return a;
}

/**
 * Two records of the same track+duration. Every "best" is monotonic; only the
 * "last run" fields follow recency, and a record with no runs means that side
 * never played, so its zeroed last-run fields must not overwrite a real result.
 */
function mergeBlitz(a: BlitzProgress | undefined, b: BlitzProgress): BlitzProgress {
  if (!a) return b;

  const newer = laterBlitz(a, b);
  const older = newer === a ? b : a;
  const lastFrom = newer.runs > 0 ? newer : older;

  return {
    runs: Math.max(a.runs, b.runs),
    bestScore: Math.max(a.bestScore, b.bestScore),
    bestCombo: Math.max(a.bestCombo, b.bestCombo),
    bestCorrect: Math.max(a.bestCorrect, b.bestCorrect),
    lastScore: lastFrom.lastScore,
    lastCorrect: lastFrom.lastCorrect,
    lastAnswered: lastFrom.lastAnswered,
    updatedAt: newer.updatedAt,
  };
}

/** Monotonic both ways: the earliest solve, the larger attempt count. */
function mergeSqlChallenge(a: SqlChallengeProgress, b: SqlChallengeProgress): SqlChallengeProgress {
  return { attempts: Math.max(a.attempts, b.attempts), solvedAt: earliest(a.solvedAt, b.solvedAt) };
}

function mergeRecall(a: RecallStat, b: RecallStat): RecallStat {
  // The newer side knows what the latest answer was.
  const newer = b.lastAt > a.lastAt ? b : a;
  const lastCorrect = newer.lastCorrect ?? (newer === a ? b : a).lastCorrect;

  return {
    seen: Math.max(a.seen, b.seen),
    correct: Math.max(a.correct, b.correct),
    lastAt: newer.lastAt,
    ...(lastCorrect !== undefined ? { lastCorrect } : {}),
  };
}

// ---------------------------------------------------------------- localStorage

export function loadLocal(): ProgressData | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveLocal(data: ProgressData): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Quota or private-mode failure — progress stays in memory for this session.
  }
}

// ------------------------------------------------------------------- mutations

interface QuizResult {
  answers: Record<string, number>;
  correct: number;
  total: number;
  /** Only count an attempt when the learner actually viewed their results. */
  attempted: boolean;
}

export function recordQuiz(prev: ProgressData, slug: string, result: QuizResult): ProgressData {
  const now = new Date().toISOString();
  const existing = prev.topics[slug];
  const pct = result.total > 0 ? Math.round((result.correct / result.total) * 100) : 0;

  const topic: TopicProgress = {
    answers: result.answers,
    total: result.total,
    correct: result.correct,
    bestPct: result.attempted ? Math.max(existing?.bestPct ?? 0, pct) : existing?.bestPct ?? 0,
    attempts: (existing?.attempts ?? 0) + (result.attempted ? 1 : 0),
    updatedAt: now,
  };

  return { ...prev, updatedAt: now, topics: { ...prev.topics, [slug]: topic } };
}

/** One finished sitting of a track's final exam. */
export interface ExamResult {
  correct: number;
  total: number;
  /** Wall-clock seconds the learner spent on the paper. */
  seconds: number;
  /** Per-question outcomes, so a sitting also sharpens the review ranking. */
  answered: AnsweredQuestion[];
}

/**
 * Record a finished final exam for one track.
 *
 * A sitting is also logged as a review entry, so an exam feeds the study streak
 * and the review-accuracy figure the same way a Daily Quick Test does — it is,
 * after all, the largest review session the learner ever runs.
 */
export function recordExam(prev: ProgressData, group: string, result: ExamResult): ProgressData {
  const now = new Date().toISOString();
  const existing = prev.exams[group];
  const scored = result.total > 0 ? Math.round((result.correct / result.total) * 100) : 0;
  const passedNow = result.total > 0 && scored >= PASS_PCT;

  const exam: ExamProgress = {
    attempts: (existing?.attempts ?? 0) + 1,
    bestPct: Math.max(existing?.bestPct ?? 0, scored),
    lastPct: scored,
    lastTotal: result.total,
    lastCorrect: result.correct,
    lastSeconds: Math.max(0, Math.round(result.seconds)),
    // Passing is sticky: a weaker retake never takes the pass away.
    passed: (existing?.passed ?? false) || passedNow,
    passedAt: existing?.passedAt ?? (passedNow ? now : null),
    updatedAt: now,
  };

  const reviews = [
    { at: now, total: result.total, correct: result.correct, groups: [group] },
    ...prev.reviews,
  ].slice(0, MAX_REVIEWS);

  return {
    ...prev,
    updatedAt: now,
    reviews,
    recall: applyRecall(prev.recall, result.answered, now),
    exams: { ...prev.exams, [group]: exam },
  };
}

/**
 * Record a graded SQL challenge submission. An accepted one marks the challenge
 * solved (the first solve date sticks); a rejected one only counts the attempt.
 */
export function recordSqlChallenge(prev: ProgressData, id: string, accepted: boolean): ProgressData {
  const now = new Date().toISOString();
  const existing = prev.sqlChallenges[id];

  return {
    ...prev,
    updatedAt: now,
    sqlChallenges: {
      ...prev.sqlChallenges,
      [id]: {
        attempts: (existing?.attempts ?? 0) + 1,
        solvedAt: existing?.solvedAt ?? (accepted ? now : null),
      },
    },
  };
}

export function recordReview(
  prev: ProgressData,
  entry: Omit<ReviewEntry, "at">,
  answered: AnsweredQuestion[] = []
): ProgressData {
  const now = new Date().toISOString();
  const reviews = [{ at: now, ...entry }, ...prev.reviews].slice(0, MAX_REVIEWS);

  return { ...prev, updatedAt: now, reviews, recall: applyRecall(prev.recall, answered, now) };
}

/** One graded answer, identified by `questionKey(slug, questionId)`. */
export interface AnsweredQuestion {
  key: string;
  correct: boolean;
}

function applyRecall(
  recall: Record<string, RecallStat>,
  answered: AnsweredQuestion[],
  now: string
): Record<string, RecallStat> {
  const next = { ...recall };

  for (const { key, correct } of answered) {
    const existing = next[key];

    next[key] = {
      seen: (existing?.seen ?? 0) + 1,
      correct: (existing?.correct ?? 0) + (correct ? 1 : 0),
      lastAt: now,
      lastCorrect: correct,
    };
  }

  return next;
}

/**
 * Record a finished mini-lesson phase. The warm-up is diagnostic — it updates
 * recall and the displayed score but never completes the lesson; only a check
 * test at or above PASS_PCT does that.
 */
export function recordLessonPhase(
  prev: ProgressData,
  key: string,
  phase: "warmup" | "check",
  pct: number,
  answered: AnsweredQuestion[],
  /** The lesson's course (group id); a finished warm-up marks it done for today. */
  course?: string
): ProgressData {
  const now = new Date().toISOString();
  const existing = prev.lessons[key];
  const passed = phase === "check" && pct >= PASS_PCT;

  const lesson: LessonProgress = {
    warmupPct: phase === "warmup" ? pct : existing?.warmupPct ?? 0,
    lastCheckPct: phase === "check" ? pct : existing?.lastCheckPct ?? 0,
    bestCheckPct: phase === "check" ? Math.max(existing?.bestCheckPct ?? 0, pct) : existing?.bestCheckPct ?? 0,
    attempts: (existing?.attempts ?? 0) + (phase === "check" ? 1 : 0),
    completed: (existing?.completed ?? false) || passed,
    completedAt: existing?.completedAt ?? (passed ? now : null),
    updatedAt: now,
  };

  return {
    ...prev,
    updatedAt: now,
    lessons: { ...prev.lessons, [key]: lesson },
    recall: applyRecall(prev.recall, answered, now),
    warmups: phase === "warmup" && course ? { ...prev.warmups, [course]: now } : prev.warmups,
    // A finished warm-up is a study day in its own right (see `warmupLog`).
    warmupLog: phase === "warmup" ? unionLog([now], prev.warmupLog) : prev.warmupLog,
  };
}

/** Whether this course's warm-up was already finished today (local calendar day). */
export function warmupDoneToday(data: ProgressData, course: string, now: Date = new Date()): boolean {
  const last = data.warmups[course];

  return last !== undefined && dayKey(last) === dayKey(now.toISOString());
}

/**
 * Record an English vocabulary round. It only feeds recall (keyed
 * `${slug}#v…`, which no question or drill id can take) — never the lesson's
 * score or completion, so English never gates the IT material.
 */
export function recordVocab(prev: ProgressData, answered: AnsweredQuestion[]): ProgressData {
  if (answered.length === 0) return prev;

  const now = new Date().toISOString();

  return { ...prev, updatedAt: now, recall: applyRecall(prev.recall, answered, now) };
}

/**
 * Record answers from a topic's mixed-format practice block. Like vocab, it
 * only feeds recall (keyed `${slug}#d…`, the same keys Blitz writes) — never
 * the topic's quiz score, attempts or lesson completion.
 */
export function recordDrills(prev: ProgressData, answered: AnsweredQuestion[]): ProgressData {
  if (answered.length === 0) return prev;

  const now = new Date().toISOString();

  return { ...prev, updatedAt: now, recall: applyRecall(prev.recall, answered, now) };
}

const HOUR = 3_600_000;

/**
 * How much a question is worth asking again right now (higher = sooner).
 *
 * - Never answered: top of the list.
 * - Last answer wrong: high, but not straight back — it rests for half an hour.
 * - Last answer right: low weakness, and it rests for half a day; after that it
 *   climbs back over about three days so old material keeps returning.
 * - A large random share, so two sessions over the same pool differ. (The old
 *   ranking used lifetime accuracy with a tiny jitter: one early miss kept a
 *   question at 1/2, 2/3, 3/4… — forever below the perfect ones — so the same
 *   couple of questions opened every warm-up.)
 */
export function reviewPriority(stat: RecallStat | undefined, now: number, random: number = Math.random()): number {
  if (!stat || stat.seen === 0) return 2 + random * 0.5;

  const accuracy = stat.correct / stat.seen;
  // Old stats have no lastCorrect; a perfect record means the last one was right too.
  const lastRight = stat.lastCorrect ?? accuracy === 1;
  const weakness = lastRight ? (1 - accuracy) * 0.4 : 1;
  const hours = Math.max(0, (now - Date.parse(stat.lastAt)) / HOUR);
  const rest = lastRight ? 12 : 0.5;
  const staleness = hours < rest ? -1 : Math.min(1, hours / 72);

  return weakness + staleness + random * 0.8;
}

/** Order a pool of questions so the ones most worth reviewing come first. */
export function rankForReview<T extends { key: string }>(data: ProgressData, pool: T[], now: number = Date.now()): T[] {
  return pool
    .map((item) => ({ item, score: reviewPriority(data.recall[item.key], now) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

export function clearTopic(prev: ProgressData, slug: string): ProgressData {
  const existing = prev.topics[slug];

  if (!existing) return prev;

  const now = new Date().toISOString();

  return {
    ...prev,
    updatedAt: now,
    topics: { ...prev.topics, [slug]: { ...existing, answers: {}, correct: 0, updatedAt: now } },
  };
}

// --------------------------------------------------------------------- derived

export interface TopicStats {
  answered: number;
  total: number;
  correct: number;
  bestPct: number;
  attempts: number;
  started: boolean;
  completed: boolean;
}

export function topicStats(data: ProgressData, slug: string, total?: number): TopicStats {
  const t = data.topics[slug];
  const questionCount = total ?? t?.total ?? 0;
  const answered = t ? Object.keys(t.answers).length : 0;

  return {
    answered,
    total: questionCount,
    correct: t?.correct ?? 0,
    bestPct: t?.bestPct ?? 0,
    attempts: t?.attempts ?? 0,
    started: answered > 0 || (t?.attempts ?? 0) > 0,
    completed: questionCount > 0 && answered >= questionCount && (t?.attempts ?? 0) > 0,
  };
}

export interface OverallStats {
  topicsStarted: number;
  topicsCompleted: number;
  questionsAnswered: number;
  avgBestPct: number;
  reviewSessions: number;
  reviewQuestions: number;
  reviewAccuracy: number;
  lessonsCompleted: number;
  lessonsStarted: number;
  examsTaken: number;
  examsPassed: number;
  blitzRuns: number;
  /** Highest Blitz score posted on any track at any duration. */
  blitzBestScore: number;
  streak: number;
  activeDays: number;
}

/** Local calendar day (YYYY-MM-DD) for an ISO timestamp. */
function dayKey(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function overallStats(data: ProgressData): OverallStats {
  // Curriculum topics only — see `isCurriculumTopic`.
  const topics = Object.entries(data.topics)
    .filter(([slug]) => isCurriculumTopic(slug))
    .map(([, value]) => value);
  const started = topics.filter((t) => Object.keys(t.answers).length > 0 || t.attempts > 0);
  const completed = topics.filter((t) => t.total > 0 && Object.keys(t.answers).length >= t.total && t.attempts > 0);
  const questionsAnswered = topics.reduce((sum, t) => sum + Object.keys(t.answers).length, 0);
  const scored = topics.filter((t) => t.attempts > 0);
  const reviewQuestions = data.reviews.reduce((sum, r) => sum + r.total, 0);
  const reviewCorrect = data.reviews.reduce((sum, r) => sum + r.correct, 0);

  const lessons = Object.entries(data.lessons)
    .filter(([key]) => isCurriculumTopic(key))
    .map(([, value]) => value);
  const exams = Object.values(data.exams);
  const blitz = Object.values(data.blitz);

  const days = new Set<string>();
  data.reviews.forEach((r) => days.add(dayKey(r.at)));
  topics.forEach((t) => {
    if (t.attempts > 0) days.add(dayKey(t.updatedAt));
  });
  lessons.forEach((l) => days.add(dayKey(l.updatedAt)));
  exams.forEach((e) => days.add(dayKey(e.updatedAt)));
  blitz.forEach((b) => days.add(dayKey(b.updatedAt)));
  data.warmupLog.forEach((at) => days.add(dayKey(at)));

  // Walk back from today (or yesterday, so an evening-only habit isn't punished
  // before the day is over) counting consecutive active days.
  let streak = 0;
  const cursor = new Date();

  if (!days.has(dayKey(cursor.toISOString()))) cursor.setDate(cursor.getDate() - 1);

  while (days.has(dayKey(cursor.toISOString()))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    topicsStarted: started.length,
    topicsCompleted: completed.length,
    questionsAnswered,
    avgBestPct: scored.length > 0 ? Math.round(scored.reduce((s, t) => s + t.bestPct, 0) / scored.length) : 0,
    reviewSessions: data.reviews.length,
    reviewQuestions,
    reviewAccuracy: reviewQuestions > 0 ? Math.round((reviewCorrect / reviewQuestions) * 100) : 0,
    lessonsCompleted: lessons.filter((l) => l.completed).length,
    lessonsStarted: lessons.length,
    examsTaken: exams.reduce((sum, e) => sum + e.attempts, 0),
    examsPassed: exams.filter((e) => e.passed).length,
    blitzRuns: blitz.reduce((sum, b) => sum + b.runs, 0),
    blitzBestScore: blitz.reduce((best, b) => Math.max(best, b.bestScore), 0),
    streak,
    activeDays: days.size,
  };
}
