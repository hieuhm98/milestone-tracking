// Typed practice drills — the question formats the multiple-choice bank cannot express.
//
// `questions.json` is one shape: a stem, four options, one key. That trains
// *recognition* — with four options in front of you, a distinctive keyword in
// the stem is often enough, and a format you can beat without recalling
// anything stops being interesting long before it stops being useful.
//
// Drills live in a sibling `drills.json` per topic rather than inside
// `questions.json`, deliberately:
//   - the exam, the mini-lesson player and the Daily Quick Test all assume
//     "one stem, one key, one index" and keep working untouched;
//   - `lessons.json` must account for every question in `questions.json`
//     (the validator enforces it), and drills are not lesson material;
//   - a topic with no `drills.json` simply contributes nothing, so the format
//     can roll out topic by topic.

import { type Lang } from "@/lib/i18n";

export type DrillType = "multi" | "recall" | "match" | "order" | "truefalse" | "fill" | "spot";

interface DrillBase {
  id: string;
  type: DrillType;
  prompt: string;
  promptEn: string;
  explanation: string;
  explanationEn: string;
}

/** "Choose TWO" — the format the real SAA-C03 paper uses and the bank cannot. */
export interface MultiDrill extends DrillBase {
  type: "multi";
  /** How many options the learner must select. Must equal `answers.length`. */
  pick: number;
  options: string[];
  optionsEn: string[];
  /** 0-based indices into `options`. */
  answers: number[];
}

/** Free recall — type the service name with no options to choose between. */
export interface RecallDrill extends DrillBase {
  type: "recall";
  /** The canonical answer, shown after grading. */
  answer: string;
  answerEn: string;
  /**
   * Every spelling that counts as right, compared after `normalizeAnswer`.
   * Always include the canonical answer and the bare acronym.
   */
  accept: string[];
  hint?: string;
  hintEn?: string;
}

export interface MatchPair {
  left: string;
  leftEn: string;
  right: string;
  rightEn: string;
}

/** Match each service to its use case. */
export interface MatchDrill extends DrillBase {
  type: "match";
  pairs: MatchPair[];
}

export interface OrderItem {
  text: string;
  textEn: string;
}

/** Put the steps in order — request flows, lifecycle transitions, DR tiers. */
export interface OrderDrill extends DrillBase {
  type: "order";
  /** Stored in the CORRECT order; the runner shuffles a copy for display. */
  items: OrderItem[];
}

/**
 * True / False. The prompt *is* the statement; the card adds the two buttons.
 * Submitted as `[0]` for "true" and `[1]` for "false".
 */
export interface TrueFalseDrill extends DrillBase {
  type: "truefalse";
  answer: boolean;
}

/**
 * Fill in the blanks from a word bank. `text` marks blank k with `[[k]]`
 * (1-based) and `answers[k - 1]` is the option that fills it. The marker
 * number, not its position, names the blank: Vietnamese and English word order
 * differ, so the blanks may come in a different order in the two sentences.
 * Submitted as one option index per blank, in blank order.
 */
export interface FillDrill extends DrillBase {
  type: "fill";
  text: string;
  textEn: string;
  options: string[];
  optionsEn: string[];
  answers: number[];
}

/**
 * Identify the inconsistencies: a short document (design note, ticket, spec…)
 * in which one or two statements are wrong or contradict the rest. Statements
 * keep their authored order — they read as one document. Submitted as the
 * picked statement indices.
 */
export interface SpotDrill extends DrillBase {
  type: "spot";
  context?: string;
  contextEn?: string;
  statements: string[];
  statementsEn: string[];
  answers: number[];
}

export type Drill =
  | MultiDrill
  | RecallDrill
  | MatchDrill
  | OrderDrill
  | TrueFalseDrill
  | FillDrill
  | SpotDrill;

/** `[[1]]`, `[[2]]`… — the blanks of a fill drill. */
export const BLANK_RE = /\[\[(\d)\]\]/g;

/** Split a fill sentence into text runs and blank numbers (0-based). */
export function splitBlanks(text: string): (string | { blank: number })[] {
  const parts: (string | { blank: number })[] = [];
  let last = 0;

  for (const m of Array.from(text.matchAll(BLANK_RE))) {
    const at = m.index ?? 0;

    if (at > last) parts.push(text.slice(last, at));

    parts.push({ blank: Number(m[1]) - 1 });
    last = at + m[0].length;
  }

  if (last < text.length) parts.push(text.slice(last));

  return parts;
}

/** What the learner submitted, by drill type. */
export type DrillResponse = number[] | string;

/**
 * Fold a typed answer down to something comparable.
 *
 * AWS names are written a dozen ways — "Amazon S3", "S3", "amazon-s3",
 * "S3 " — and none of those differences mean the learner was wrong. Case,
 * punctuation and runs of whitespace all collapse; a leading "amazon"/"aws"
 * does not, because `accept` lists the short forms explicitly and dropping the
 * prefix here would let "AWS Glue" match a question about "Glue DataBrew".
 */
