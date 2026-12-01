"use client";

import React, { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import QRCode from "qrcode";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import { InHubLiveAvatar } from "@/components/copilot/InHubLiveAvatar";
import { InstallBotAppButton } from "@/components/common/InstallBotAppModal";
import {
  Smartphone,
  Mic,
  AudioLines,
  Camera,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  Radar,
  SunMoon,
  Globe,
} from "lucide-react";

export default function MobileAppSettingsPage() {
  const rawLocale = useLocale();
  const locale = rawLocale === "en" ? "en" : rawLocale === "pt-BR" ? "pt-BR" : "es";
  const t = (es: string, en: string, pt: string) =>
    locale === "en" ? en : locale === "pt-BR" ? pt : es;

  const [qrDataUrl, setQrDataUrl] = useState("");
  const [appUrl, setAppUrl] = useState(`/${locale}/bot`);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const fullUrl = `${window.location.origin}/${locale}/bot`;
    setAppUrl(fullUrl);
    QRCode.toDataURL(fullUrl, {
      width: 240,
      margin: 1,
      color: {
        dark: "#0a0f1d",
        light: "#ffffff",
      },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => {});
  }, [locale]);

  const handleCopyUrl = () => {
    navigator.clipboard?.writeText(appUrl).catch(() => {});
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const features = [
    {
      icon: AudioLines,
      title: t(
        "Modo Conversación en Vivo",
        "Live Voice Conversation",
        "Modo Conversa ao Vivo"
      ),
      desc: t(
        "Habla libremente con Inhub manos libres. Al finalizar, obtienes la transcripción completa de toda la conversación.",
        "Speak freely with Inhub hands-free. When finished, you get the complete transcript of your conversation.",
        "Fale livremente com o Inhub com as mãos livres. Ao encerrar, você vê a transcrição completa da conversa."
      ),
    },
    {
      icon: Camera,
      title: t(
        "Modela Posts desde Fotos o PDFs",
        "Model Posts from Photos or PDFs",
        "Modele Posts de Fotos ou PDFs"
      ),
      desc: t(
        "Toma foto de un artículo, evento o documento y pídele a Inhub que redacte un post de autoridad listo para aprobar o agendar.",
        "Snap a photo of an article, event, or PDF and ask Inhub to draft an authority post ready to approve or schedule.",
        "Tire foto de um artigo, evento ou PDF e peça ao Inhub um post de autoridade pronto para aprovar ou agendar."
      ),
    },
    {
      icon: Radar,
      title: t(
        "Control Total de Tu Plataforma",
        "Full Platform Control",
        "Controle Total da Plataforma"
      ),
      desc: t(
        "Consulta leads, pipeline CRM, campañas, Signal Radar y Smart Inbox en tiempo real sin tener que abrir el computador.",
        "Check leads, CRM pipeline, campaigns, Signal Radar, and Smart Inbox live without opening your computer.",
        "Consulte leads, pipeline CRM, campanhas, Signal Radar e Smart Inbox ao vivo sem abrir o computador."
      ),
    },
    {
      icon: ShieldCheck,
      title: t(
        "Seguridad Human-in-the-Loop",
        "Human-in-the-Loop Safety",
        "Segurança Human-in-the-Loop"
      ),
      desc: t(
        "Inhub verifica la foto y grado de conexión de cada prospecto y nunca publica ni envía mensajes sin tu aprobación.",
        "Inhub verifies each prospect's photo and connection degree and never publishes or sends anything without your approval.",
        "O Inhub verifica foto e grau de conexão de cada prospect e nunca publica nem envia nada sem sua aprovação."
      ),
    },
    {
      icon: SunMoon,
      title: t(
        "Modo Claro y Oscuro",
        "Light & Dark Themes",
        "Modo Claro e Escuro"
      ),
      desc: t(
        "Alterna al instante entre la interfaz oscura y la interfaz clara estilo Gemini directamente desde la barra superior.",
        "Switch instantly between dark and clean Gemini-style light mode directly from the top bar.",
        "Alterne na hora entre o modo escuro e o modo claro estilo Gemini diretamente na barra superior."
      ),
    },
    {
      icon: Globe,
      title: t(
        "Voz Natural en 3 Idiomas",
        "Natural Voice in 3 Languages",
        "Voz Natural em 3 Idiomas"
      ),
      desc: t(
        "Voces neuronales multilingües en Español, Inglés y Portugués de Brasil con historial sincronizado en la nube.",
        "Multilingual neural voices in Spanish, English, and Brazilian Portuguese with cloud-synced chat history.",
        "Vozes neurais multilíngues em Espanhol, Inglês e Português do Brasil com histórico sincronizado na nuvem."
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageBreadcrumb
        pageTitle={t("App Móvil Inhub (PWA)", "Inhub Mobile App (PWA)", "App Móvel Inhub (PWA)")}
      />

      {/* Hero + Tarjeta de Descarga / QR */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Columna izquierda: Info principal y botón de descarga */}
        <div className="xl:col-span-7 rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <div className="relative flex items-center justify-center rounded-2xl bg-[#0099ff]/10 p-3 border border-[#0099ff]/20">
                <InHubLiveAvatar emotion="idle" size="md" hideStatusDot staticMode />
              </div>
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[#0099ff]/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#0099ff]">
                  <Sparkles className="size-3" />
                  <span>PWA · iOS & Android</span>
                </div>
                <h2 className="mt-1 text-xl font-bold text-gray-900 dark:text-white">
                  {t(
                    "Lleva a Inhub en tu bolsillo",
                    "Carry Inhub in your pocket",
                    "Leve o Inhub no seu bolso"
                  )}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t(
                    "Opera toda tu estrategia de Social Selling en LinkedIn por voz, texto o foto desde una app rápida y sin tiendas.",
                    "Run your entire LinkedIn Social Selling strategy by voice, text, or photo from a fast app with no app store needed.",
                    "Controle toda a sua estratégia de Social Selling no LinkedIn por voz, texto ou foto em um app rápido e sem lojas."
                  )}
                </p>
              </div>
            </div>

            {/* Acciones principales */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <InstallBotAppButton />

              <a
                href={`/${locale}/bot`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#0099ff]/35 bg-[#0099ff]/10 px-4 text-xs font-semibold text-[#0070cc] hover:bg-[#0099ff]/20 dark:text-[#70c4ff] transition"
              >
                <ExternalLink className="size-4" />
                <span>
                  {t("Abrir App en el navegador", "Open App in browser", "Abrir App no navegador")}
                </span>
              </a>

              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 transition cursor-pointer"
              >
                {copiedUrl ? (
                  <Check className="size-4 text-emerald-500" />
                ) : (
                  <Copy className="size-4" />
                )}
                <span>
                  {copiedUrl
                    ? t("Enlace copiado", "Link copied", "Link copiado")
                    : t("Copiar enlace", "Copy link", "Copiar link")}
                </span>
              </button>
            </div>
          </div>

          {/* Instrucciones paso a paso Android & iOS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-gray-200 dark:border-gray-800">
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
              <div className="flex items-center gap-2 text-xs font-bold text-gray-900 dark:text-white mb-1.5">
                <CheckCircle2 className="size-4 text-[#0099ff]" />
                <span>Android (Chrome)</span>
              </div>
              <p className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
                {t(
                  "Escanea el código QR, abre el enlace en Chrome, toca el menú (⋮) arriba a la derecha y elige «Instalar aplicación» o «Añadir a pantalla de inicio».",
                  "Scan the QR code, open the link in Chrome, tap the menu (⋮) in the top right, and choose «Install app» or «Add to Home screen».",
                  "Escaneie o QR Code, abra o link no Chrome, toque no menu (⋮) no canto superior direito e escolha «Instalar aplicativo» ou «Adicionar à tela inicial»."
                )}
              </p>
            </div>

            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
              <div className="flex items-center gap-2 text-xs font-bold text-gray-900 dark:text-white mb-1.5">
                <CheckCircle2 className="size-4 text-[#0099ff]" />
                <span>iPhone / iPad (Safari)</span>
              </div>
              <p className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
                {t(
                  "Escanea el código QR con tu cámara, ábrelo en Safari, toca el botón Compartir (□↑) abajo y selecciona «Añadir a pantalla de inicio».",
                  "Scan the QR code with your camera, open it in Safari, tap the Share button (□↑) at the bottom, and select «Add to Home Screen».",
                  "Escaneie o QR Code com a câmera, abra no Safari, toque no botão Compartilhar (□↑) embaixo e selecione «Adicionar à Tela de Início»."
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Columna derecha: Código QR */}
        <div className="xl:col-span-5 rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900 flex flex-col items-center justify-center text-center">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#0099ff] mb-3">
            <Smartphone className="size-4" />
            <span>
              {t(
                "Escanea con tu teléfono",
                "Scan with your phone",
                "Escaneie com seu celular"
              )}
            </span>
          </div>

          <div className="p-4 rounded-2xl bg-white border border-gray-200 shadow-md mb-4">
            {qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrDataUrl} alt="Inhub PWA QR Code" className="w-48 h-48" />
            ) : (
              <div className="w-48 h-48 rounded-xl bg-gray-100 flex items-center justify-center text-xs text-gray-400">
                {t("Generando QR...", "Generating QR...", "Gerando QR...")}
              </div>
            )}
          </div>

          <p className="text-xs font-medium text-gray-700 dark:text-gray-300 max-w-xs">
            {t(
              "Apunta la cámara de tu móvil al código QR para instalar Inhub directamente en tu pantalla de inicio.",
              "Point your phone camera at the QR code to install Inhub directly on your home screen.",
              "Aponte a câmera do celular para o QR Code para instalar o Inhub diretamente na tela inicial."
            )}
          </p>
          <p className="mt-2 text-[11px] font-mono text-gray-400 break-all">{appUrl}</p>
        </div>
      </div>

      {/* Capacidades del App Móvil */}
      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2 mb-4">
          <Mic className="size-5 text-[#0099ff]" />
          <h3 className="text-base font-bold text-gray-900 dark:text-white">
            {t(
              "Qué incluye tu App Móvil de Inhub",
              "What's included in your Inhub Mobile App",
              "O que o seu App Móvel do Inhub inclui"
            )}
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {features.map((f, idx) => {
            const Icon = f.icon;
            return (
              <div
                key={idx}
                className="rounded-xl border border-gray-200 bg-gray-50/70 p-4 dark:border-gray-800 dark:bg-gray-800/30"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0099ff]/12 text-[#0099ff] mb-3">
                  <Icon className="size-4" />
                </div>
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white mb-1">
                  {f.title}
                </h4>
                <p className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
                  {f.desc}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
