interface LogoProps {
  size?: number;
  className?: string;
}

/**
 * Simple 3-color Hothat (হঠাৎ) brand mark:
 * 1. Emerald (#10B981) — main frame
 * 2. Coral Red (#F43F5E) — live spark dot
 * 3. White (#FFFFFF) — inner geometric video lens / H cut
 */
export function Logo({ size = 36, className = '' }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Hothat Logo"
      className={className}
    >
      <rect width="64" height="64" rx="18" fill="#10B981" />
      <rect x="14" y="20" width="24" height="24" rx="7" fill="#FFFFFF" />
      <path d="M40 28L51 21.5V42.5L40 36V28Z" fill="#FFFFFF" />
      <circle cx="26" cy="32" r="5.5" fill="#F43F5E" />
    </svg>
  );
}