export function normalizeAnswer(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]/g, (ch) => ` ${SUPERSCRIPTS[ch]}`)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Superscripts become ordinary characters before punctuation is stripped.
 * Dropping them outright made "O(n²)" normalise to "o n" — the same as "O(n)" —
 * so a learner typing the wrong complexity was graded correct. Mapping them
 * gives "o n 2", which is also what "O(n^2)" normalises to.
 */
const SUPERSCRIPTS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "ⁿ": "n",
};

/** A localized drill, resolved to plain strings for the active language. */
export interface LocalizedDrill {
  id: string;
  type: DrillType;
  prompt: string;
  explanation: string;
  /** multi */
  options?: string[];
  answers?: number[];
  pick?: number;
  /** recall */
  answer?: string;
  hint?: string;
  /** match */
  pairs?: { left: string; right: string }[];
  /** order */
  items?: string[];
  /** truefalse */
  truth?: boolean;
  /** fill */
  text?: string;
  /** spot */
  context?: string;
  statements?: string[];
}

/** Prefer the active language, fall back to the other rather than render blank. */
function text(vi: string | undefined, en: string | undefined, lang: Lang): string {
  if (lang === "en") return en || vi || "";

  return vi || en || "";
}

/** Pick a parallel array, but only when it lines up with the base one. */
function pickArray<T>(base: T[], alt: T[] | undefined, lang: Lang): T[] {
  if (lang !== "en") return base;

  return Array.isArray(alt) && alt.length === base.length ? alt : base;
}

export function localizeDrill(drill: Drill, lang: Lang): LocalizedDrill {
  const common = {
    id: drill.id,
    type: drill.type,
    prompt: text(drill.prompt, drill.promptEn, lang),
    explanation: text(drill.explanation, drill.explanationEn, lang),
  };

  if (drill.type === "multi") {
    return {
      ...common,
      options: pickArray(drill.options, drill.optionsEn, lang),
      answers: drill.answers,
      pick: drill.pick,
    };
  }

  if (drill.type === "recall") {
    return {
      ...common,
      answer: text(drill.answer, drill.answerEn, lang),
      hint: text(drill.hint, drill.hintEn, lang) || undefined,
    };
  }

  if (drill.type === "match") {
    return {
      ...common,
      pairs: drill.pairs.map((p) => ({
        left: text(p.left, p.leftEn, lang),
        right: text(p.right, p.rightEn, lang),
      })),
    };
  }

  if (drill.type === "order") {
    return { ...common, items: drill.items.map((i) => text(i.text, i.textEn, lang)) };
  }

  if (drill.type === "truefalse") return { ...common, truth: drill.answer };

  if (drill.type === "fill") {
    return {
      ...common,
      text: text(drill.text, drill.textEn, lang),
      options: pickArray(drill.options, drill.optionsEn, lang),
      answers: drill.answers,
    };
  }

  return {
    ...common,
    context: text(drill.context, drill.contextEn, lang) || undefined,
    statements: pickArray(drill.statements, drill.statementsEn, lang),
    answers: drill.answers,
    pick: drill.answers.length,
  };
}

/** Compare two index sets ignoring the order they were selected in. */
function sameSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;

  const sortedA = [...a].sort((x, y) => x - y);
  const sortedB = [...b].sort((x, y) => x - y);

  return sortedA.every((v, i) => v === sortedB[i]);
}

/**
 * Grade one response. Returns `false` for a response of the wrong shape rather
 * than throwing — a half-finished drill abandoned when the clock runs out
 * reaches here, and a timeout is a miss, not a crash.
 */
export function gradeDrill(drill: Drill, response: DrillResponse): boolean {
  if (drill.type === "multi" || drill.type === "spot") {
    if (!Array.isArray(response)) return false;

    return sameSet(response, drill.answers);
  }

  if (drill.type === "truefalse") {
    if (!Array.isArray(response) || response.length !== 1) return false;

    return response[0] === (drill.answer ? 0 : 1);
  }

  if (drill.type === "fill") {
    if (!Array.isArray(response) || response.length !== drill.answers.length) return false;

    return response.every((v, i) => v === drill.answers[i]);
  }

  if (drill.type === "recall") {
    if (typeof response !== "string") return false;

    const typed = normalizeAnswer(response);

    if (typed === "") return false;

    return drill.accept.some((a) => normalizeAnswer(a) === typed);
  }

  // Match and order both submit a permutation of display indices. The runner
  // shuffles for display and maps back before grading, so a correct answer is
  // always the identity permutation 0,1,2…
  if (!Array.isArray(response)) return false;

  if (drill.type === "match") {
    if (response.length !== drill.pairs.length) return false;

    return response.every((v, i) => v === i);
  }

  if (response.length !== drill.items.length) return false;

  return response.every((v, i) => v === i);
}

/**
 * How many of the drill's parts the learner got right. Blitz scores a drill
 * all-or-nothing, but the results screen says "3 of 4 pairs", which is the
 * difference between "nearly" and "no idea".
 */
