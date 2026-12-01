"use client";

import BetaBadge from "@/components/common/BetaBadge";
import { useTranslations } from "next-intl";
import Image from "next/image";

export default function AuthBrandHeader() {
  const t = useTranslations("auth");

  return (
    <div className="mb-8 flex flex-col items-start gap-2.5">
      <div className="flex items-center gap-2.5">
        <Image
          width={250}
          height={56}
          src="/images/logo/inhubflow-logo-dark.png"
          alt="InhubFlow"
          className="h-12 sm:h-14 w-auto object-contain dark:hidden"
          priority
        />
        <Image
          width={250}
          height={56}
          src="/images/logo/inhubflow-logo-light.png"
          alt="InhubFlow"
          className="hidden h-12 sm:h-14 w-auto object-contain dark:block"
          priority
        />
        <BetaBadge />
      </div>
      <p className="text-sm font-medium tracking-tight text-gray-600 dark:text-gray-300">
        {t("brandTagline")}
      </p>
    </div>
  );
}
