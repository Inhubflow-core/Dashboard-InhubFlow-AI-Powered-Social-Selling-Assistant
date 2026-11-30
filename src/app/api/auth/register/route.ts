import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth/password";
import { attachSessionCookie } from "@/lib/auth/session";
import { registerOrActivateSubscriber } from "@/lib/saas/subscribers-db";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const firstName = String(body?.firstName || "").trim();
    const lastName = String(body?.lastName || "").trim();
    const companyName = String(body?.companyName || "").trim();
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const acceptedTerms = Boolean(body?.acceptedTerms);

    if (!firstName || !lastName || !email || !password) {
      return NextResponse.json(
        { errorCode: "MISSING_FIELDS", error: "All required fields must be filled." },
        { status: 400 }
      );
    }

    if (!EMAIL_RE.test(email)) {
      return NextResponse.json(
        { errorCode: "INVALID_EMAIL", error: "Invalid email address." },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { errorCode: "PASSWORD_TOO_SHORT", error: "Password must be at least 8 characters." },
        { status: 400 }
      );
    }

    if (!acceptedTerms) {
      return NextResponse.json(
        { errorCode: "TERMS_REQUIRED", error: "You must accept the Terms and Privacy Policy." },
        { status: 400 }
      );
    }

    const passwordHash = hashPassword(password);
    const user = registerOrActivateSubscriber({
      email,
      firstName,
      lastName,
      companyName,
      passwordHash,
    });

    const res = NextResponse.json(
      {
        success: true,
        user,
      },
      { status: 201 }
    );
    await attachSessionCookie(res, user, true, req);
    return res;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg === "EMAIL_ALREADY_REGISTERED") {
      return NextResponse.json(
        {
          errorCode: "EMAIL_ALREADY_REGISTERED",
          error: "An account with this email already exists.",
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      {
        errorCode: "SERVER_ERROR",
        error: msg || "Registration failed.",
      },
      { status: 500 }
    );
  }
}
