"use client";

import { useLang } from "@/context/lang";
import { type Category } from "@/lib/groups";
import { cn } from "@/lib/utils";

/** The heading above one course category (Technical / Management…) in a list. */
export default function CategoryHeading({
  category,
  count,
  className,
}: {
  category: Category;
  /** Courses in this category, shown after the name. */
  count?: number;
  className?: string;
}) {
  const { pick } = useLang();

  return (
    <div className={className}>
      <h3 className={cn("text-sm font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-300")}>
        {pick(category.label, category.labelEn)}
        {count !== undefined && (
          <span className="ml-2 font-normal normal-case tracking-normal text-zinc-500">{count}</span>
        )}
      </h3>
      <p className="text-xs text-zinc-500 mt-0.5">{pick(category.description, category.descriptionEn)}</p>
    </div>
  );
}
