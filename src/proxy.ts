import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./lib/auth/token";

const handleI18nRouting = createMiddleware(routing);

const PUBLIC_PATHS = new Set([
  "/signin",
  "/signup",
  "/reset-password",
  "/auth/linkedin-callback",
  "/error-404",
]);

function stripLocalePrefix(pathname: string): string {
  for (const locale of routing.locales) {
    if (pathname === `/${locale}`) return "/";
    if (pathname.startsWith(`/${locale}/`)) {
      return pathname.slice(locale.length + 1);
    }
  }
  return pathname;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const cleanPath = stripLocalePrefix(pathname);
  const isPublicPath = PUBLIC_PATHS.has(cleanPath);

  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(rawToken);

  if (!session && !isPublicPath) {
    const signInUrl = request.nextUrl.clone();
    signInUrl.pathname = "/signin";
    signInUrl.search = "";
    if (cleanPath !== "/") {
      signInUrl.searchParams.set("next", `${cleanPath}${search}`);
    }
    const res = NextResponse.redirect(signInUrl);
    if (rawToken) {
      res.cookies.set(SESSION_COOKIE_NAME, "", { path: "/", maxAge: 0 });
    }
    return res;
  }

  if (session && (cleanPath === "/signin" || cleanPath === "/signup")) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  if (session && cleanPath.startsWith("/admin") && session.role !== "super_admin") {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  if (session && cleanPath.startsWith("/lead-finder") && session.role !== "super_admin") {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  return handleI18nRouting(request);
}

export default proxy;

export const config = {
  // Coincidir con todas las rutas excepto archivos estáticos y API routes
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
