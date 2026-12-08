import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth/password";
import { attachSessionCookie } from "@/lib/auth/session";
import {
  ensureInvitedMemberSubscriberByEmail,
  promotePendingInvitationToMember,
  setSubscriberPasswordHash,
} from "@/lib/saas/subscribers-db";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const keepLoggedIn = Boolean(body?.keepLoggedIn ?? true);

    if (!email || !password) {
      return NextResponse.json(
        { errorCode: "MISSING_FIELDS", error: "Email and password are required." },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { errorCode: "PASSWORD_TOO_SHORT", error: "Password must be at least 8 characters." },
        { status: 400 }
      );
    }

    const record = ensureInvitedMemberSubscriberByEmail(email);
    if (!record) {
      return NextResponse.json(
        { errorCode: "ACCOUNT_NOT_FOUND", error: "Account not found." },
        { status: 404 }
      );
    }

    if (record.passwordHash) {
      return NextResponse.json(
        {
          errorCode: "ALREADY_ACTIVATED",
          error: "This account already has a password configured.",
        },
        { status: 409 }
      );
    }

    const updated = setSubscriberPasswordHash(record.user.id, hashPassword(password));
    if (!updated) {
      return NextResponse.json(
        { errorCode: "SERVER_ERROR", error: "Could not activate account." },
        { status: 500 }
      );
    }

    try {
      promotePendingInvitationToMember(email);
    } catch (promoteErr) {
      console.warn("[auth/activate] Error promoviendo invitación pendiente:", promoteErr);
    }

    const res = NextResponse.json({
      success: true,
      user: updated,
    });
    await attachSessionCookie(res, updated, keepLoggedIn, req);
    return res;
  } catch (error: unknown) {
    console.error("[auth/activate] Error:", error);
    return NextResponse.json(
      {
        errorCode: "SERVER_ERROR",
        error: error instanceof Error ? error.message : "Activation failed.",
      },
      { status: 500 }
    );
  }
}
