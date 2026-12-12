import { readFileSync } from "node:fs";
import { join } from "node:path";

export const dynamic = "force-dynamic";

let cached: string | null = null;

/** The build id of the deployed frontend. Open tabs compare it to detect a new deployment. */
function buildId() {
  if (cached) return cached;
  try {
    cached = readFileSync(join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    cached = process.env.NEXT_PUBLIC_BUILD_ID || "dev";
  }
  return cached;
}

export async function GET() {
  return Response.json({ buildId: buildId() }, { headers: { "Cache-Control": "no-store" } });
}
