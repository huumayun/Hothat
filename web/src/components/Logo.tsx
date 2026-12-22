interface LogoProps {
  size?: number;
  className?: string;
}

/**
 * Finalized 3-color Hothat (হঠাৎ) brand mark:
 * 1. Emerald Green (#006A4E) — rounded square base
 * 2. Pure White (#FFFFFF) — two overlapping video frames
 * 3. BD Red (#F42A41) — center connection spark dot
 */
export function Logo({ size = 36, className = '' }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Hothat"
      className={className}
    >
      <rect width="40" height="40" rx="11" fill="#006A4E" />
      <rect x="8.5" y="12.5" width="15" height="15" rx="5.5" fill="#FFFFFF" />
      <rect
        x="16.5"
        y="12.5"
        width="15"
        height="15"
        rx="5.5"
        fill="#FFFFFF"
        fillOpacity="0.32"
        stroke="#FFFFFF"
        strokeWidth="1.6"
      />
      <circle cx="20" cy="20" r="3.4" fill="#F42A41" />
    </svg>
  );
}
