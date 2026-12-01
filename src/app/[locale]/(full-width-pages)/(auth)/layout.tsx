import ThemeTogglerTwo from "@/components/common/ThemeTogglerTwo";
import { getTranslations } from "next-intl/server";
import Image from "next/image";
import Link from "next/link";
import React from "react";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = await getTranslations("auth");

  return (
    <div className="relative p-6 bg-white z-1 dark:bg-gray-900 sm:p-0">
      <div className="relative flex lg:flex-row w-full min-h-screen justify-center flex-col dark:bg-gray-900 sm:p-0">
        {children}
        <div className="lg:w-1/2 w-full min-h-screen relative overflow-hidden bg-slate-50 lg:flex flex-col items-center justify-start hidden border-l border-gray-200 dark:border-gray-800">
          {/* Hero background image (bot at PC) */}
          <img
            src="/images/inhub-auth-hero.svg"
            alt="InhubFlow - AI-Powered Social Selling Assistant"
            className="absolute inset-0 h-full w-full object-cover object-bottom pointer-events-none select-none"
          />
          {/* Subtle top wash so logo & tagline stay crisp over the light sky */}
          <div className="absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-white/90 via-white/55 to-transparent pointer-events-none" />

          {/* Light-background Logo + Tagline */}
          <div className="relative z-10 flex flex-col items-center max-w-md px-8 pt-14 text-center">
            <Link href="/signin" className="block mb-4">
              <Image
                width={220}
                height={50}
                src="/images/logo/inhubflow-logo-dark.png"
                alt="InhubFlow"
                className="h-11 w-auto object-contain"
                priority
              />
            </Link>
            <p className="text-sm font-medium leading-relaxed text-slate-700">
              {t("brandTagline")}
            </p>
          </div>
        </div>
        <div className="fixed bottom-6 right-6 z-50 hidden sm:block">
          <ThemeTogglerTwo />
        </div>
      </div>
    </div>
  );
}
