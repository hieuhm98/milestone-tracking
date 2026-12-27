"use client";

import ArticleRenderer from "./ArticleRenderer";
import type { Accent } from "./articleTokens";
import BilingualPair from "@/components/BilingualPair";
import { BlockLang } from "@/components/interactive/shared";
import { splitArticle } from "@/lib/lessons";

interface Props {
  vi: string;
  en: string;
  /** 1-based `## ` section indices to show; omit for the whole article. */
  sections?: number[];
  /** The course accent, passed through to every section. */
  accent?: Accent;
}

/**
 * An article rendered in both languages at once, aligned **per `## ` section**
 * rather than as two long columns — so the English and Vietnamese for the same
 * heading always start on the same line, however differently they wrap.
 *
 * Alignment relies on both articles having the same section count, which holds
 * for every topic; if a translation ever falls out of step we fall back to
 * whichever side has content for that row.
 */
export default function BilingualArticle({ vi, en, sections, accent }: Props) {
  const viDoc = splitArticle(vi);
  const enDoc = splitArticle(en);

  const indices =
    sections ?? Array.from({ length: Math.max(viDoc.sections.length, enDoc.sections.length) }, (_, i) => i + 1);

  const showPreamble = sections === undefined && (viDoc.preamble || enDoc.preamble);

  // Each column tells its interactive blocks which language they are written in.
  const column = (lang: "vi" | "en", content: string) => (
    <BlockLang.Provider value={lang}>
      <ArticleRenderer content={content} accent={accent} />
    </BlockLang.Provider>
  );

  return (
    <div className="space-y-6">
      {showPreamble && (
        <BilingualPair
          labels
          en={column("en", enDoc.preamble || viDoc.preamble)}
          vi={column("vi", viDoc.preamble || enDoc.preamble)}
        />
      )}

      {indices.map((n, row) => {
        const enSection = enDoc.sections[n - 1] ?? viDoc.sections[n - 1] ?? "";
        const viSection = viDoc.sections[n - 1] ?? enDoc.sections[n - 1] ?? "";

        if (!enSection && !viSection) return null;

        return (
          <div
            key={n}
            className="pt-6 first:pt-0 border-t first:border-t-0 border-zinc-200 dark:border-zinc-800"
          >
            <BilingualPair
              labels={row === 0 && !showPreamble}
              en={column("en", enSection)}
              vi={column("vi", viSection)}
            />
          </div>
        );
      })}
    </div>
  );
}
