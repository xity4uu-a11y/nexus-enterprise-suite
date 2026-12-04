"use client";

import type { ReactNode } from "react";

export type StatAccent = "emerald" | "cyan" | "amber" | "rose";

interface StatCardProps {
  label: string;
  value: string;
  sublabel?: string;
  icon: ReactNode;
  accent?: StatAccent;
  statusIndicator?: {
    label: string;
    healthy: boolean;
  };
  progressBar?: {
    value: number;
    max: number;
    threshold?: number;
    thresholdLabel?: string;
  };
  children?: ReactNode;
}

const ACCENT_MAP: Record<StatAccent, { iconBg: string; bar: string }> = {
  emerald: {
    iconBg: "bg-[#e6f4ea] text-[#137333]",
    bar: "bg-[#1e8e3e]",
  },
  cyan: {
    iconBg: "bg-[#e8f0fe] text-[#1a73e8]",
    bar: "bg-[#1a73e8]",
  },
  amber: {
    iconBg: "bg-[#fef7e0] text-[#b06000]",
    bar: "bg-[#f9ab00]",
  },
  rose: {
    iconBg: "bg-[#fce8e6] text-[#d93025]",
    bar: "bg-[#d93025]",
  },
};

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  accent = "cyan",
  statusIndicator,
  progressBar,
  children,
}: StatCardProps) {
  const palette = ACCENT_MAP[accent];
  const pct = progressBar
    ? Math.max(0, Math.min(100, (progressBar.value / Math.max(1, progressBar.max)) * 100))
    : 0;
  const thresholdPct =
    progressBar && progressBar.threshold !== undefined
      ? Math.max(0, Math.min(100, (progressBar.threshold / Math.max(1, progressBar.max)) * 100))
      : null;

  return (
    <div className="nexus-card rounded-2xl p-5 transition-colors hover:border-[#bdc1c6]">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#5f6368]">{label}</p>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight text-[#202124] tabular-nums sm:text-[28px]">
              {value}
            </span>
          </div>
        </div>
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${palette.iconBg}`}>
          {icon}
        </div>
      </div>

      {statusIndicator ? (
        <div
          className={`mt-3 inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium ${
            statusIndicator.healthy
              ? "bg-[#e6f4ea] text-[#137333]"
              : "bg-[#fce8e6] text-[#c5221f]"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              statusIndicator.healthy ? "bg-[#1e8e3e]" : "bg-[#d93025]"
            }`}
          />
          <span>{statusIndicator.label}</span>
        </div>
      ) : null}

      {progressBar ? (
        <div className="mt-4">
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-[#e8eaed]">
            <div
              className={`h-full rounded-full transition-all duration-500 ${palette.bar}`}
              style={{ width: `${pct}%` }}
            />
            {thresholdPct !== null ? (
              <div
                title={progressBar.thresholdLabel ?? `Minimum threshold: ${progressBar.threshold}`}
                className="absolute top-0 bottom-0 w-0.5 bg-[#b06000]"
                style={{ left: `${thresholdPct}%` }}
              />
            ) : null}
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[#5f6368]">
            <span>0</span>
            {progressBar.thresholdLabel ? (
              <span className="font-medium text-[#b06000]">{progressBar.thresholdLabel}</span>
            ) : null}
            <span>{progressBar.max}</span>
          </div>
        </div>
      ) : null}

      {sublabel ? <p className="mt-3 text-xs leading-relaxed text-[#5f6368]">{sublabel}</p> : null}
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}
