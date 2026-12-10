export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" role="img" aria-label="Irodori TTS">
      <path
        fill="#42c8fa"
        d="M234 44 L240 68 V156 A52 52 0 0 1 188 208 H92 L54 244 Q46 248 48 240 L58 207 A52 52 0 0 1 43 201 Z"
      />
      <path
        fill="#f0819a"
        d="M16 68 A52 52 0 0 1 68 16 H188 A52 52 0 0 1 234 44 L44 202 A52 52 0 0 1 16 156 Z"
      />
      <g fill="#fff">
        <rect x="53" y="86" width="22" height="50" rx="11" />
        <rect x="85" y="62" width="22" height="98" rx="11" />
        <rect x="117" y="44" width="22" height="134" rx="11" />
        <rect x="149" y="66" width="22" height="90" rx="11" />
        <rect x="181" y="88" width="22" height="46" rx="11" />
      </g>
    </svg>
  )
}
