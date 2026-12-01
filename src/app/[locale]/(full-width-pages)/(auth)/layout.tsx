import ThemeTogglerTwo from "@/components/common/ThemeTogglerTwo";
import React from "react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative p-6 bg-white z-1 dark:bg-gray-900 sm:p-0">
      <div className="relative flex lg:flex-row w-full min-h-screen justify-center flex-col dark:bg-gray-900 sm:p-0">
        {children}
        <div className="lg:w-1/2 w-full min-h-screen relative overflow-hidden bg-slate-50 lg:block hidden border-l border-gray-200 dark:border-gray-800">
          <img
            src="/images/inhub-auth-hero.svg"
            alt="InhubFlow - AI-Powered Social Selling Assistant"
            className="absolute inset-0 h-full w-full object-cover object-bottom pointer-events-none select-none"
          />
        </div>
        <div className="fixed bottom-6 right-6 z-50 hidden sm:block">
          <ThemeTogglerTwo />
        </div>
      </div>
    </div>
  );
}
