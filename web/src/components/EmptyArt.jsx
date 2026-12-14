/**
 * Illustrations for the empty screens.
 *
 * Each one is drawn for its own page: a scanned document for the summary, a
 * node network for the studio, stepping stones for the path, and so on. They
 * are decorative (aria-hidden), so the heading and the copy carry the meaning.
 * The palette is the page's own accent plus one cool secondary, which keeps the
 * nine screens related without turning them into one repeated card.
 */

/* eslint-disable react/no-unknown-property */

const wrap = (label, children) => (
  <svg
    viewBox="0 0 360 220"
    role="presentation"
    aria-hidden="true"
    focusable="false"
    className="empty-art"
    data-art={label}
  >
    {children}
  </svg>
);

/** My Materials: a small shelf of documents with an upload arrow. */
export function MaterialsArt() {
  return wrap(
    'materials',
    <>
      <defs>
        <linearGradient id="mat-sheet" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#BAE6FD" stopOpacity="0.95" />
          <stop offset="1" stopColor="#0EA5E9" stopOpacity="0.5" />
        </linearGradient>
        <radialGradient id="mat-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#0EA5E9" stopOpacity="0.4" />
          <stop offset="1" stopColor="#0EA5E9" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="180" cy="112" r="98" fill="url(#mat-glow)" />

      {/* Two sheets behind, so the shelf reads as a stack of paper. */}
      <g opacity="0.55">
        <path d="M112 96 178 118 148 156 82 134Z" fill="url(#mat-sheet)" />
        <path d="M104 84 170 106 140 144 74 122Z" fill="url(#mat-sheet)" />
      </g>

      <g className="art-bob">
        <path d="M128 58 200 82 168 132 96 108Z" fill="url(#mat-sheet)" />
        <path d="M128 58 200 82 168 132 96 108Z" fill="none" stroke="#E0F2FE" strokeOpacity="0.5" />
        <g stroke="#0C4A6E" strokeOpacity="0.4" strokeWidth="2.4" strokeLinecap="round">
          <path d="M128 76 176 92" />
          <path d="M122 86 186 107" />
          <path d="M116 96 158 110" />
        </g>
      </g>

      {/* Upload arrow, drawn as a small glass badge. */}
      <g className="art-bob art-bob--slow">
        <circle cx="248" cy="74" r="24" fill="#0284C7" fillOpacity="0.22" stroke="#7DD3FC" strokeOpacity="0.55" />
        <path d="M248 86V62" stroke="#E0F2FE" strokeWidth="3.2" strokeLinecap="round" />
        <path d="m238 71 10-10 10 10" fill="none" stroke="#E0F2FE" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      {/* Format chips, the honest set the page accepts. */}
      <g className="art-bob" opacity="0.95">
        <rect x="210" y="118" width="34" height="17" rx="6" fill="#0C4A6E" fillOpacity="0.65" stroke="#7DD3FC" strokeOpacity="0.45" />
        <text x="218" y="130" fill="#BAE6FD" fontSize="9" fontFamily="var(--font-ui)">PDF</text>
        <rect x="250" y="132" width="42" height="17" rx="6" fill="#0C4A6E" fillOpacity="0.65" stroke="#7DD3FC" strokeOpacity="0.45" />
        <text x="256" y="144" fill="#BAE6FD" fontSize="9" fontFamily="var(--font-ui)">DOCX</text>
        <rect x="222" y="152" width="30" height="17" rx="6" fill="#0C4A6E" fillOpacity="0.65" stroke="#7DD3FC" strokeOpacity="0.45" />
        <text x="229" y="164" fill="#BAE6FD" fontSize="9" fontFamily="var(--font-ui)">OCR</text>
      </g>

      <g fill="#7DD3FC" fillOpacity="0.85">
        <circle cx="84" cy="70" r="2" />
        <circle cx="150" cy="176" r="2.2" />
        <circle cx="300" cy="96" r="1.8" />
      </g>
    </>
  );
}

