import { cn } from "@/lib/utils";

export const BRAND = "ẸrùMi";

// Monogramme : « E » blanc + point souscrit terracotta (le « ẹ » yoruba de Ẹrù mi, « mes bagages »).
// Le même dessin sert aux icônes PWA (public/icons).
export function LogoMark({ className }) {
  return (
    <svg viewBox="0 0 40 40" className={cn("h-9 w-9", className)} role="img" aria-label={BRAND}>
      <rect width="40" height="40" rx="11" className="fill-primary" />
      <g fill="#FFFFFF">
        <rect x="12" y="7" width="5" height="19" rx="1.4" />
        <rect x="12" y="7" width="16" height="4.5" rx="1.4" />
        <rect x="12" y="14.25" width="13" height="4.5" rx="1.4" />
        <rect x="12" y="21.5" width="16" height="4.5" rx="1.4" />
      </g>
      <circle cx="20" cy="31.5" r="2.7" fill="#E56B3D" />
    </svg>
  );
}

export function Logo({ className, showText = true, textClassName }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)} data-testid="brand-logo">
      <LogoMark />
      {showText && (
        <div className={cn("leading-none", textClassName)}>
          <span className="block text-lg font-extrabold tracking-tight">{BRAND}</span>
          <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">
            Europe ⇄ Bénin
          </span>
        </div>
      )}
    </div>
  );
}
