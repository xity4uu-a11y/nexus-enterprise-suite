"use client";

import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useEffect } from "react";

export type ToastVariant = "success" | "error" | "info";

export interface ToastMessage {
  id: string;
  variant: ToastVariant;
  title: string;
  detail?: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onDismiss, 6000);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const styles =
    toast.variant === "success"
      ? "border-[#ceead6] bg-white text-[#202124]"
      : toast.variant === "error"
        ? "border-[#fad2cf] bg-white text-[#202124]"
        : "border-[#d2e3fc] bg-white text-[#202124]";

  const Icon =
    toast.variant === "success" ? CheckCircle2 : toast.variant === "error" ? AlertCircle : Info;
  const iconColor =
    toast.variant === "success"
      ? "text-[#137333]"
      : toast.variant === "error"
        ? "text-[#d93025]"
        : "text-[#1a73e8]";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed right-5 bottom-5 z-50 flex max-w-md items-start gap-3 rounded-xl border px-4 py-3.5 shadow-lg transition-all ${styles}`}
    >
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug text-[#202124]">{toast.title}</p>
        {toast.detail ? (
          <p className="mt-1 break-all font-mono text-xs text-[#5f6368]">{toast.detail}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#f1f3f4] hover:text-[#202124]"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
