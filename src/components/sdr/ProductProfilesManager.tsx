"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Check,
  Info,
  Layers,
  Link2,
  Pencil,
  Plus,
  Star,
  Trash2,
  User,
  X,
} from "lucide-react";
import type { SdrConversionGoalType, SdrProductProfile } from "@/lib/sdr/types";

interface AccountOption {
  id: string;
  name: string;
  status?: string;
}

interface ProductProfilesManagerProps {
  products: SdrProductProfile[];
  onSave: (next: SdrProductProfile[]) => void;
  accounts: AccountOption[];
  readOnly?: boolean;
}

function slugifyProductName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function cleanAccId(id: string): string {
  return String(id || "").trim().replace(/^acc-li-/, "");
}

export default function ProductProfilesManager({
  products,
  onSave,
  accounts,
  readOnly = false,
}: ProductProfilesManagerProps) {
  const t = useTranslations("sdr.products");

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [valueProposition, setValueProposition] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [conversionGoalType, setConversionGoalType] =
    useState<SdrConversionGoalType>("send_landing_demo");
  const [conversionUrl, setConversionUrl] = useState("");
  const [ctaPitchText, setCtaPitchText] = useState("");
  const [assignedAccountIds, setAssignedAccountIds] = useState<string[]>([]);
  const [isDefault, setIsDefault] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setValueProposition("");
    setTargetAudience("");
    setCustomInstructions("");
    setConversionGoalType("send_landing_demo");
    setConversionUrl("");
    setCtaPitchText("");
    setAssignedAccountIds([]);
    setIsDefault(false);
    setIsFormOpen(false);
  };

  const openCreate = () => {
    resetForm();
    if (products.length === 0) setIsDefault(true);
    setIsFormOpen(true);
  };

  const openEdit = (prod: SdrProductProfile) => {
    setEditingId(prod.id);
    setName(prod.name);
    setValueProposition(prod.valueProposition);
    setTargetAudience(prod.targetAudience || "");
    setCustomInstructions(prod.customInstructions || "");
    setConversionGoalType(prod.conversionGoalType || "send_landing_demo");
    setConversionUrl(
      prod.conversionGoalType === "schedule_meeting"
        ? prod.bookingLink || prod.targetUrl || ""
        : prod.targetUrl || prod.bookingLink || ""
    );
    setCtaPitchText(prod.ctaPitchText || "");
    setAssignedAccountIds(
      Array.isArray(prod.assignedAccountIds)
        ? prod.assignedAccountIds.map(cleanAccId)
        : []
    );
    setIsDefault(Boolean(prod.isDefault));
    setIsFormOpen(true);
  };

  const toggleAccount = (accId: string) => {
    const cleaned = cleanAccId(accId);
    setAssignedAccountIds((prev) =>
      prev.includes(cleaned) ? prev.filter((id) => id !== cleaned) : [...prev, cleaned]
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanVp = valueProposition.trim();
    if (!cleanName || !cleanVp) return;

    const nowIso = new Date().toISOString();
    const cleanUrl = conversionUrl.trim();
    const newItem: SdrProductProfile = {
      id: editingId || `prod-${Date.now()}`,
      name: cleanName,
      slug: slugifyProductName(cleanName) || `prod-${Date.now()}`,
      valueProposition: cleanVp,
      targetAudience: targetAudience.trim() || undefined,
      customInstructions: customInstructions.trim() || undefined,
      conversionGoalType,
      bookingLink: conversionGoalType === "schedule_meeting" ? cleanUrl : undefined,
      targetUrl: conversionGoalType !== "schedule_meeting" ? cleanUrl : undefined,
      ctaPitchText: ctaPitchText.trim() || undefined,
      assignedAccountIds,
      isDefault,
      updatedAt: nowIso,
    };

    const baseList = isDefault
      ? products.map((p) => ({ ...p, isDefault: false }))
      : [...products];

    const updated = editingId
      ? baseList.map((p) => (p.id === editingId ? newItem : p))
      : [newItem, ...baseList];

    onSave(updated);
    resetForm();
  };

  const handleDelete = (id: string) => {
    onSave(products.filter((p) => p.id !== id));
  };

  const getAccountLabel = (accId: string) => {
    const cleaned = cleanAccId(accId);
    const found = accounts.find((a) => cleanAccId(a.id) === cleaned);
    return found?.name || cleaned;
  };

  return (
    <div className="space-y-5">
      {/* Banner explicativo + botón crear */}
      <div className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              {t("title")}
            </h3>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t("subtitle")}</p>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("addButton")}
          </button>
        )}
      </div>

      {/* Cómo resuelve el Asistente SDR IA */}
      <div className="flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
        <p>{t("resolutionHint")}</p>
      </div>

      {/* Formulario crear / editar */}
      {isFormOpen && !readOnly && (
        <form
          onSubmit={handleSave}
          className="space-y-4 rounded-xl border border-brand-200 bg-white p-5 shadow-theme-sm dark:border-brand-900/60 dark:bg-gray-900"
        >
          <div className="flex items-center justify-between border-b border-gray-100 pb-3 dark:border-gray-800">
            <h4 className="text-sm font-bold text-gray-900 dark:text-white">
              {editingId ? t("editTitle") : t("createTitle")}
            </h4>
            <button
              type="button"
              onClick={resetForm}
              className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("fields.name")} *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("placeholders.name")}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("fields.audience")}
              </label>
              <input
                type="text"
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                placeholder={t("placeholders.audience")}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              {t("fields.valueProp")} *
            </label>
            <textarea
              required
              rows={3}
              value={valueProposition}
              onChange={(e) => setValueProposition(e.target.value)}
              placeholder={t("placeholders.valueProp")}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("fields.goalType")}
              </label>
              <select
                value={conversionGoalType}
                onChange={(e) =>
                  setConversionGoalType(e.target.value as SdrConversionGoalType)
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                <option value="send_landing_demo">{t("goals.send_landing_demo")}</option>
                <option value="schedule_meeting">{t("goals.schedule_meeting")}</option>
                <option value="custom_link">{t("goals.custom_link")}</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("fields.conversionUrl")}
              </label>
              <input
                type="url"
                value={conversionUrl}
                onChange={(e) => setConversionUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("fields.ctaPitch")}
              </label>
              <input
                type="text"
                value={ctaPitchText}
                onChange={(e) => setCtaPitchText(e.target.value)}
                placeholder={t("placeholders.ctaPitch")}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("fields.instructions")}
              </label>
              <input
                type="text"
                value={customInstructions}
                onChange={(e) => setCustomInstructions(e.target.value)}
                placeholder={t("placeholders.instructions")}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
          </div>

          {/* Asignación de Slots (cuentas LinkedIn) */}
          <div>
            <label className="mb-2 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              {t("fields.assignedAccounts")}
            </label>
            {accounts.length === 0 ? (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t("noAccountsAvailable")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {accounts.map((acc) => {
                  const cleaned = cleanAccId(acc.id);
                  const checked = assignedAccountIds.includes(cleaned);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => toggleAccount(acc.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        checked
                          ? "border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300"
                          : "border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                      }`}
                    >
                      <span
                        className={`flex h-3.5 w-3.5 items-center justify-center rounded border ${
                          checked
                            ? "border-brand-600 bg-brand-600 text-white"
                            : "border-gray-400 bg-white dark:bg-gray-900"
                        }`}
                      >
                        {checked && <Check className="h-2.5 w-2.5" />}
                      </span>
                      <span>{acc.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
            />
            {t("fields.isDefault")}
          </label>

          <div className="flex items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
            <button
              type="button"
              onClick={resetForm}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              className="rounded-lg bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              {t("save")}
            </button>
          </div>
        </form>
      )}

      {/* Lista de productos */}
      {products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50/60 p-8 text-center dark:border-gray-800 dark:bg-gray-900/50">
          <p className="text-sm font-semibold text-gray-800 dark:text-gray-200">
            {t("emptyTitle")}
          </p>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t("emptyDesc")}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {products.map((prod) => (
            <div
              key={prod.id}
              className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-gray-900 dark:text-white">
                      {prod.name}
                    </h4>
                    {prod.isDefault && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        <Star className="h-2.5 w-2.5" />
                        {t("defaultBadge")}
                      </span>
                    )}
                  </div>

                  {!readOnly && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(prod)}
                        title={t("editButton")}
                        className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-brand-600 dark:text-gray-400 dark:hover:bg-gray-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(prod.id)}
                        title={t("deleteButton")}
                        className="rounded-md p-1.5 text-gray-500 hover:bg-rose-50 hover:text-rose-600 dark:text-gray-400 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <p className="line-clamp-3 text-xs text-gray-600 dark:text-gray-300">
                  {prod.valueProposition}
                </p>

                {prod.targetAudience && (
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    <span className="font-semibold">{t("fields.audience")}:</span>{" "}
                    {prod.targetAudience}
                  </p>
                )}

                {(prod.bookingLink || prod.targetUrl) && (
                  <div className="flex items-center gap-1.5 text-[11px] text-brand-600 dark:text-brand-400">
                    <Link2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{prod.bookingLink || prod.targetUrl}</span>
                  </div>
                )}
              </div>

              <div className="mt-4 border-t border-gray-100 pt-3 dark:border-gray-800">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("assignedSlotsLabel")}
                </p>
                {prod.assignedAccountIds.length === 0 ? (
                  <span className="text-[11px] text-gray-400">{t("noSlotsAssigned")}</span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {prod.assignedAccountIds.map((accId) => (
                      <span
                        key={accId}
                        className="inline-flex items-center gap-1 rounded border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[10px] font-semibold text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300"
                      >
                        <User className="h-2.5 w-2.5" />
                        {getAccountLabel(accId)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
