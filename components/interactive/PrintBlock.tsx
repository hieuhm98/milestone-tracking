// The paper form of an interactive block, for the lesson PDF: nothing to click,
// so everything is laid out, answers included.

import { parseBlock, type BlockKind } from "@/lib/interactive";

const CODE = "whitespace-pre-wrap rounded border border-zinc-300 bg-zinc-100 p-2 font-mono text-xs";

export default function PrintBlock({ kind, source, lang }: { kind: BlockKind; source: string; lang: "vi" | "en" }) {
  const block = parseBlock(kind, source);
  const say = (vi: string, en: string) => (lang === "en" ? en : vi);

  // A visualizer is only motion; the article text around it carries the content.
  if (!block || block.kind === "viz") return null;

  if (block.kind === "playground") return <pre className={CODE}>{block.code}</pre>;

  return (
    <div className="not-prose my-4 space-y-2 rounded border border-zinc-300 p-3 text-sm">
      {block.kind === "flow" && (
        <>
          <p className="font-semibold">{block.title}</p>
          <ol className="list-decimal pl-5">
            {block.steps.map((s, i) => (
              <li key={i}>
                <strong>
                  {block.actors[s.from]} → {block.actors[s.to]}:
                </strong>{" "}
                {s.label}
                {s.note ? ` — ${s.note}` : ""}
              </li>
            ))}
          </ol>
        </>
      )}

      {block.kind === "predict" && (
        <>
          <p className="font-semibold">{block.question}</p>
          {block.code && <pre className={CODE}>{block.code}</pre>}
          <p>
            <strong>{say("Đáp án: ", "Answer: ")}</strong>
            {block.options[block.answer]} — {block.explanation}
          </p>
        </>
      )}

      {block.kind === "scenario" && (
        <>
          <p className="font-semibold">{block.situation}</p>
          <ul className="list-disc pl-5">
            {block.choices.map((c, i) => (
              <li key={i}>
                <strong>{c.label}</strong>
                {c.verdict === "best" ? say(" (hợp lý nhất)", " (strongest)") : ""}: {c.outcome} {c.tradeoff}
              </li>
            ))}
          </ul>
        </>
      )}

      {block.kind === "bughunt" && (
        <>
          <p className="font-semibold">{block.question}</p>
          <pre className={CODE}>{block.code.split("\n").map((line, i) => `${i + 1}  ${line}`).join("\n")}</pre>
          <p>
            <strong>{say("Dòng lỗi: ", "Faulty line(s): ")}</strong>
            {block.bugs.join(", ")} — {block.explanation}
          </p>
          {block.fix && <pre className={CODE}>{block.fix}</pre>}
        </>
      )}
    </div>
  );
}