/** Practice: a marked quiz sheet with a score badge. */
export function PracticeArt() {
  return wrap(
    'practice',
    <>
      <defs>
        <radialGradient id="prac-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#F97316" stopOpacity="0.38" />
          <stop offset="1" stopColor="#F97316" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="prac-sheet" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FED7AA" stopOpacity="0.95" />
          <stop offset="1" stopColor="#F97316" stopOpacity="0.45" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="112" r="100" fill="url(#prac-glow)" />

      <g className="art-bob">
        <rect x="104" y="48" width="152" height="126" rx="14" fill="#431407" fillOpacity="0.5" stroke="#FDBA74" strokeOpacity="0.4" />
        <rect x="104" y="48" width="152" height="26" rx="14" fill="#9A3412" fillOpacity="0.5" />
        <g stroke="#FFEDD5" strokeOpacity="0.6" strokeWidth="2.6" strokeLinecap="round">
          <path d="M122 92h74" />
          <path d="M122 106h52" />
        </g>
        <g stroke="#FDBA74" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round">
          <rect x="122" y="120" width="104" height="16" rx="6" fill="#7C2D12" fillOpacity="0.35" />
          <rect x="122" y="142" width="104" height="16" rx="6" fill="#7C2D12" fillOpacity="0.35" />
        </g>
        <path d="m130 126 4 4 7-8" fill="none" stroke="#6EE7B7" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="m130 148 4 4 7-8" fill="none" stroke="#FDBA74" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      <g className="art-bob art-bob--slow">
        <circle cx="262" cy="62" r="26" fill="#F97316" fillOpacity="0.85" stroke="#FFEDD5" strokeOpacity="0.6" />
        <text x="262" y="69" fill="#FFF7ED" fontSize="15" fontFamily="var(--font-ui)" fontWeight="600" textAnchor="middle">
          3/3
        </text>
      </g>

      <g className="art-bob" opacity="0.9">
        <rect x="56" y="128" width="12" height="26" rx="4" fill="#FDBA74" fillOpacity="0.7" />
        <rect x="74" y="114" width="12" height="40" rx="4" fill="#FDBA74" fillOpacity="0.55" />
        <rect x="92" y="140" width="12" height="14" rx="4" fill="#FDBA74" fillOpacity="0.4" />
      </g>

      <g fill="#FDBA74" fillOpacity="0.85">
        <circle cx="286" cy="130" r="2" />
        <circle cx="150" cy="190" r="2" />
      </g>
    </>
  );
}

/** Study summary: an isometric document being scanned, with a finding badge. */
export function SummaryArt() {
  return wrap(
    'summary',
    <>
      <defs>
        <linearGradient id="sum-doc" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FDE68A" stopOpacity="0.95" />
          <stop offset="1" stopColor="#F59E0B" stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id="sum-back" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F59E0B" stopOpacity="0.28" />
          <stop offset="1" stopColor="#6366F1" stopOpacity="0.18" />
        </linearGradient>
        <radialGradient id="sum-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#F59E0B" stopOpacity="0.42" />
          <stop offset="1" stopColor="#F59E0B" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="180" cy="108" r="98" fill="url(#sum-glow)" />

      {/* Two sheets behind, so the stack reads as paper, not a flat tile. */}
      <g opacity="0.7">
        <path d="M118 62 214 92 180 138 84 108Z" fill="url(#sum-back)" />
        <path d="M126 52 222 82 188 128 92 98Z" fill="url(#sum-back)" />
      </g>

      <g className="art-bob">
        <path d="M134 44 230 74 196 120 100 90Z" fill="url(#sum-doc)" />
        <path d="M134 44 230 74 196 120 100 90Z" fill="none" stroke="#FCD34D" strokeOpacity="0.55" />
        <g stroke="#78350F" strokeOpacity="0.4" strokeLinecap="round" strokeWidth="2.4">
          <path d="M138 64 190 80" />
          <path d="M132 74 205 96" />
          <path d="M126 84 186 101" />
          <path d="M120 94 160 107" />
        </g>
      </g>

      {/* Lens scanning the page. */}
      <g className="art-bob art-bob--slow">
        <circle cx="214" cy="104" r="30" fill="#0B0F19" fillOpacity="0.28" />
        <circle cx="214" cy="104" r="30" fill="none" stroke="#FBBF24" strokeOpacity="0.9" strokeWidth="3" />
        <circle cx="214" cy="104" r="21" fill="#F59E0B" fillOpacity="0.14" />
        <path d="m236 126 20 20" stroke="#FBBF24" strokeWidth="6" strokeLinecap="round" />
      </g>

      {/* The finding, as a small glowing bulb. */}
      <g className="art-bob">
        <circle cx="268" cy="58" r="19" fill="#F59E0B" fillOpacity="0.18" stroke="#FBBF24" strokeOpacity="0.5" />
        <path
          d="M268 48c-4 0-7 3-7 7 0 3 1 4 2 6h10c1-2 2-3 2-6 0-4-3-7-7-7Z"
          fill="#FDE68A"
        />
        <path d="M265 63h6" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" />
      </g>

      <g fill="#FCD34D" fillOpacity="0.85">
        <circle cx="96" cy="142" r="2.4" />
        <circle cx="262" cy="146" r="2" />
        <circle cx="86" cy="60" r="1.8" />
      </g>
    </>
  );
}

