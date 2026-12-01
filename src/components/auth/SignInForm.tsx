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
import { useSearchParams } from "next/navigation";
import React, { useState } from "react";

const LANDING_URL = process.env.NEXT_PUBLIC_LANDING_URL || "https://inhubflow.online";

function getSafeRedirectTarget(rawNext: string | null): string {
  if (!rawNext) return "/";
  if (!rawNext.startsWith("/") || rawNext.startsWith("//")) return "/";
  if (rawNext.startsWith("/signin") || rawNext.startsWith("/signup")) return "/";
  return rawNext;
}

export default function SignInForm() {
  const t = useTranslations("auth");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { syncAuthenticatedUser } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [keepMeLoggedIn, setKeepMeLoggedIn] = useState(true);
  const [needsActivation, setNeedsActivation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mapErrorCodeToMessage = (errorCode?: string): string => {
    switch (errorCode) {
      case "MISSING_FIELDS":
        return t("errors.missingFields");
      case "INVALID_CREDENTIALS":
        return t("errors.invalidCredentials");
      case "PASSWORD_TOO_SHORT":
        return t("errors.passwordTooShort");
      case "ACCOUNT_NOT_FOUND":
        return t("errors.accountNotFound");
      case "ALREADY_ACTIVATED":
        return t("errors.invalidCredentials");
      default:
        return t("errors.generic");
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setErrorMessage(t("errors.missingFields"));
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          password,
          keepLoggedIn: keepMeLoggedIn,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        user?: SaaSUser;
        errorCode?: string;
      };

      if (!res.ok) {
        if (data.errorCode === "PASSWORD_NOT_SET") {
          if (password.length >= 8) {
            setNeedsActivation(true);
            setConfirmPassword("");
          } else {
            setNeedsActivation(true);
            setErrorMessage(t("errors.passwordTooShort"));
          }
          return;
        }
        setErrorMessage(mapErrorCodeToMessage(data.errorCode));
        return;
      }

      if (data.user) {
        syncAuthenticatedUser(data.user);
      }
      const nextTarget = getSafeRedirectTarget(searchParams.get("next"));
      router.replace(nextTarget);
      router.refresh();
    } catch {
      setErrorMessage(t("errors.generic"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password || !confirmPassword) {
      setErrorMessage(t("errors.missingFields"));
      return;
    }
    if (password.length < 8) {
      setErrorMessage(t("errors.passwordTooShort"));
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(t("errors.passwordsMismatch"));
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          password,
          keepLoggedIn: keepMeLoggedIn,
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
      const nextTarget = getSafeRedirectTarget(searchParams.get("next"));
      router.replace(nextTarget);
      router.refresh();
    } catch {
      setErrorMessage(t("errors.generic"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex w-full flex-1 flex-col lg:w-1/2 py-8 px-2 sm:px-6">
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
              {needsActivation ? t("activateTitle") : t("signInTitle")}
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {needsActivation ? t("activateSubtitle") : t("signInSubtitle")}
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

          {!needsActivation ? (
            <form onSubmit={handleLoginSubmit} noValidate>
              <div className="space-y-6">
                <div>
                  <Label htmlFor="signin-email">
                    {t("email")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    id="signin-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="nombre@empresa.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
                <div>
                  <Label htmlFor="signin-password">
                    {t("password")} <span className="text-error-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="signin-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder={t("passwordPlaceholder")}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={isSubmitting}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label="Toggle password visibility"
                      className="inset-e-4 absolute top-1/2 z-30 -translate-y-1/2 cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeIcon className="fill-gray-500 dark:fill-gray-400" />
                      ) : (
                        <EyeCloseIcon className="fill-gray-500 dark:fill-gray-400" />
                      )}
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Checkbox
                      checked={keepMeLoggedIn}
                      onChange={setKeepMeLoggedIn}
                    />
                    <span className="block text-theme-sm font-normal text-gray-700 dark:text-gray-400">
                      {t("keepMeLoggedIn")}
                    </span>
                  </div>
                  <Link
                    href="/reset-password"
                    className="text-sm text-brand-500 hover:text-brand-600 dark:text-brand-400"
                  >
                    {t("forgotPassword")}
                  </Link>
                </div>
                <div>
                  <Button
                    type="submit"
                    className="w-full"
                    size="sm"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? t("signingIn") : t("signInButton")}
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleActivateSubmit} noValidate>
              <div className="space-y-5">
                <div>
                  <Label htmlFor="activate-email">
                    {t("email")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    id="activate-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
                <div>
                  <Label htmlFor="activate-password">
                    {t("password")} <span className="text-error-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="activate-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder={t("passwordPlaceholder")}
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
                <div>
                  <Label htmlFor="activate-confirm">
                    {t("confirmPassword")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    id="activate-confirm"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder={t("confirmPasswordPlaceholder")}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
                <div className="space-y-3">
                  <Button
                    type="submit"
                    className="w-full"
                    size="sm"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? t("activating") : t("activateButton")}
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setNeedsActivation(false);
                      setConfirmPassword("");
                      setErrorMessage(null);
                    }}
                    className="w-full text-center text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                  >
                    {t("backToSignIn")}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="mt-6">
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
