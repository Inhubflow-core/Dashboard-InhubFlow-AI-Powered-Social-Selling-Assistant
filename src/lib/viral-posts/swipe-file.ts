import type { ViralPostTemplate } from "./types";

const SWIPE_FILE_KEY = "inhubflow_swipe_file_v1";

export function getSwipeFilePosts(): ViralPostTemplate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SWIPE_FILE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isPostInSwipeFile(postId: string): boolean {
  return getSwipeFilePosts().some((p) => p.id === postId);
}

export function toggleSwipeFilePost(post: ViralPostTemplate): ViralPostTemplate[] {
  const current = getSwipeFilePosts();
  const exists = current.some((p) => p.id === post.id);
  const next = exists
    ? current.filter((p) => p.id !== post.id)
    : [post, ...current].slice(0, 100);

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(SWIPE_FILE_KEY, JSON.stringify(next));
    } catch {}
  }
  return next;
}
