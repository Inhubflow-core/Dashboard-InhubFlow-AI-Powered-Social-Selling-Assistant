"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";

function renderInline(text: string, isLight: boolean): React.ReactNode {
  const tokenRegex =
    /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s]+|\*[^*\n]+\*)/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className={`font-semibold ${isLight ? "text-slate-900" : "text-white"}`}>
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className={`px-1.5 py-0.5 rounded border text-[13px] font-mono ${
            isLight
              ? "bg-slate-200/80 border-slate-300 text-[#0070cc]"
              : "bg-black/50 border-white/10 text-[#70c4ff]"
          }`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    const mdLinkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdLinkMatch) {
      return (
        <a
          key={idx}
          href={mdLinkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className={`underline underline-offset-2 break-all ${
            isLight ? "text-[#0070cc] hover:text-[#0099ff]" : "text-[#5abaff] hover:text-white"
          }`}
        >
          {mdLinkMatch[1]}
        </a>
      );
    }

    if (/^https?:\/\//.test(part)) {
      const cleaned = part.replace(/[.,;!?)]+$/, "");
      const trail = part.slice(cleaned.length);
      return (
        <React.Fragment key={idx}>
          <a
            href={cleaned}
            target="_blank"
            rel="noopener noreferrer"
            className={`underline underline-offset-2 break-all ${
              isLight ? "text-[#0070cc] hover:text-[#0099ff]" : "text-[#5abaff] hover:text-white"
            }`}
          >
            {cleaned}
          </a>
          {trail}
        </React.Fragment>
      );
    }

    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className={`italic ${isLight ? "text-slate-700" : "text-slate-200"}`}>
          {part.slice(1, -1)}
        </em>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function CodeBlock({ code, lang, isLight }: { code: string; lang?: string; isLight: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className={`my-2 rounded-xl overflow-hidden border ${
        isLight ? "border-slate-200 bg-slate-900" : "border-white/10 bg-black/60"
      }`}
    >
      <div className="flex items-center justify-between px-3 py-1.5 bg-white/5 border-b border-white/8 text-xs text-slate-400">
        <span className="uppercase tracking-wider">{lang || "texto"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[#70c4ff] hover:text-white cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? "Copiado" : "Copiar"}</span>
        </button>
      </div>
      <pre className="p-3 text-[13px] text-slate-100 overflow-x-auto whitespace-pre-wrap leading-relaxed font-mono">
        {code}
      </pre>
    </div>
  );
}

export function MarkdownMessage({ text, isLight = false }: { text: string; isLight?: boolean }) {
  const blocks: React.ReactNode[] = [];
  const lines = text.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <CodeBlock key={`code-${i}`} code={codeLines.join("\n")} lang={lang} isLight={isLight} />
      );
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? `text-[17px] font-bold mt-2.5 mb-1 ${isLight ? "text-slate-900" : "text-white"}`
          : level === 2
            ? `text-base font-semibold mt-2 mb-1 ${isLight ? "text-slate-900" : "text-white"}`
            : `text-[15px] font-semibold mt-2 mb-0.5 ${isLight ? "text-[#0070cc]" : "text-[#70c4ff]"}`;
      blocks.push(
        <div key={`h-${i}`} className={cls}>
          {renderInline(headingMatch[2], isLight)}
        </div>
      );
      i++;
      continue;
    }

    if (line.trim().startsWith("> ")) {
      blocks.push(
        <blockquote
          key={`q-${i}`}
          className={`my-1.5 pl-3 border-l-2 border-[#0099ff]/60 italic text-sm ${
            isLight ? "text-slate-600" : "text-slate-300"
          }`}
        >
          {renderInline(line.trim().slice(2), isLight)}
        </blockquote>
      );
      i++;
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 space-y-1 pl-4 list-disc marker:text-[#0099ff]">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, isLight)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          className={`my-1.5 space-y-1 pl-4 list-decimal marker:font-semibold ${
            isLight ? "marker:text-[#0070cc]" : "marker:text-[#5abaff]"
          }`}
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, isLight)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    if (!line.trim()) {
      blocks.push(<div key={`sp-${i}`} className="h-2" />);
      i++;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="leading-relaxed">
        {renderInline(line, isLight)}
      </p>
    );
    i++;
  }

  return <div className="text-[15px] space-y-0.5 break-words">{blocks}</div>;
}
