import { NextRequest, NextResponse } from "next/server";
import { verifyPassword } from "@/lib/auth/password";
import { attachSessionCookie } from "@/lib/auth/session";
import { getSubscriberAuthRecordByEmail } from "@/lib/saas/subscribers-db";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const keepLoggedIn = Boolean(body?.keepLoggedIn);

    if (!email || !password) {
      return NextResponse.json(
        { errorCode: "MISSING_FIELDS", error: "Email and password are required." },
        { status: 400 }
      );
    }

    const record = getSubscriberAuthRecordByEmail(email);
    if (!record) {
      return NextResponse.json(
        { errorCode: "INVALID_CREDENTIALS", error: "Invalid email or password." },
        { status: 401 }
      );
    }

    if (!record.passwordHash) {
      return NextResponse.json(
        {
          errorCode: "PASSWORD_NOT_SET",
          error: "Account exists without a password configured yet.",
        },
        { status: 403 }
      );
    }

    const valid = verifyPassword(password, record.passwordHash);
    if (!valid) {
      return NextResponse.json(
        { errorCode: "INVALID_CREDENTIALS", error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const res = NextResponse.json({
      success: true,
      user: record.user,
    });
    await attachSessionCookie(res, record.user, keepLoggedIn, req);
    return res;
  } catch (error: unknown) {
    return NextResponse.json(
      {
        errorCode: "SERVER_ERROR",
        error: error instanceof Error ? error.message : "Authentication failed.",
      },
      { status: 500 }
    );
  }
}