/** Visual studio: connected nodes over a small table and a flow of steps. */
export function StudioArt() {
  return wrap(
    'studio',
    <>
      <defs>
        <radialGradient id="stu-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#8B5CF6" stopOpacity="0.45" />
          <stop offset="1" stopColor="#8B5CF6" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="stu-node" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#C4B5FD" />
          <stop offset="1" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="110" r="100" fill="url(#stu-glow)" />

      <g stroke="#A78BFA" strokeOpacity="0.55" strokeWidth="1.6">
        <path d="M180 106 128 72" />
        <path d="M180 106 236 70" />
        <path d="M180 106 244 142" />
        <path d="M180 106 118 146" />
        <path d="M128 72 76 96" />
        <path d="M236 70 296 96" />
      </g>

      <g className="art-bob">
        <circle cx="180" cy="106" r="17" fill="url(#stu-node)" />
        <circle cx="180" cy="106" r="26" fill="none" stroke="#C4B5FD" strokeOpacity="0.4" />
        <circle cx="128" cy="72" r="10" fill="#22D3EE" />
        <circle cx="236" cy="70" r="8" fill="#A78BFA" />
        <circle cx="244" cy="142" r="9" fill="#22D3EE" fillOpacity="0.85" />
        <circle cx="118" cy="146" r="7" fill="#C4B5FD" />
        <circle cx="76" cy="96" r="5" fill="#67E8F9" fillOpacity="0.9" />
        <circle cx="296" cy="96" r="4.5" fill="#C4B5FD" fillOpacity="0.8" />
      </g>

      {/* A small comparison grid, so the studio reads as more than a mind map. */}
      <g opacity="0.85">
        <rect x="66" y="136" width="62" height="46" rx="7" fill="#1E1B4B" fillOpacity="0.55" stroke="#A78BFA" strokeOpacity="0.35" />
        <g stroke="#C4B5FD" strokeOpacity="0.4">
          <path d="M66 150h62M66 165h62M87 136v46M108 136v46" />
        </g>
      </g>

      <g className="art-bob art-bob--slow" opacity="0.9">
        <rect x="242" y="30" width="58" height="20" rx="6" fill="#312E81" fillOpacity="0.7" stroke="#A78BFA" strokeOpacity="0.5" />
        <rect x="252" y="12" width="46" height="14" rx="5" fill="#4C1D95" fillOpacity="0.6" stroke="#A78BFA" strokeOpacity="0.4" />
        <path d="M300 40v14h-14" fill="none" stroke="#67E8F9" strokeOpacity="0.8" strokeWidth="1.6" />
      </g>
    </>
  );
}

/**
 * Learning path: an isometric road that climbs from a first platform to a star.
 *
 * The road has seven points, in this order: step 1, a point with the open book,
 * a point with the clock, step 2, step 3, a point with the compass, step 4 with
 * the star inside it. The first and the last point are larger, because the
 * journey starts and ends there. The four step labels are placed by the page
 * next to their own point, so the drawing keeps its corners and middle free.
 */
