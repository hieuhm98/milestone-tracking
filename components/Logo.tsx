import { useId } from "react";

/**
 * The brand mark: the letter M drawn as a progress bar — a faint track, filled
 * most of the way, with the head marked in amber. Same artwork as `app/icon.svg`
 * (the favicon); keep the two in step.
 */
export default function Logo({ className }: { className?: string }) {
  // Two logos on one page (rail + drawer) must not share a gradient id.
  const gradient = `logo-bg-${useId().replace(/:/g, "")}`;
  const m = "M14 48 V17 L32 37 L50 17 V48";

  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill={`url(#${gradient})`} />
      <path d={m} fill="none" stroke="#fff" strokeOpacity={0.28} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
      <path
        d={m}
        fill="none"
        stroke="#fff"
        strokeWidth={7}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="95 200"
      />
      <circle cx="50" cy="28.5" r="5" fill="#fbbf24" stroke="#fff" strokeWidth={2} />
    </svg>
  );
}
