import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  getAuthenticatedUserFromRequest,
} from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  const user = await getAuthenticatedUserFromRequest(req);
  if (!user) {
    const res = NextResponse.json(
      { authenticated: false, user: null },
      { status: 401 }
    );
    clearSessionCookie(res);
    return res;
  }

  return NextResponse.json({
    authenticated: true,
    user,
  });
}