export function partialScore(drill: Drill, response: DrillResponse): { correct: number; total: number } {
  if (drill.type === "match" || drill.type === "order") {
    const total = drill.type === "match" ? drill.pairs.length : drill.items.length;
    const picks = Array.isArray(response) ? response : [];

    return { correct: picks.filter((v, i) => v === i).length, total };
  }

  if (drill.type === "multi" || drill.type === "spot") {
    const picks = Array.isArray(response) ? response : [];

    return { correct: picks.filter((v) => drill.answers.includes(v)).length, total: drill.answers.length };
  }

  if (drill.type === "fill") {
    const picks = Array.isArray(response) ? response : [];

    return { correct: drill.answers.filter((a, i) => picks[i] === a).length, total: drill.answers.length };
  }

  return { correct: gradeDrill(drill, response) ? 1 : 0, total: 1 };
}

/** Coerce an untrusted `drills.json` entry into a Drill, or drop it. */
export function parseDrill(raw: unknown): Drill | null {
  if (typeof raw !== "object" || raw === null) return null;

  const d = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
  const strArray = (v: unknown) =>
    Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && s.trim() !== "")
      ? (v as string[])
      : null;

  const id = str(d.id);
  const prompt = str(d.prompt);
  const promptEn = str(d.promptEn);
  const explanation = str(d.explanation);
  const explanationEn = str(d.explanationEn);

  if (!id || !prompt || !promptEn || !explanation || !explanationEn) return null;

  const base = { id, prompt, promptEn, explanation, explanationEn };

  if (d.type === "multi") {
    const options = strArray(d.options);
    const optionsEn = strArray(d.optionsEn);
    const answers = Array.isArray(d.answers) ? d.answers.filter((n) => Number.isInteger(n)) : [];

    if (!options || !optionsEn || options.length !== optionsEn.length) return null;

    if (answers.length < 2 || answers.some((n) => n < 0 || n >= options.length)) return null;

    return { ...base, type: "multi", options, optionsEn, answers, pick: answers.length };
  }

  if (d.type === "recall") {
    const answer = str(d.answer);
    const answerEn = str(d.answerEn);
    const accept = strArray(d.accept);

    if (!answer || !answerEn || !accept) return null;

    return {
      ...base,
      type: "recall",
      answer,
      answerEn,
      accept,
      hint: str(d.hint) ?? undefined,
      hintEn: str(d.hintEn) ?? undefined,
    };
  }

  if (d.type === "match") {
    if (!Array.isArray(d.pairs) || d.pairs.length < 3) return null;

    const pairs: MatchPair[] = [];

    for (const p of d.pairs) {
      if (typeof p !== "object" || p === null) return null;

      const pair = p as Record<string, unknown>;
      const left = str(pair.left);
      const leftEn = str(pair.leftEn);
      const right = str(pair.right);
      const rightEn = str(pair.rightEn);

      if (!left || !leftEn || !right || !rightEn) return null;

      pairs.push({ left, leftEn, right, rightEn });
    }

    return { ...base, type: "match", pairs };
  }

  if (d.type === "order") {
    if (!Array.isArray(d.items) || d.items.length < 3) return null;

    const items: OrderItem[] = [];

    for (const i of d.items) {
      if (typeof i !== "object" || i === null) return null;

      const item = i as Record<string, unknown>;
      const itemText = str(item.text);
      const textEn = str(item.textEn);

      if (!itemText || !textEn) return null;

      items.push({ text: itemText, textEn });
    }

    return { ...base, type: "order", items };
  }

  if (d.type === "truefalse") {
    if (typeof d.answer !== "boolean") return null;

    return { ...base, type: "truefalse", answer: d.answer };
  }

  const indices = (v: unknown, size: number) =>
    Array.isArray(v) && v.length > 0 && v.every((n) => Number.isInteger(n) && n >= 0 && n < size)
      ? (v as number[])
      : null;

  if (d.type === "fill") {
    const fillText = str(d.text);
    const textEn = str(d.textEn);
    const options = strArray(d.options);
    const optionsEn = strArray(d.optionsEn);

    if (!fillText || !textEn || !options || !optionsEn || options.length !== optionsEn.length) return null;

    const answers = indices(d.answers, options.length);

    if (!answers) return null;

    // Every blank must be present in both sentences, or one would be unanswerable.
    const blanksIn = (t: string) => new Set(splitBlanks(t).flatMap((p) => (typeof p === "string" ? [] : [p.blank])));

    for (const t of [fillText, textEn]) {
      const found = blanksIn(t);

      if (found.size !== answers.length || answers.some((_, k) => !found.has(k))) return null;
    }

    return { ...base, type: "fill", text: fillText, textEn, options, optionsEn, answers };
  }

  if (d.type === "spot") {
    const statements = strArray(d.statements);
    const statementsEn = strArray(d.statementsEn);

    if (!statements || !statementsEn || statements.length !== statementsEn.length) return null;

    const answers = indices(d.answers, statements.length);

    if (!answers || answers.length >= statements.length) return null;

    return {
      ...base,
      type: "spot",
      statements,
      statementsEn,
      answers,
      context: str(d.context) ?? undefined,
      contextEn: str(d.contextEn) ?? undefined,
    };
  }

  return null;
}
