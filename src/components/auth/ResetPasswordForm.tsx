"use client";

import AuthBrandHeader from "@/components/auth/AuthBrandHeader";
import Input from "@/components/form/input/InputField";
import Label from "@/components/form/Label";
import Button from "@/components/ui/button/Button";
import { useAuth } from "@/context/AuthContext";
import { Link, useRouter } from "@/i18n/navigation";
import { EyeCloseIcon, EyeIcon } from "@/icons";
import type { SaaSUser } from "@/lib/saas/types";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import React, { Suspense, useEffect, useState } from "react";

type ResetMode = "email" | "activate";

function ResetPasswordFormInner() {
  const t = useTranslations("auth");
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = (searchParams.get("token") || "").trim();
  const emailParam = (searchParams.get("email") || "").trim().toLowerCase();
  const modeParam = (searchParams.get("mode") || "").trim().toLowerCase();
  const isWelcome = searchParams.get("welcome") === "1";
  const { syncAuthenticatedUser } = useAuth();

  const [mode, setMode] = useState<ResetMode>(modeParam === "activate" ? "activate" : "email");
  const [email, setEmail] = useState(emailParam);

  useEffect(() => {
    if (modeParam === "activate") {
      setMode("activate");
    }
    if (emailParam) {
      setEmail(emailParam);
    }
  }, [modeParam, emailParam]);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const handleRequestResetLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage(t("errors.invalidEmail"));
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const data = (await res.json()) as { success?: boolean; errorCode?: string };
      if (!res.ok) {
        if (data.errorCode === "EMAIL_NOT_CONFIGURED") {
          setErrorMessage(t("resetEmailUnavailableError"));
          return;
        }
        setErrorMessage(t("errors.generic"));
        return;
      }
      setInfoMessage(t("resetLinkSentNotice"));
    } catch {
      setErrorMessage(t("errors.generic"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTokenResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (!password || !confirmPassword) {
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
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          password,
          keepLoggedIn: true,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        user?: SaaSUser;
        errorCode?: string;
      };

      if (!res.ok) {
        if (data.errorCode === "INVALID_OR_EXPIRED_TOKEN") {
          setErrorMessage(t("resetTokenInvalidError"));
          return;
        }
        setErrorMessage(t("errors.generic"));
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

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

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
          keepLoggedIn: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: SaaSUser;
        errorCode?: string;
        error?: string;
      };

      if (!res.ok) {
        if (data.errorCode === "ALREADY_ACTIVATED") {
          setInfoMessage(t("resetAlreadyActivatedNotice"));
          return;
        }
        if (data.errorCode === "ACCOUNT_NOT_FOUND") {
          setErrorMessage(t("errors.accountNotFound"));
          return;
        }
        setErrorMessage(data.error || t("errors.generic"));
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

  const isTokenMode = Boolean(token);

  return (
    <div className="flex w-full flex-1 flex-col lg:w-1/2 py-8 px-2 sm:px-6">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <AuthBrandHeader />

        <div>
          <div className="mb-6">
            <h1 className="mb-2 text-title-sm font-semibold text-gray-800 sm:text-title-md dark:text-white/90">
              {isTokenMode
                ? isWelcome
                  ? "¡Bienvenido a InhubFlow!"
                  : t("resetNewPasswordTitle")
                : t("resetTitle")}
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {isTokenMode
                ? isWelcome
                  ? "Define tu contraseña personal para activar tu acceso al dashboard."
                  : t("resetNewPasswordSubtitle")
                : mode === "activate"
                  ? t("activateSubtitle")
                  : t("resetSubtitle")}
            </p>
          </div>

          {!isTokenMode && (
            <div className="mb-5 grid grid-cols-2 rounded-lg border border-gray-200 bg-gray-100 p-1 dark:border-gray-800 dark:bg-gray-900">
              <button
                type="button"
                onClick={() => {
                  setMode("email");
                  setErrorMessage(null);
                  setInfoMessage(null);
                }}
                className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                  mode === "email"
                    ? "bg-white text-gray-900 shadow-xs dark:bg-gray-800 dark:text-white"
                    : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                }`}
              >
                {t("resetModeEmailTab")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("activate");
                  setErrorMessage(null);
                  setInfoMessage(null);
                }}
                className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                  mode === "activate"
                    ? "bg-white text-gray-900 shadow-xs dark:bg-gray-800 dark:text-white"
                    : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                }`}
              >
                {t("resetModeActivateTab")}
              </button>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-error-300 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-950/40 dark:text-error-300"
            >
              {errorMessage}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-700 dark:border-brand-800 dark:bg-brand-950/40 dark:text-brand-300"
            >
              {infoMessage}
            </div>
          )}

          {!isTokenMode && mode === "email" ? (
            <form onSubmit={handleRequestResetLink} noValidate>
              <div className="space-y-5">
                <div>
                  <Label htmlFor="forgot-email">
                    {t("email")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    placeholder="nombre@empresa.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
                <div>
                  <Button
                    type="submit"
                    className="w-full"
                    size="sm"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? t("resetSendingLink") : t("resetSendLinkButton")}
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <form
              onSubmit={isTokenMode ? handleTokenResetSubmit : handleActivateSubmit}
              noValidate
            >
              <div className="space-y-5">
                {!isTokenMode && (
                  <div>
                    <Label htmlFor="reset-email">
                      {t("email")} <span className="text-error-500">*</span>
                    </Label>
                    <Input
                      id="reset-email"
                      type="email"
                      autoComplete="email"
                      placeholder="nombre@empresa.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={isSubmitting}
                    />
                  </div>
                )}

                <div>
                  <Label htmlFor="reset-password">
                    {t("password")} <span className="text-error-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="reset-password"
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
                  <Label htmlFor="reset-confirm">
                    {t("confirmPassword")} <span className="text-error-500">*</span>
                  </Label>
                  <Input
                    id="reset-confirm"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder={t("confirmPasswordPlaceholder")}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>

                <div>
                  <Button
                    type="submit"
                    className="w-full"
                    size="sm"
                    disabled={isSubmitting}
                  >
                    {isTokenMode
                      ? isSubmitting
                        ? t("resetSavingPassword")
                        : t("resetSavePasswordButton")
                      : isSubmitting
                        ? t("activating")
                        : t("activateButton")}
                  </Button>
                </div>
              </div>
            </form>
          )}

          <div className="mt-6">
            <Link
              href="/signin"
              className="text-sm text-brand-500 hover:text-brand-600 dark:text-brand-400"
            >
              {t("backToSignIn")}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordForm() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordFormInner />
    </Suspense>
  );
}
