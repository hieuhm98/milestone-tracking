// Validate the file-based knowledge content.
//
//   node scripts/validate-content.mjs            # every topic
//   node scripts/validate-content.mjs req-       # only slugs starting with req-
//
// Checks, per topic folder under knowledge-content/:
//   - meta.json parses and carries the bilingual fields + a known group
//   - article.md / article.en.md exist and have the SAME number of `## ` sections
//     (the reading mode zips the two languages section by section)
//   - questions.json parses, ids are unique, options/optionsEn line up, and
//     `answer` is a valid 0-based index
//   - optionExplanations / optionExplanationsEn (optional) are present in both
//     languages and carry exactly one non-empty reason per option
//   - lessons.json (optional) covers every article section exactly once, in
//     order, and only references question ids that exist
//   - drills.json (optional) holds well-formed typed drills whose ids do not
//     collide with any question id in the same topic
//   - vocab.json (optional) holds English-vocabulary questions, each tied to a
//     real lesson, with ids that collide with no question or drill id
//
// Exits non-zero if anything fails, so it can gate a commit or a build.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const CONTENT_DIR = path.join(process.cwd(), "knowledge-content");
const KNOWN_GROUPS = new Set(["it-fundamentals", "ba", "po", "pm", "req", "dev", "dsa", "sa", "rust", "quant"]);
const prefix = process.argv[2] ?? "";
const DRILL_TYPES = new Set(["multi", "recall", "match", "order", "truefalse", "fill", "spot"]);
/** `[[1]]`, `[[2]]`… mark the blanks of a fill drill. Mirrors BLANK_RE in lib/drills.ts. */
const BLANK_RE = /\[\[(\d)\]\]/g;
const VOCAB_POS = new Set(["n", "v", "adj", "adv", "prep", "conj", "phrase"]);

// Interactive blocks in articles. Mirrors `parseBlock` in lib/interactive.ts.
const BLOCK_RE = /^```(flow|viz|predict|scenario|bughunt|playground)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm;
const VIZ_ALGOS = new Set(
  ("bubble-sort selection-sort insertion-sort merge-sort quick-sort linear-search binary-search " +
    "stack queue bst-insert tree-bfs tree-preorder tree-inorder tree-postorder").split(" ")
);

/** Why a block is malformed, or null when it is fine. */
function blockProblem(kind, source) {
  if (kind === "playground") {
    if (!source.trim()) return "is empty";

    try {
      new Function(source);
    } catch (err) {
      return `is not valid JavaScript (${err.message})`;
    }

    return null;
  }

  let b;

  try {
    b = JSON.parse(source);
  } catch (err) {
    return `is not valid JSON (${err.message})`;
  }

  const text = (v) => typeof v === "string" && v.trim() !== "";
  const index = (v, n) => Number.isInteger(v) && v >= 0 && v < n;

  if (kind === "flow") {
    if (!text(b.title)) return "needs a title";

    if (!Array.isArray(b.actors) || b.actors.length < 2 || b.actors.length > 5 || !b.actors.every(text)) return "needs 2–5 actors";

    if (new Set(b.actors).size !== b.actors.length) return "has two actors with the same name";

    if (!Array.isArray(b.steps) || b.steps.length < 3) return "needs at least 3 steps";

    const bad = b.steps.findIndex((s) => !index(s?.from, b.actors.length) || !index(s?.to, b.actors.length) || !text(s?.label));

    return bad === -1 ? null : `step ${bad + 1} needs from/to (actor indices) and a label`;
  }

  if (kind === "viz") {
    if (!VIZ_ALGOS.has(b.algo)) return `unknown algo "${b.algo}"`;

    if (b.algo === "stack" || b.algo === "queue") {
      const ok = Array.isArray(b.ops) && b.ops.length > 0 && b.ops.every((op) => /^(push|enqueue) -?\d+$|^(pop|dequeue)$/.test(op));

      return ok ? null : 'needs ops like "push 4" / "pop"';
    }

    if (!Array.isArray(b.data) || b.data.length < 3 || b.data.length > 12 || !b.data.every(Number.isInteger)) {
      return "needs data: 3–12 integers";
    }

    return b.algo.endsWith("-search") && !Number.isInteger(b.target) ? "needs an integer target" : null;
  }

  if (kind === "predict") {
    if (!text(b.question) || !text(b.explanation)) return "needs a question and an explanation";

    if (!Array.isArray(b.options) || b.options.length < 2 || !b.options.every(text)) return "needs at least 2 options";

    return index(b.answer, b.options.length) ? null : "answer is out of range";
  }

  if (kind === "scenario") {
    if (!text(b.situation)) return "needs a situation";

    if (!Array.isArray(b.choices) || b.choices.length < 2) return "needs at least 2 choices";

    const bad = b.choices.some((c) => !text(c?.label) || !text(c?.outcome) || !text(c?.tradeoff) || !["best", "ok", "bad"].includes(c?.verdict));

    if (bad) return "every choice needs label, outcome, tradeoff and verdict (best/ok/bad)";

    return b.choices.some((c) => c.verdict === "best") ? null : 'needs one "best" choice';
  }

  if (!text(b.question) || !text(b.code) || !text(b.explanation)) return "needs question, code and explanation";

  const lines = b.code.split("\n").length;
  const ok = Array.isArray(b.bugs) && b.bugs.length > 0 && b.bugs.every((n) => index(n - 1, lines));

  return ok ? null : "bugs must be 1-based line numbers inside the code";
}

/** Checks every block and returns "section:kind" for each, to compare the two languages. */
function checkBlocks(slug, file, markdown) {
  const found = [];

  for (const match of markdown.matchAll(BLOCK_RE)) {
    const [, kind, source] = match;
    const section = countSections(markdown.slice(0, match.index));
    const problem = blockProblem(kind, source);

    if (problem) fail(slug, `${file} section ${section}: \`${kind}\` block ${problem}`);

    found.push(`${section}:${kind}`);
  }

  return found.join(" ");
}

