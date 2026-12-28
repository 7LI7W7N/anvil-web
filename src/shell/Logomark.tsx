/** Anvil logomark: horn + body, traced from the construction drawing (viewBox 308x145). Fills with currentColor. */
export function Logomark({ className, height = 14 }: { className?: string; height?: number | string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 308 145"
      height={height}
      className={className}
      fill="currentColor"
      shapeRendering="geometricPrecision"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
      style={{ width: "auto" }}
    >
      <path d="M0 0H93V57A105 105 0 0 1 0 0Z" />
      <path d="M100 0H308V7H295L233 65.05A37 37 0 1 0 233 138.95V145H100V136.3A35 35 0 0 0 100 67.7Z" />
    </svg>
  );
}
