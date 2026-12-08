/**
 * The decorative layer behind a section.
 *
 * Two blurred colour fields plus one hairline motif that means something for the
 * screen it sits behind: shelves for the library, a route for the learning path,
 * bars for progress, a helix for Learning DNA. Everything here is
 * `aria-hidden`, `pointer-events: none`, sits behind the content and is blurred,
 * so the words of the page never lose contrast.
 */

const MOTIFS = {
  orbit: (
    <>
      <circle cx="100" cy="100" r="74" />
      <circle cx="100" cy="100" r="52" />
      <circle cx="100" cy="100" r="30" />
      <circle cx="174" cy="100" r="4.5" />
      <circle cx="100" cy="48" r="3" />
    </>
  ),
  shelf: (
    <>
      <rect x="28" y="46" width="144" height="26" rx="4" />
      <rect x="28" y="88" width="144" height="26" rx="4" />
      <rect x="28" y="130" width="144" height="26" rx="4" />
      <path d="M52 46v26M92 46v26M132 46v26M64 88v26M112 88v26M48 130v26M104 130v26" />
    </>
  ),
  lines: (
    <>
      <path d="M28 52h144M28 78h116M28 104h134M28 130h96M28 156h120" />
      <circle cx="176" cy="78" r="3" />
    </>
  ),
  nodes: (
    <>
      <circle cx="46" cy="56" r="12" />
      <circle cx="148" cy="46" r="9" />
      <circle cx="112" cy="112" r="14" />
      <circle cx="54" cy="150" r="9" />
      <circle cx="160" cy="152" r="11" />
      <path d="M56 62l48 44M140 52l-22 50M122 122l30 22M104 122l-42 22M58 56l86-6" />
    </>
  ),
  route: (
    <>
      <path d="M34 156c30 0 30-46 60-46s26-46 58-46" strokeDasharray="6 7" />
      <circle cx="34" cy="156" r="7" />
      <circle cx="94" cy="110" r="6" />
      <circle cx="152" cy="64" r="9" />
    </>
  ),
  waves: (
    <>
      <path d="M20 70c18-20 34-20 52 0s34 20 52 0 34-20 56 0" />
      <path d="M20 106c18-20 34-20 52 0s34 20 52 0 34-20 56 0" />
      <path d="M20 142c18-20 34-20 52 0s34 20 52 0 34-20 56 0" />
    </>
  ),
  check: (
    <>
      <rect x="32" y="44" width="18" height="18" rx="4" />
      <path d="M36 53l4 5 7-9" />
      <path d="M62 53h96" />
      <rect x="32" y="88" width="18" height="18" rx="4" />
      <path d="M36 97l4 5 7-9" />
      <path d="M62 97h78" />
      <rect x="32" y="132" width="18" height="18" rx="4" />
      <path d="M62 141h104" />
    </>
  ),
  cards: (
    <>
      <rect x="46" y="40" width="96" height="60" rx="8" transform="rotate(-8 46 40)" />
      <rect x="58" y="76" width="96" height="60" rx="8" transform="rotate(-2 58 76)" />
      <rect x="66" y="112" width="96" height="60" rx="8" transform="rotate(4 66 112)" />
    </>
  ),
  clock: (
    <>
      <circle cx="100" cy="100" r="64" />
      <path d="M100 100V62M100 100l28 20" />
      <path d="M100 36v8M164 100h-8M100 164v-8M36 100h8" />
    </>
  ),
  bars: (
    <>
      <path d="M34 158v-42M66 158v-64M98 158v-88M130 158v-54M162 158v-30" />
      <path d="M22 158h156" />
      <circle cx="98" cy="70" r="5" />
    </>
  ),
  compass: (
    <>
      <circle cx="100" cy="100" r="66" />
      <path d="M100 44l16 56-16-12-16 12z" />
      <path d="M134 134l18 18" />
    </>
  ),
  calendar: (
    <>
      <rect x="34" y="48" width="132" height="112" rx="8" />
      <path d="M34 80h132M66 48V34M134 48V34" />
      <path d="M62 104h16M96 104h16M130 104h16M62 132h16M96 132h16" />
    </>
  ),
  helix: (
    <>
      <path d="M64 34c44 22 44 50 0 72s-44 50 0 72" />
      <path d="M136 34c-44 22-44 50 0 72s44 50 0 72" />
      <path d="M72 58h56M68 88h64M68 124h64M72 154h56" />
    </>
  ),
  gear: (
    <>
      <circle cx="100" cy="100" r="44" strokeDasharray="10 9" />
      <circle cx="100" cy="100" r="22" />
      <path d="M100 40v16M100 144v16M40 100h16M144 100h16" />
    </>
  ),
};

export function SectionAura({ section, className = '' }) {
  const motif = MOTIFS[section?.motif] ?? MOTIFS.orbit;
  return (
    <div
      className={`aura ${className}`.trim()}
      aria-hidden="true"
      style={{ '--aura-h1': section?.hue ?? 222, '--aura-h2': section?.hue2 ?? 268 }}
    >
      <span className="aura__field aura__field--one" />
      <span className="aura__field aura__field--two" />
      <svg className="aura__motif" viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth="1.5">
        {motif}
      </svg>
    </div>
  );
}

export default SectionAura;
