"use client";

import Checkbox from "@/components/form/input/Checkbox";
import Input from "@/components/form/input/InputField";
import Label from "@/components/form/Label";
import Button from "@/components/ui/button/Button";
import { useAuth } from "@/context/AuthContext";
import { Link, useRouter } from "@/i18n/navigation";
import { EyeCloseIcon, EyeIcon } from "@/icons";
import type { SaaSUser } from "@/lib/saas/types";
import { useTranslations } from "next-intl";
import Image from "next/image";
import React, { useState } from "react";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LANDING_URL = process.env.NEXT_PUBLIC_LANDING_URL || "https://inhubflow.online";

export default function SignUpForm() {
  const t = useTranslations("auth");
  const router = useRouter();
  const { syncAuthenticatedUser } = useAuth();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mapErrorCodeToMessage = (errorCode?: string): string => {
    switch (errorCode) {
      case "MISSING_FIELDS":
        return t("errors.missingFields");
      case "INVALID_EMAIL":
        return t("errors.invalidEmail");
      case "PASSWORD_TOO_SHORT":
        return t("errors.passwordTooShort");
      case "TERMS_REQUIRED":
        return t("errors.termsRequired");
      case "EMAIL_ALREADY_REGISTERED":
        return t("errors.emailAlreadyRegistered");
      case "SUBSCRIPTION_REQUIRED":
        return t("errors.subscriptionRequired");
      default:
        return t("errors.generic");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanFirst || !cleanLast || !cleanEmail || !password) {
      setErrorMessage(t("errors.missingFields"));
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      setErrorMessage(t("errors.invalidEmail"));
      return;
    }
    if (password.length < 8) {
      setErrorMessage(t("errors.passwordTooShort"));
      return;
    }
    if (!acceptedTerms) {
      setErrorMessage(t("errors.termsRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: cleanFirst,
          lastName: cleanLast,
          companyName: companyName.trim(),
          email: cleanEmail,
          password,
          acceptedTerms,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        user?: SaaSUser;
        errorCode?: string;
      };

      if (!res.ok) {
        setErrorMessage(mapErrorCodeToMessage(data.errorCode));
        return;
      }

      if (data.user) {
        syncAuthenticatedUser(data.user);
      }
      router.replace("/");
      router.refresh();
    } catch {
      setErrorMessage(t("errors.generic"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="no-scrollbar flex w-full flex-1 flex-col overflow-y-auto lg:w-1/2 py-8 px-2 sm:px-6">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <div className="mb-8 flex flex-col items-start gap-2.5">
          <Image
            width={185}
            height={42}
            src="/images/logo/inhubflow-logo-dark.png"
            alt="InhubFlow"
            className="h-10 w-auto object-contain dark:hidden"
            priority
          />
          <Image
            width={185}
            height={42}
            src="/images/logo/inhubflow-logo-light.png"
            alt="InhubFlow"
            className="hidden h-10 w-auto object-contain dark:block"
            priority
          />
          <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            {t("brandTagline")}
          </p>
        </div>

        <div>
          <div className="mb-6 sm:mb-8">
            <h1 className="mb-2 text-title-sm font-semibold text-gray-800 sm:text-title-md dark:text-white/90">
              {t("signUpTitle")}
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t("signUpSubtitle")}
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-error-300 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-950/40 dark:text-error-300"
            >
              {errorMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="sm:col-span-1">
                  <Label htmlFor="fname">
                    {t("firstName")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    type="text"
                    id="fname"
                    name="fname"
                    autoComplete="given-name"
                    placeholder={t("firstNamePlaceholder")}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
                <div className="sm:col-span-1">
                  <Label htmlFor="lname">
                    {t("lastName")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    type="text"
                    id="lname"
                    name="lname"
                    autoComplete="family-name"
                    placeholder={t("lastNamePlaceholder")}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="company">{t("companyName")}</Label>
                <Input
                  type="text"
                  id="company"
                  name="company"
                  autoComplete="organization"
                  placeholder={t("companyNamePlaceholder")}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  disabled={isSubmitting}
                />
              </div>

              <div>
                <Label htmlFor="email">
                  {t("email")} <span className="text-error-500">*</span>
                </Label>
                <Input
                  type="email"
                  id="email"
                  name="email"
                  autoComplete="email"
                  placeholder="nombre@empresa.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isSubmitting}
                />
              </div>

              <div>
                <Label htmlFor="signup-password">
                  {t("password")} <span className="text-error-500">*</span>
                </Label>
                <div className="relative">
                  <Input
                    id="signup-password"
                    name="password"
                    autoComplete="new-password"
                    placeholder={t("passwordPlaceholder")}
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    hint={t("passwordHint")}
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label="Toggle password visibility"
                    className="inset-e-4 absolute top-3.5 z-30 cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeIcon className="fill-gray-500 dark:fill-gray-400" />
                    ) : (
                      <EyeCloseIcon className="fill-gray-500 dark:fill-gray-400" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Checkbox
                  className="h-5 w-5"
                  checked={acceptedTerms}
                  onChange={setAcceptedTerms}
                />
                <p className="inline-block text-sm font-normal text-gray-500 dark:text-gray-400">
                  {t("agreeTo")}{" "}
                  <span className="text-gray-800 dark:text-white/90">
                    {t("terms")},
                  </span>{" "}
                  {t("andOur")}{" "}
                  <span className="text-gray-800 dark:text-white">
                    {t("privacy")}
                  </span>
                </p>
              </div>

              <div>
                <Button
                  type="submit"
                  className="w-full"
                  size="sm"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? t("creatingAccount") : t("signUpButton")}
                </Button>
              </div>
            </div>
          </form>

          <div className="mt-6 space-y-2">
            <p className="text-center text-sm font-normal text-gray-700 sm:text-start dark:text-gray-400">
              {t("haveAccount")}{" "}
              <Link
                href="/signin"
                className="text-brand-500 hover:text-brand-600 dark:text-brand-400"
              >
                {t("signInButton")}
              </Link>
            </p>
            <p className="text-center text-sm font-normal text-gray-700 sm:text-start dark:text-gray-400">
              {t("noAccount")}{" "}
              <a
                href={`${LANDING_URL}/#precios`}
                className="text-brand-500 hover:text-brand-600 dark:text-brand-400"
              >
                {t("viewPlans")}
              </a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
