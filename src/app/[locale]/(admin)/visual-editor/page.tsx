"use client";

import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/context/AuthContext";

const VisualStudioModal = dynamic(
  () => import("@/components/viral-posts/VisualStudioModal"),
  {
    ssr: false,
    loading: () => (
      <div className="fixed inset-0 z-[99999] flex flex-col items-center justify-center gap-3 bg-[#d0d5dd] text-slate-700">
        <Loader2 className="size-8 animate-spin text-[#0099ff]" />
        <span className="text-sm font-medium">Cargando Editor Visual...</span>
      </div>
    ),
  }
);

export default function VisualEditorPage() {
  const router = useRouter();
  const { currentUser } = useAuth();

  return (
    <VisualStudioModal
      isOpen={true}
      onClose={() => router.push("/viral-posts")}
      authorName={currentUser?.name}
    />
  );
}