export function PathArt() {
  return (
    <svg
      viewBox="0 0 520 300"
      role="presentation"
      aria-hidden="true"
      focusable="false"
      className="empty-art"
      data-art="path"
    >
      <defs>
        <radialGradient id="path-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#10B981" stopOpacity="0.3" />
          <stop offset="1" stopColor="#10B981" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="path-road" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#34D399" stopOpacity="0.5" />
          <stop offset="1" stopColor="#A7F3D0" stopOpacity="0.32" />
        </linearGradient>
        <radialGradient id="path-pad" cx="50%" cy="35%" r="65%">
          <stop offset="0" stopColor="#D1FAE5" stopOpacity="0.95" />
          <stop offset="1" stopColor="#059669" stopOpacity="0.55" />
        </radialGradient>
        <radialGradient id="path-star" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ECFDF5" />
          <stop offset="1" stopColor="#34D399" />
        </radialGradient>
      </defs>

      <circle cx="270" cy="150" r="160" fill="url(#path-glow)" />

      {/* The faint trail the road follows. */}
      <path
        d="M56 276S120 230 166 230 214 262 238 262 276 208 296 208 338 240 362 240 400 192 420 190 458 140 466 100"
        fill="none"
        stroke="#6EE7B7"
        strokeOpacity="0.3"
        strokeWidth="2"
        strokeDasharray="4 9"
        strokeLinecap="round"
      />

      {/* The road itself: a wide glass ribbon with a dashed centre line. */}
      <g className="art-bob">
        <path
          d="M72 246S120 230 166 230 214 262 238 262 276 208 296 208 338 240 362 240 400 192 420 190 458 140 466 100"
          fill="none"
          stroke="url(#path-road)"
          strokeWidth="26"
          strokeLinecap="round"
        />
        <path
          d="M72 246S120 230 166 230 214 262 238 262 276 208 296 208 338 240 362 240 400 192 420 190 458 140 466 100"
          fill="none"
          stroke="#ECFDF5"
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeDasharray="7 11"
          strokeLinecap="round"
        />
      </g>

      {/* Seven points on the road. The first and the last are larger: the
          journey starts and ends there. */}
      {[
        [72, 246, 32],
        [166, 230, 21],
        [238, 262, 18],
        [296, 208, 25],
        [362, 240, 25],
        [420, 190, 19],
        [466, 100, 33],
      ].map(([cx, cy, rx]) => (
        <g key={`${cx}-${cy}`}>
          <ellipse cx={cx} cy={cy + 6} rx={rx + 6} ry={(rx + 6) / 3} fill="#10B981" fillOpacity="0.12" />
          <ellipse cx={cx} cy={cy} rx={rx} ry={rx / 3} fill="url(#path-pad)" stroke="#A7F3D0" strokeOpacity="0.5" />
          <ellipse cx={cx} cy={cy - 2} rx={rx / 2.2} ry={rx / 7} fill="#ECFDF5" fillOpacity="0.75" />
        </g>
      ))}

      {/* Flags on the start of step 1 and on step 2. */}
      {[
        [72, 246],
        [296, 208],
      ].map(([cx, cy]) => (
        <g key={`flag-${cx}`} className="art-bob art-bob--slow">
          <path d={`M${cx} ${cy - 4}v-34`} stroke="#A7F3D0" strokeWidth="2.4" strokeLinecap="round" />
          <path d={`M${cx} ${cy - 38}h26l-7 9 7 9h-26Z`} fill="#34D399" fillOpacity="0.9" />
        </g>
      ))}

      {/* The goal: the star sits inside the last point. */}
      <g className="art-bob">
        <circle cx="466" cy="88" r="30" fill="#34D399" fillOpacity="0.18" />
        <path
          d="m466 64 7.2 14.7 16.2 2.4-11.7 11.4 2.7 16.1-14.4-7.6-14.4 7.6 2.7-16.1-11.7-11.4 16.2-2.4Z"
          fill="url(#path-star)"
        />
      </g>

      {/* An open book beside the second point. The placement sits on the outer
          group: a CSS float animation on the same element would replace it. */}
      <g transform="translate(150 190) scale(1.05) translate(-150 -131)">
        <g className="art-bob art-bob--slow" opacity="0.95">
        <path d="M150 118c-14-8-26-10-38-8v34c12-2 24 0 38 8Z" fill="#A7F3D0" fillOpacity="0.55" stroke="#ECFDF5" strokeOpacity="0.5" />
        <path d="M150 118c14-8 26-10 38-8v34c-12-2-24 0-38 8Z" fill="#6EE7B7" fillOpacity="0.45" stroke="#ECFDF5" strokeOpacity="0.5" />
        <path d="M150 118v34" stroke="#ECFDF5" strokeOpacity="0.6" strokeWidth="1.6" />
        <g stroke="#065F46" strokeOpacity="0.35" strokeWidth="1.6" strokeLinecap="round">
          <path d="M122 122h18M122 130h18M122 138h14" />
          <path d="M160 122h18M160 130h18M160 138h14" />
          </g>
        </g>
      </g>

      {/* A compass beside the sixth point, and a clock ring beside the third. */}
      <g transform="translate(158 -28)">
        <g className="art-bob" opacity="0.9">
          <circle cx="330" cy="248" r="24" fill="#34D399" fillOpacity="0.2" stroke="#A7F3D0" strokeOpacity="0.55" />
          <circle cx="330" cy="248" r="18" fill="none" stroke="#6EE7B7" strokeOpacity="0.35" />
          <path d="m330 236 6 12-6 12-6-12Z" fill="#ECFDF5" fillOpacity="0.85" />
        </g>
      </g>
      <g fill="none" strokeLinecap="round" transform="translate(-40 8)">
        <circle cx="232" cy="272" r="14" stroke="#34D399" strokeOpacity="0.25" strokeWidth="4" />
        <circle cx="232" cy="272" r="14" stroke="#6EE7B7" strokeOpacity="0.7" strokeWidth="4" strokeDasharray="60 88" transform="rotate(-90 232 272)" />
      </g>

      {/* Short connectors from each step label to its own point. */}
      <g stroke="#6EE7B7" strokeOpacity="0.45" strokeWidth="1.4" fill="none">
        <path d="M56 228 30 162" />
        <path d="M296 180v-32" />
        <path d="M374 252 392 274" />
        <path d="M478 74 492 46" />
      </g>

      <g fill="#A7F3D0" fillOpacity="0.8">
        <circle cx="70" cy="286" r="2" />
        <circle cx="356" cy="196" r="2.2" />
        <circle cx="196" cy="60" r="1.8" />
      </g>
    </svg>
  );
}

