import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { parseDrill, type Drill } from "@/lib/drills";

const CONTENT_DIR = path.join(process.cwd(), "knowledge-content");

/**
 * One topic's practice drills (true/false, fill-in, match, order, spot the
 * inconsistency, choose several, recall). Separate from `/api/knowledge/[slug]`
 * so the exam and the Daily Quick Test, which fetch every topic of a track,
 * never pay for them. A topic without `drills.json` returns an empty list.
 */
export async function GET(_req: Request, { params }: { params: { slug: string } }) {
  // The slug becomes a path segment; refuse anything that could leave the folder.
  if (!/^[a-z0-9-]+$/i.test(params.slug)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const file = path.join(CONTENT_DIR, params.slug, "drills.json");

  if (!fs.existsSync(file)) return NextResponse.json({ slug: params.slug, drills: [] });

  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
    const drills = (Array.isArray(raw?.drills) ? raw.drills : [])
      .map(parseDrill)
      .filter((d: Drill | null): d is Drill => d !== null);

    return NextResponse.json({ slug: params.slug, drills });
  } catch {
    return NextResponse.json({ error: "Unreadable drills" }, { status: 500 });
  }
}
