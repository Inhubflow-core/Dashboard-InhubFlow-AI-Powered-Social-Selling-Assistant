import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getAvatarsDir } from "@/lib/leads/avatar-cache";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ hash: string }> }
) {
  try {
    const { hash } = await context.params;
    if (!hash || !/^[a-f0-9]{16,64}$/.test(hash)) {
      return new NextResponse("Invalid avatar hash", { status: 400 });
    }

    const db = getSocialSellingDb();
    const row = db
      .prepare(
        "SELECT avatar_hash, file_ext, content_type FROM prospect_avatar_cache_v1 WHERE avatar_hash = ? LIMIT 1"
      )
      .get(hash) as
      | { avatar_hash: string; file_ext: string; content_type: string }
      | undefined;

    if (!row) {
      return new NextResponse("Not found", { status: 404 });
    }

    const safeExt = /^[a-z0-9]{2,5}$/i.test(row.file_ext) ? row.file_ext : "jpg";
    const avatarsDir = getAvatarsDir();
    const filePath = path.join(avatarsDir, `${row.avatar_hash}.${safeExt}`);

    if (!fs.existsSync(filePath)) {
      return new NextResponse("Not found", { status: 404 });
    }

    const buffer = await fs.promises.readFile(filePath);
    const contentType =
      row.content_type && row.content_type.startsWith("image/")
        ? row.content_type
        : "image/jpeg";

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=2592000, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("Internal error", { status: 500 });
  }
}
