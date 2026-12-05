// Item model shared by the drill cards (`components/blitz/BlitzItemCard.tsx`)
// and the topic practice block. The timed Blitz run itself was removed on
// 2026-12-05; the name stays because the cards were built for it.

import { type Question } from "@/components/knowledge/QuizBlock";
import { type Drill, type DrillType } from "@/lib/drills";

export type BlitzItemFormat = "mcq" | DrillType;

/** One thing a card can put on screen. */
export type BlitzItem =
  | { key: string; slug: string; format: "mcq"; question: Question }
  | { key: string; slug: string; format: DrillType; drill: Drill };

/** `${slug}#${questionId}` — the key the recall store is indexed by. */
export function itemKey(slug: string, id: string): string {
  return `${slug}#${id}`;
}