/** Flashcards: two tilted cards around one glowing card. */
export function FlashArt() {
  return wrap(
    'flashcards',
    <>
      <defs>
        <radialGradient id="fc-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#C026D3" stopOpacity="0.42" />
          <stop offset="1" stopColor="#C026D3" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fc-card" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F5D0FE" stopOpacity="0.95" />
          <stop offset="1" stopColor="#C026D3" stopOpacity="0.5" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="110" r="100" fill="url(#fc-glow)" />

      <g className="art-bob art-bob--slow" transform="rotate(-12 108 118)">
        <rect x="62" y="76" width="96" height="74" rx="12" fill="#3B0764" fillOpacity="0.7" stroke="#E879F9" strokeOpacity="0.45" />
        <text x="76" y="100" fill="#E879F9" fontSize="11" fontFamily="var(--font-ui)" letterSpacing="1.6">Q</text>
        <g stroke="#F0ABFC" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round">
          <path d="M76 112h62" />
          <path d="M76 124h44" />
        </g>
        <g fill="#F0ABFC" fillOpacity="0.8">
          <circle cx="82" cy="140" r="2.4" />
          <circle cx="92" cy="140" r="2.4" />
          <circle cx="102" cy="140" r="2.4" />
        </g>
      </g>

      <g className="art-bob art-bob--slow" transform="rotate(11 254 120)">
        <rect x="198" y="74" width="98" height="78" rx="12" fill="#4A044E" fillOpacity="0.7" stroke="#F0ABFC" strokeOpacity="0.55" />
        <circle cx="228" cy="102" r="11" fill="#A855F7" fillOpacity="0.35" stroke="#F0ABFC" strokeOpacity="0.7" />
        <path d="m223 102 4 4 7-8" fill="none" stroke="#F5D0FE" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <g stroke="#F0ABFC" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round">
          <path d="M212 126h64" />
          <path d="M212 138h40" />
        </g>
      </g>

      <g className="art-bob">
        <rect x="150" y="72" width="62" height="82" rx="12" fill="url(#fc-card)" />
        <rect x="150" y="72" width="62" height="82" rx="12" fill="none" stroke="#FDF4FF" strokeOpacity="0.5" />
        <g stroke="#701A75" strokeOpacity="0.5" strokeWidth="3" strokeLinecap="round">
          <path d="M164 98h34" />
          <path d="M164 112h22" />
        </g>
        <path d="m166 136 8 8 15-17" fill="none" stroke="#701A75" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

/** Due for review: two review cards with a pass badge. */
export function ReviewArt() {
  return wrap(
    'review',
    <>
      <defs>
        <radialGradient id="rev-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#F59E0B" stopOpacity="0.38" />
          <stop offset="1" stopColor="#F59E0B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rev-card" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FDE68A" stopOpacity="0.92" />
          <stop offset="1" stopColor="#D97706" stopOpacity="0.5" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="112" r="98" fill="url(#rev-glow)" />

      <g className="art-bob art-bob--slow" transform="rotate(-7 160 120)">
        <rect x="96" y="62" width="128" height="96" rx="14" fill="#3F2A07" fillOpacity="0.55" stroke="#FBBF24" strokeOpacity="0.35" />
        <g stroke="#FCD34D" strokeOpacity="0.5" strokeWidth="3" strokeLinecap="round">
          <path d="M114 88h92" />
          <path d="M114 104h64" />
          <path d="M114 120h78" />
        </g>
      </g>

      <g className="art-bob" transform="rotate(6 210 126)">
        <rect x="142" y="74" width="130" height="98" rx="14" fill="url(#rev-card)" />
        <rect x="142" y="74" width="130" height="98" rx="14" fill="none" stroke="#FEF3C7" strokeOpacity="0.45" />
        <g stroke="#78350F" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round">
          <path d="M160 100h88" />
          <path d="M160 116h60" />
          <path d="M160 132h74" />
        </g>
      </g>

      <g className="art-bob">
        <circle cx="258" cy="74" r="17" fill="#F59E0B" />
        <circle cx="258" cy="74" r="23" fill="none" stroke="#FBBF24" strokeOpacity="0.45" />
        <path d="m251 74 5 5 9-11" fill="none" stroke="#FFFBEB" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

/** Progress: bars, a rising line and a gauge. */
export function ProgressArt() {
  return wrap(
    'progress',
    <>
      <defs>
        <radialGradient id="prg-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#06B6D4" stopOpacity="0.4" />
          <stop offset="1" stopColor="#06B6D4" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="prg-bar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#67E8F9" stopOpacity="0.95" />
          <stop offset="1" stopColor="#0891B2" stopOpacity="0.4" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="112" r="100" fill="url(#prg-glow)" />

      <g className="art-bob">
        <rect x="82" y="140" width="20" height="34" rx="5" fill="url(#prg-bar)" opacity="0.7" />
        <rect x="110" y="126" width="20" height="48" rx="5" fill="url(#prg-bar)" opacity="0.8" />
        <rect x="138" y="108" width="20" height="66" rx="5" fill="url(#prg-bar)" opacity="0.9" />
        <rect x="166" y="86" width="20" height="88" rx="5" fill="url(#prg-bar)" />
        <rect x="194" y="120" width="20" height="54" rx="5" fill="url(#prg-bar)" opacity="0.75" />
      </g>

      <path
        d="M84 152 118 132 148 116 182 92 224 104 272 66"
        fill="none"
        stroke="#34D399"
        strokeOpacity="0.85"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path d="m262 62 12 2-5 11" fill="none" stroke="#34D399" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />

      <g className="art-bob art-bob--slow">
        <circle cx="270" cy="120" r="24" fill="none" stroke="#22D3EE" strokeOpacity="0.3" strokeWidth="6" />
        <circle
          cx="270"
          cy="120"
          r="24"
          fill="none"
          stroke="#67E8F9"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray="106 151"
          transform="rotate(-90 270 120)"
        />
      </g>

      <g fill="#67E8F9" fillOpacity="0.85">
        <circle cx="96" cy="76" r="2" />
        <circle cx="248" cy="166" r="2.2" />
      </g>
    </>
  );
}

/** Exam coach: a book, a marked sheet and small bars. */
export function CoachArt() {
  return wrap(
    'coach',
    <>
      <defs>
        <radialGradient id="coach-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#6366F1" stopOpacity="0.42" />
          <stop offset="1" stopColor="#6366F1" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="coach-book" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#C7D2FE" stopOpacity="0.95" />
          <stop offset="1" stopColor="#6366F1" stopOpacity="0.5" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="112" r="100" fill="url(#coach-glow)" />

      <g className="art-bob">
        <path d="M92 156c0-8 6-12 16-12h64v-58l-80 14Z" fill="url(#coach-book)" opacity="0.85" />
        <path d="M268 156c0-8-6-12-16-12h-64v-58l80 14Z" fill="url(#coach-book)" opacity="0.85" />
        <path d="M172 86h16v70h-16Z" fill="#312E81" fillOpacity="0.6" />
      </g>

      <g className="art-bob art-bob--slow">
        <rect x="212" y="58" width="82" height="60" rx="8" fill="#1E1B4B" fillOpacity="0.75" stroke="#818CF8" strokeOpacity="0.45" />
        <text x="224" y="84" fill="#C7D2FE" fontSize="12" fontFamily="var(--font-ui)" letterSpacing="1.2">AI EXAM</text>
        <g stroke="#818CF8" strokeOpacity="0.5" strokeWidth="2.4" strokeLinecap="round">
          <path d="M224 96h40" />
          <path d="M224 106h26" />
        </g>
        <path d="m270 92 3 3 6-7" fill="none" stroke="#34D399" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      <g className="art-bob" opacity="0.9">
        <rect x="60" y="96" width="12" height="28" rx="4" fill="#818CF8" fillOpacity="0.7" />
        <rect x="78" y="84" width="12" height="40" rx="4" fill="#A5B4FC" fillOpacity="0.8" />
        <rect x="96" y="104" width="12" height="20" rx="4" fill="#818CF8" fillOpacity="0.6" />
      </g>

      <g fill="#A5B4FC" fillOpacity="0.85">
        <circle cx="286" cy="146" r="2" />
        <circle cx="132" cy="52" r="1.8" />
      </g>
    </>
  );
}

/** Study plan: a calendar of checked days joined to a checklist. */
export function PlanArt() {
  return wrap(
    'plan',
    <>
      <defs>
        <radialGradient id="plan-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#10B981" stopOpacity="0.4" />
          <stop offset="1" stopColor="#10B981" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="plan-sheet" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#A7F3D0" stopOpacity="0.95" />
          <stop offset="1" stopColor="#059669" stopOpacity="0.5" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="112" r="100" fill="url(#plan-glow)" />

      <g className="art-bob">
        <rect x="74" y="60" width="146" height="112" rx="12" fill="#064E3B" fillOpacity="0.6" stroke="#34D399" strokeOpacity="0.4" />
        <rect x="74" y="60" width="146" height="24" rx="12" fill="#047857" fillOpacity="0.7" />
        <g stroke="#6EE7B7" strokeOpacity="0.3">
          <path d="M74 108h146M74 136h146M110 84v88M147 84v88M184 84v88" />
        </g>
        <g className="art-check" fill="none" stroke="#A7F3D0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m88 96 4 4 7-8" />
          <path d="m126 96 4 4 7-8" />
          <path d="m88 124 4 4 7-8" />
          <path d="m163 124 4 4 7-8" />
          <path d="m126 152 4 4 7-8" />
        </g>
      </g>

      <path d="M218 106c24 0 30 18 46 18" fill="none" stroke="#34D399" strokeOpacity="0.45" strokeDasharray="4 6" strokeWidth="2" />

      <g className="art-bob art-bob--slow">
        <rect x="256" y="94" width="66" height="66" rx="10" fill="#065F46" fillOpacity="0.72" stroke="#6EE7B7" strokeOpacity="0.45" />
        <g stroke="#A7F3D0" strokeOpacity="0.6" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="m268 114 4 4 7-8" />
          <path d="m268 132 4 4 7-8" />
          <path d="m268 150 4 4 7-8" />
        </g>
        <g stroke="#A7F3D0" strokeOpacity="0.4" strokeWidth="2" strokeLinecap="round">
          <path d="M286 118h26" />
          <path d="M286 136h20" />
          <path d="M286 154h24" />
        </g>
      </g>
    </>
  );
}

/** Learning DNA: a double helix with base-pair rungs. */
export function DnaArt() {
  return wrap(
    'dna',
    <>
      <defs>
        <radialGradient id="dna-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#A855F7" stopOpacity="0.42" />
          <stop offset="1" stopColor="#A855F7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="dna-a" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#C026D3" stopOpacity="0.35" />
          <stop offset="1" stopColor="#A855F7" />
        </linearGradient>
        <linearGradient id="dna-b" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#22D3EE" stopOpacity="0.9" />
          <stop offset="1" stopColor="#EC4899" stopOpacity="0.75" />
        </linearGradient>
      </defs>

      <circle cx="180" cy="110" r="100" fill="url(#dna-glow)" />

      <path
        d="M84 54c56 24 56 48 0 72s-56 48 0 72"
        fill="none"
        stroke="url(#dna-a)"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path
        d="M84 54c56 24 56 48 0 72s-56 48 0 72"
        fill="none"
        stroke="url(#dna-b)"
        strokeWidth="6"
        strokeLinecap="round"
        transform="translate(128 0)"
      />

      <g stroke="#E9D5FF" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round" className="art-bob">
        <path d="M104 68h64" />
        <path d="M120 90h92" />
        <path d="M108 112h72" />
        <path d="M126 134h96" />
        <path d="M110 156h64" />
      </g>

      <g className="art-bob">
        <circle cx="168" cy="90" r="4" fill="#F0ABFC" />
        <circle cx="222" cy="134" r="4" fill="#67E8F9" />
        <circle cx="180" cy="112" r="3.4" fill="#F9A8D4" />
      </g>

      <g className="art-bob art-bob--slow">
        <circle cx="264" cy="74" r="18" fill="#4C1D95" fillOpacity="0.7" stroke="#E879F9" strokeOpacity="0.5" />
        <path d="M264 66v10m0 6v.5" stroke="#F5D0FE" strokeWidth="2.4" strokeLinecap="round" />
      </g>

      <g fill="#E879F9" fillOpacity="0.9">
        <circle cx="292" cy="140" r="2" />
        <circle cx="70" cy="120" r="2" />
        <circle cx="150" cy="188" r="1.8" />
      </g>
    </>
  );
}

/** Compact centre mark for the progress screen, where the charts flank it. */
export function ProgressBadge() {
  return (
    <svg viewBox="0 0 120 120" role="presentation" aria-hidden="true" focusable="false" className="empty-mark">
      <circle cx="60" cy="60" r="44" fill="#06B6D4" fillOpacity="0.08" />
      <circle cx="60" cy="60" r="38" fill="none" stroke="#22D3EE" strokeOpacity="0.55" strokeWidth="2" />
      <circle cx="60" cy="60" r="30" fill="#0B0F19" fillOpacity="0.35" stroke="#67E8F9" strokeOpacity="0.25" />
      <g stroke="#67E8F9" strokeWidth="3.4" strokeLinecap="round">
        <path d="M46 70v-10" />
        <path d="M56 70V50" />
        <path d="M66 70V58" />
        <path d="M76 70V44" />
      </g>
      <circle cx="88" cy="34" r="5" fill="#34D399" />
    </svg>
  );
}

/** Small chart that sits left of the progress hero. */
export function ProgressBarsAside() {
  return (
    <svg viewBox="0 0 160 150" role="presentation" aria-hidden="true" focusable="false">
      <g opacity="0.5">
        <rect x="14" y="86" width="16" height="40" rx="4" fill="#22D3EE" />
        <rect x="40" y="70" width="16" height="56" rx="4" fill="#22D3EE" />
        <rect x="66" y="50" width="16" height="76" rx="4" fill="#67E8F9" />
        <rect x="92" y="30" width="16" height="96" rx="4" fill="#A5F3FC" />
      </g>
      <path d="M18 74 46 58 74 40 104 18" fill="none" stroke="#34D399" strokeOpacity="0.7" strokeWidth="2" strokeLinecap="round" />
      <path d="m96 16 10 2-4 9" fill="none" stroke="#34D399" strokeOpacity="0.7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="120" cy="104" r="16" fill="none" stroke="#0E7490" strokeWidth="5" opacity="0.5" />
      <circle cx="120" cy="104" r="16" fill="none" stroke="#22D3EE" strokeWidth="5" strokeLinecap="round" strokeDasharray="70 101" transform="rotate(-90 120 104)" />
    </svg>
  );
}

/** Small chart that sits right of the progress hero. */
export function ProgressTrendAside() {
  return (
    <svg viewBox="0 0 160 150" role="presentation" aria-hidden="true" focusable="false">
      <rect x="8" y="26" width="144" height="96" rx="12" fill="#0E7490" fillOpacity="0.16" stroke="#22D3EE" strokeOpacity="0.3" />
      <path d="M26 96 54 78 78 86 106 56 134 44" fill="none" stroke="#67E8F9" strokeOpacity="0.85" strokeWidth="2.4" strokeLinecap="round" />
      <g fill="#A5F3FC" fillOpacity="0.9">
        <circle cx="26" cy="96" r="3" />
        <circle cx="78" cy="86" r="3" />
        <circle cx="134" cy="44" r="3" />
      </g>
      <rect x="26" y="58" width="52" height="18" rx="9" fill="#34D399" fillOpacity="0.18" stroke="#34D399" strokeOpacity="0.4" />
      <text x="36" y="70" fill="#6EE7B7" fontSize="10" fontFamily="var(--font-ui)">
        82%
      </text>
      <g fill="#22D3EE" fillOpacity="0.55">
        <rect x="30" y="106" width="10" height="8" rx="2" />
        <rect x="46" y="102" width="10" height="12" rx="2" />
        <rect x="62" y="98" width="10" height="16" rx="2" />
        <rect x="78" y="94" width="10" height="20" rx="2" />
      </g>
    </svg>
  );
}

export default {
  MaterialsArt,
  PracticeArt,
  SummaryArt,
  StudioArt,
  PathArt,
  FlashArt,
  ReviewArt,
  ProgressArt,
  CoachArt,
  PlanArt,
  DnaArt,
  ProgressBarsAside,
  ProgressTrendAside,
  ProgressBadge,
};
