import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth/password";
import { attachSessionCookie } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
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
    const inviteCode = String(body?.inviteCode || body?.token || "").trim();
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

    if (record.user.role === "member") {
      const db = getSocialSellingDb();
      const inv = db
        .prepare(
          `SELECT id, status, payload_json FROM team_invitations_v2
           WHERE lower(email) = ?
           ORDER BY updated_at DESC LIMIT 1`
        )
        .get(email) as { id: string; status: string; payload_json?: string } | undefined;

      if (!inv || (inv.status !== "pending" && inv.status !== "accepted")) {
        return NextResponse.json(
          { errorCode: "INVITATION_REQUIRED", error: "A valid team invitation is required to activate this account." },
          { status: 403 }
        );
      }

      if (inviteCode) {
        let meta: Record<string, unknown> = {};
        try {
          meta = inv.payload_json ? JSON.parse(inv.payload_json) : {};
        } catch {}
        const storedCode = String(meta.inviteCode || meta.token || inv.id || "");
        if (storedCode && storedCode !== inviteCode) {
          return NextResponse.json(
            { errorCode: "INVALID_INVITE_CODE", error: "Invalid invitation code." },
            { status: 403 }
          );
        }
      }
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