/** Mirrors `normalizeAnswer` in lib/drills.ts — keep the two in step. */
const SUPERSCRIPTS = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "ⁿ": "n" };

const normalizeAnswer = (raw) =>
  String(raw)
    .toLowerCase()
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]/g, (ch) => ` ${SUPERSCRIPTS[ch]}`)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const problems = [];
const fail = (slug, msg) => problems.push(`${slug}: ${msg}`);

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf-8"));
}

function countSections(markdown) {
  return markdown.split("\n").filter((line) => line.startsWith("## ")).length;
}

const slugs = readdirSync(CONTENT_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith(prefix))
  .map((d) => d.name)
  .sort();

let topicsWithLessons = 0;
let totalQuestions = 0;
let totalLessons = 0;
let topicsWithDrills = 0;
let totalDrills = 0;
let topicsWithVocab = 0;
let totalVocab = 0;
let topicsWithBlocks = 0;
let totalBlocks = 0;

for (const slug of slugs) {
  const dir = path.join(CONTENT_DIR, slug);
  const at = (name) => path.join(dir, name);

  // ---------------------------------------------------------------- meta.json
  let meta;
  try {
    meta = readJson(at("meta.json"));
  } catch (err) {
    fail(slug, `meta.json unreadable (${err.message})`);
    continue;
  }

  for (const field of ["group", "title", "titleEn", "description", "descriptionEn"]) {
    if (!meta[field]) fail(slug, `meta.json is missing "${field}"`);
  }
  if (meta.group && !KNOWN_GROUPS.has(meta.group)) fail(slug, `unknown group "${meta.group}"`);

  // ---------------------------------------------------------------- articles
  let viSections = 0;
  let enSections = 0;
  let viBlocks = "";
  let topicBlocks = 0;

  if (!existsSync(at("article.md"))) {
    fail(slug, "article.md is missing");
  } else {
    const markdown = readFileSync(at("article.md"), "utf-8");

    viSections = countSections(markdown);
    viBlocks = checkBlocks(slug, "article.md", markdown);
    topicBlocks = viBlocks ? viBlocks.split(" ").length : 0;
    totalBlocks += topicBlocks;

    if (topicBlocks) topicsWithBlocks += 1;
    if (viSections === 0) fail(slug, "article.md has no `## ` sections");
  }

  if (!existsSync(at("article.en.md"))) {
    fail(slug, "article.en.md is missing");
  } else {
    const markdown = readFileSync(at("article.en.md"), "utf-8");

    enSections = countSections(markdown);

    const enBlocks = checkBlocks(slug, "article.en.md", markdown);

    if (enBlocks !== viBlocks) {
      fail(slug, `interactive blocks differ (section:kind) — article.md [${viBlocks}], article.en.md [${enBlocks}]`);
    }
  }

  if (viSections && enSections && viSections !== enSections) {
    fail(slug, `section count mismatch: article.md has ${viSections}, article.en.md has ${enSections}`);
  }

  // ------------------------------------------------------------ questions.json
  let questions = [];
  try {
    questions = readJson(at("questions.json"));
  } catch (err) {
    fail(slug, `questions.json unreadable (${err.message})`);
  }

  if (!Array.isArray(questions)) {
    fail(slug, "questions.json is not an array");
    questions = [];
  }

  const questionIds = new Set();
  const drillIds = new Set();

  questions.forEach((q, i) => {
    const where = `questions[${i}]${q?.id ? ` (${q.id})` : ""}`;

    if (!q?.id) fail(slug, `${where} has no id`);
    else if (questionIds.has(q.id)) fail(slug, `${where} duplicate id`);
    else questionIds.add(q.id);

    for (const field of ["question", "questionEn", "explanation", "explanationEn"]) {
      if (typeof q?.[field] !== "string" || q[field].trim() === "") fail(slug, `${where} missing "${field}"`);
    }

    if (!Array.isArray(q?.options) || !Array.isArray(q?.optionsEn)) {
      fail(slug, `${where} options/optionsEn must both be arrays`);
      return;
    }

    if (q.options.length !== q.optionsEn.length) {
      fail(slug, `${where} options (${q.options.length}) and optionsEn (${q.optionsEn.length}) differ in length`);
    }

    if (q.options.length < 2) fail(slug, `${where} needs at least 2 options`);

    if (!Number.isInteger(q?.answer) || q.answer < 0 || q.answer >= q.options.length) {
      fail(slug, `${where} answer ${q?.answer} is out of range 0..${q.options.length - 1}`);
    }

    // Per-option rationale is optional, but a partial one is worse than none:
    // the UI indexes it against `options`, so a short array silently drops the
    // "why" from the last options rather than failing loudly.
    const rationaleFields = ["optionExplanations", "optionExplanationsEn"];
    const present = rationaleFields.filter((f) => q?.[f] !== undefined);

    if (present.length === 1) {
      fail(slug, `${where} has "${present[0]}" but not "${rationaleFields.find((f) => f !== present[0])}"`);
    }

    present.forEach((field) => {
      const arr = q[field];

      if (!Array.isArray(arr)) {
        fail(slug, `${where} "${field}" must be an array`);
      } else if (arr.length !== q.options.length) {
        fail(slug, `${where} "${field}" has ${arr.length} entries but there are ${q.options.length} options`);
      } else if (arr.some((s) => typeof s !== "string" || s.trim() === "")) {
        fail(slug, `${where} "${field}" has an empty entry — every option needs a reason`);
      }
    });
  });

  totalQuestions += questions.length;

  // ---------------------------------------------------------------- drills.json
  //
  // Optional, and deliberately separate from questions.json: the exam, the
  // mini-lesson player and the Daily Quick Test all assume one stem / one key /
  // one index, and lessons.json must account for every question in the bank.
  // Drills are neither, so they live alongside rather than inside.
  if (existsSync(at("drills.json"))) {
    let drills = [];

    try {
      ({ drills } = readJson(at("drills.json")));
    } catch (err) {
      fail(slug, `drills.json unreadable (${err.message})`);
      drills = [];
    }

    if (!Array.isArray(drills)) {
      fail(slug, "drills.json has no drills array");
      drills = [];
    }

    drills.forEach((d, i) => {
      const where = `drills[${i}]${d?.id ? ` (${d.id})` : ""}`;
      const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

      if (!d?.id) {
        fail(slug, `${where} has no id`);
      } else if (drillIds.has(d.id)) {
        fail(slug, `${where} duplicate id`);
      } else if (questionIds.has(d.id)) {
        // Recall stats are keyed `${slug}#${id}` across both banks, so a drill
        // that reuses a question's id would silently share its history.
        fail(slug, `${where} id collides with a question id in questions.json`);
      } else {
        drillIds.add(d.id);
      }

      for (const field of ["prompt", "promptEn", "explanation", "explanationEn"]) {
        if (!nonEmpty(d?.[field])) fail(slug, `${where} missing "${field}"`);
      }

      if (!DRILL_TYPES.has(d?.type)) {
        fail(slug, `${where} unknown type "${d?.type}" (expected ${[...DRILL_TYPES].join(", ")})`);

        return;
      }

      if (d.type === "multi") {
        if (!Array.isArray(d.options) || !Array.isArray(d.optionsEn)) {
          fail(slug, `${where} options/optionsEn must both be arrays`);

          return;
        }

        if (d.options.length !== d.optionsEn.length) {
          fail(slug, `${where} options (${d.options.length}) and optionsEn (${d.optionsEn.length}) differ in length`);
        }

        if (d.options.length < 4) fail(slug, `${where} needs at least 4 options`);

        if (d.options.some((o) => !nonEmpty(o)) || d.optionsEn.some((o) => !nonEmpty(o))) {
          fail(slug, `${where} has an empty option`);
        }

        if (!Array.isArray(d.answers) || d.answers.length < 2) {
          fail(slug, `${where} needs at least 2 answers — otherwise it is a plain question`);

          return;
        }

        if (new Set(d.answers).size !== d.answers.length) fail(slug, `${where} answers contains a duplicate index`);

        d.answers.forEach((n) => {
          if (!Number.isInteger(n) || n < 0 || n >= d.options.length) {
            fail(slug, `${where} answer ${n} is out of range 0..${d.options.length - 1}`);
          }
        });

        // "Pick 4 of 4" is not a question. There must be a wrong answer to avoid.
        if (d.answers.length >= d.options.length) {
          fail(slug, `${where} marks every option correct — there is nothing to get wrong`);
        }
      }

      if (d.type === "recall") {
        for (const field of ["answer", "answerEn"]) {
          if (!nonEmpty(d?.[field])) fail(slug, `${where} missing "${field}"`);
        }

        if (!Array.isArray(d.accept) || d.accept.length === 0 || d.accept.some((a) => !nonEmpty(a))) {
          fail(slug, `${where} needs a non-empty "accept" array`);

          return;
        }

        // The answer shown after grading must itself be accepted, or the drill
        // marks the learner wrong for typing exactly what it then shows them.
        const accepted = new Set(d.accept.map(normalizeAnswer));

        for (const field of ["answer", "answerEn"]) {
          if (nonEmpty(d[field]) && !accepted.has(normalizeAnswer(d[field]))) {
            fail(slug, `${where} "${field}" (${d[field]}) is not in "accept"`);
          }
        }
      }

      if (d.type === "match") {
        if (!Array.isArray(d.pairs) || d.pairs.length < 3) {
          fail(slug, `${where} needs at least 3 pairs`);

          return;
        }

        if (d.pairs.length > 5) fail(slug, `${where} has ${d.pairs.length} pairs — more than 5 is unplayable on a phone`);

        d.pairs.forEach((pair, pi) => {
          for (const field of ["left", "leftEn", "right", "rightEn"]) {
            if (!nonEmpty(pair?.[field])) fail(slug, `${where} pairs[${pi}] missing "${field}"`);
          }
        });

        for (const side of ["left", "right"]) {
          const values = d.pairs.map((pair) => pair?.[side]);

          if (new Set(values).size !== values.length) {
            fail(slug, `${where} has two identical "${side}" values — the pairing would be ambiguous`);
          }
        }
      }

      if (d.type === "order") {
        if (!Array.isArray(d.items) || d.items.length < 3) {
          fail(slug, `${where} needs at least 3 items`);

          return;
        }

        if (d.items.length > 6) fail(slug, `${where} has ${d.items.length} items — more than 6 is unplayable on a clock`);

        d.items.forEach((item, ii) => {
          for (const field of ["text", "textEn"]) {
            if (!nonEmpty(item?.[field])) fail(slug, `${where} items[${ii}] missing "${field}"`);
          }
        });
      }

      if (d.type === "truefalse") {
        if (typeof d.answer !== "boolean") fail(slug, `${where} "answer" must be true or false`);
      }

      if (d.type === "fill") {
        for (const field of ["text", "textEn"]) {
          if (!nonEmpty(d?.[field])) fail(slug, `${where} missing "${field}"`);
        }

        if (!Array.isArray(d.options) || !Array.isArray(d.optionsEn) || !Array.isArray(d.answers)) {
          fail(slug, `${where} options/optionsEn/answers must all be arrays`);

          return;
        }

        const blanks = d.answers.length;

        if (blanks < 1 || blanks > 3) fail(slug, `${where} needs 1–3 blanks, has ${blanks}`);

        // Every blank must appear exactly once in BOTH sentences. The marker
        // number, not its position, says which answer it takes — Vietnamese and
        // English word order differ, so the blanks may come in a different order.
        for (const field of ["text", "textEn"]) {
          const found = [...String(d[field] ?? "").matchAll(BLANK_RE)].map((m) => Number(m[1])).sort();
          const expected = Array.from({ length: blanks }, (_, k) => k + 1);

          if (found.join(",") !== expected.join(",")) {
            fail(slug, `${where} "${field}" must contain ${expected.map((k) => `[[${k}]]`).join(" ")} exactly once each (found ${found.join(",") || "none"})`);
          }
        }

        if (d.options.length !== d.optionsEn.length) {
          fail(slug, `${where} options (${d.options.length}) and optionsEn (${d.optionsEn.length}) differ in length`);
        }

        if (d.options.length < blanks + 2) fail(slug, `${where} word bank needs at least 2 distractors`);

        if (d.options.length > 6) fail(slug, `${where} word bank has ${d.options.length} words — 6 at most`);

        if (d.options.some((o) => !nonEmpty(o)) || d.optionsEn.some((o) => !nonEmpty(o))) {
          fail(slug, `${where} has an empty option`);
        }

        for (const field of ["options", "optionsEn"]) {
          if (new Set(d[field]).size !== d[field].length) fail(slug, `${where} "${field}" has duplicate words`);
        }

        if (new Set(d.answers).size !== d.answers.length) fail(slug, `${where} answers contains a duplicate index`);

        d.answers.forEach((n) => {
          if (!Number.isInteger(n) || n < 0 || n >= d.options.length) {
            fail(slug, `${where} answer ${n} is out of range 0..${d.options.length - 1}`);
          }
        });
      }

      if (d.type === "spot") {
        if (d.context !== undefined || d.contextEn !== undefined) {
          if (!nonEmpty(d.context) || !nonEmpty(d.contextEn)) fail(slug, `${where} context/contextEn must both be set or both absent`);
        }

        if (!Array.isArray(d.statements) || !Array.isArray(d.statementsEn) || !Array.isArray(d.answers)) {
          fail(slug, `${where} statements/statementsEn/answers must all be arrays`);

          return;
        }

        if (d.statements.length !== d.statementsEn.length) {
          fail(slug, `${where} statements (${d.statements.length}) and statementsEn (${d.statementsEn.length}) differ in length`);
        }

        if (d.statements.length < 4 || d.statements.length > 6) fail(slug, `${where} needs 4–6 statements`);

        if (d.statements.some((o) => !nonEmpty(o)) || d.statementsEn.some((o) => !nonEmpty(o))) {
          fail(slug, `${where} has an empty statement`);
        }

        if (d.answers.length < 1 || d.answers.length > 2) fail(slug, `${where} needs 1–2 inconsistent statements`);

        if (new Set(d.answers).size !== d.answers.length) fail(slug, `${where} answers contains a duplicate index`);

        d.answers.forEach((n) => {
          if (!Number.isInteger(n) || n < 0 || n >= d.statements.length) {
            fail(slug, `${where} answer ${n} is out of range 0..${d.statements.length - 1}`);
          }
        });
      }
    });

    totalDrills += drills.length;

    if (drills.length > 0) topicsWithDrills += 1;
  }

  // -------------------------------------------------------------- lessons.json
  if (!existsSync(at("lessons.json"))) {
    if (existsSync(at("vocab.json"))) fail(slug, "vocab.json needs a lessons.json to attach its words to");

    continue;
  }

  let lessons = [];
  try {
    ({ lessons } = readJson(at("lessons.json")));
  } catch (err) {
    fail(slug, `lessons.json unreadable (${err.message})`);
    continue;
  }

  if (!Array.isArray(lessons) || lessons.length === 0) {
    fail(slug, "lessons.json has no lessons");
    continue;
  }

  topicsWithLessons += 1;
  totalLessons += lessons.length;

  const lessonIds = new Set();
  const covered = [];
  const usedQuestions = new Set();

  lessons.forEach((lesson, i) => {
    const where = `lessons[${i}]${lesson?.id ? ` (${lesson.id})` : ""}`;

    if (!lesson?.id) fail(slug, `${where} has no id`);
    else if (lessonIds.has(lesson.id)) fail(slug, `${where} duplicate id`);
    else lessonIds.add(lesson.id);

    for (const field of ["title", "titleEn"]) {
      if (typeof lesson?.[field] !== "string" || lesson[field].trim() === "") {
        fail(slug, `${where} missing "${field}"`);
      }
    }

    if (!Array.isArray(lesson?.sections) || lesson.sections.length === 0) {
      fail(slug, `${where} has no sections`);
    } else {
      lesson.sections.forEach((n) => {
        if (!Number.isInteger(n) || n < 1 || n > viSections) {
          fail(slug, `${where} references section ${n}, outside 1..${viSections}`);
        } else {
          covered.push(n);
        }
      });
    }

    if (!Array.isArray(lesson?.questionIds)) {
      fail(slug, `${where} questionIds must be an array`);
    } else {
      lesson.questionIds.forEach((qid) => {
        if (!questionIds.has(qid)) fail(slug, `${where} references unknown question "${qid}"`);
        else usedQuestions.add(qid);
      });

      if (lesson.questionIds.length === 0 && lesson.recap !== true) {
        fail(slug, `${where} has no questions but is not marked "recap": true`);
      }
    }
  });

  // Every section must appear exactly once, and the run must be in order — the
  // player slices the article by these indices, so a gap silently hides content.
  const expected = Array.from({ length: viSections }, (_, i) => i + 1);
  const sorted = [...covered].sort((a, b) => a - b);

  if (sorted.join(",") !== expected.join(",")) {
    fail(slug, `lessons cover sections [${sorted.join(",")}] but the article has 1..${viSections}`);
  }

  if (covered.join(",") !== sorted.join(",")) {
    fail(slug, "lesson sections are not in ascending order across lessons");
  }

  const unused = [...questionIds].filter((qid) => !usedQuestions.has(qid));
  if (unused.length > 0) {
    fail(slug, `questions never used by any lesson: ${unused.join(", ")}`);
  }

  // ---------------------------------------------------------------- vocab.json
  //
  // Optional English-vocabulary questions, asked after a lesson's check. Same
  // one-stem/one-key shape as questions.json, plus the lesson they belong to.
  if (!existsSync(at("vocab.json"))) continue;

  let items = [];

  try {
    ({ items } = readJson(at("vocab.json")));
  } catch (err) {
    fail(slug, `vocab.json unreadable (${err.message})`);
    continue;
  }

  if (!Array.isArray(items)) {
    fail(slug, "vocab.json has no items array");
    continue;
  }

  const vocabIds = new Set();
  const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

  items.forEach((v, i) => {
    const where = `vocab[${i}]${v?.id ? ` (${v.id})` : ""}`;

    if (!v?.id) {
      fail(slug, `${where} has no id`);
    } else if (vocabIds.has(v.id)) {
      fail(slug, `${where} duplicate id`);
    } else if (questionIds.has(v.id) || drillIds.has(v.id)) {
      // Recall is keyed `${slug}#${id}` across every bank in the topic.
      fail(slug, `${where} id collides with a question or drill id`);
    } else {
      vocabIds.add(v.id);
    }

    if (!lessonIds.has(v?.lessonId)) fail(slug, `${where} references unknown lesson "${v?.lessonId}"`);

    for (const field of ["word", "question", "questionEn", "explanation", "explanationEn"]) {
      if (!nonEmpty(v?.[field])) fail(slug, `${where} missing "${field}"`);
    }

    if (v?.pos !== undefined && !VOCAB_POS.has(v.pos)) fail(slug, `${where} unknown pos "${v.pos}"`);

    if (!Array.isArray(v?.options) || !Array.isArray(v?.optionsEn)) {
      fail(slug, `${where} options/optionsEn must both be arrays`);

      return;
    }

    if (v.options.length !== v.optionsEn.length) {
      fail(slug, `${where} options (${v.options.length}) and optionsEn (${v.optionsEn.length}) differ in length`);
    }

    if (v.options.length < 2) fail(slug, `${where} needs at least 2 options`);

    if (v.options.some((o) => !nonEmpty(o)) || v.optionsEn.some((o) => !nonEmpty(o))) {
      fail(slug, `${where} has an empty option`);
    }

    if (!Number.isInteger(v.answer) || v.answer < 0 || v.answer >= v.options.length) {
      fail(slug, `${where} answer ${v.answer} is out of range 0..${v.options.length - 1}`);
    }
  });

  totalVocab += items.length;

  if (items.length > 0) topicsWithVocab += 1;
}

console.log(
  `Checked ${slugs.length} topic(s): ${totalQuestions} questions, ` +
    `${topicsWithLessons} with lessons (${totalLessons} mini-lessons), ` +
    `${topicsWithDrills} with drills (${totalDrills} drills), ` +
    `${topicsWithVocab} with vocabulary (${totalVocab} words), ` +
    `${topicsWithBlocks} with interactive blocks (${totalBlocks}).`
);

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):`);
  problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}

console.log("All content valid.");
