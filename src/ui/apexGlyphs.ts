/**
 * Crisp inline SVG Xbox / Razer Kishi V2 controller glyphs (zero external assets).
 */
export function xboxGlyph(key: string): string {
  switch (key) {
    case "A":
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#1fa84f" stroke="#7ff0a4" stroke-width="1.5"/><text x="12" y="16" text-anchor="middle" fill="#fff" font-size="12" font-weight="800" font-family="Arial,sans-serif">A</text></svg>`;
    case "B":
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#d93838" stroke="#ff9494" stroke-width="1.5"/><text x="12" y="16" text-anchor="middle" fill="#fff" font-size="12" font-weight="800" font-family="Arial,sans-serif">B</text></svg>`;
    case "X":
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#2374e1" stroke="#8dc2ff" stroke-width="1.5"/><text x="12" y="16" text-anchor="middle" fill="#fff" font-size="12" font-weight="800" font-family="Arial,sans-serif">X</text></svg>`;
    case "Y":
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#d99a16" stroke="#ffe08a" stroke-width="1.5"/><text x="12" y="16" text-anchor="middle" fill="#14161c" font-size="12" font-weight="800" font-family="Arial,sans-serif">Y</text></svg>`;
    case "LB":
    case "RB":
    case "LT":
    case "RT":
      return `<svg class="apx-glyph apx-glyph-wide" viewBox="0 0 34 22" width="30" height="20" aria-hidden="true"><rect x="1.5" y="2" width="31" height="18" rx="6" fill="#222a38" stroke="#8ea0bc" stroke-width="1.4"/><text x="17" y="15" text-anchor="middle" fill="#eef3fa" font-size="10.5" font-weight="800" font-family="Arial,sans-serif">${key}</text></svg>`;
    case "LBRB":
      return `<svg class="apx-glyph apx-glyph-wide" viewBox="0 0 54 22" width="46" height="20" aria-hidden="true"><rect x="1" y="2" width="24" height="18" rx="5" fill="#222a38" stroke="#8ea0bc" stroke-width="1.3"/><text x="13" y="14.5" text-anchor="middle" fill="#eef3fa" font-size="9.5" font-weight="800" font-family="Arial,sans-serif">LB</text><rect x="29" y="2" width="24" height="18" rx="5" fill="#222a38" stroke="#8ea0bc" stroke-width="1.3"/><text x="41" y="14.5" text-anchor="middle" fill="#eef3fa" font-size="9.5" font-weight="800" font-family="Arial,sans-serif">RB</text></svg>`;
    case "LSTICK":
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#1b2230" stroke="#90a2be" stroke-width="1.5"/><circle cx="12" cy="12" r="6" fill="#2e394e" stroke="#ffd27a" stroke-width="1.2"/><text x="12" y="15.5" text-anchor="middle" fill="#ffd27a" font-size="9.5" font-weight="800" font-family="Arial,sans-serif">L</text></svg>`;
    case "RSTICK":
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#1b2230" stroke="#90a2be" stroke-width="1.5"/><circle cx="12" cy="12" r="6" fill="#2e394e" stroke="#6ee7ff" stroke-width="1.2"/><text x="12" y="15.5" text-anchor="middle" fill="#6ee7ff" font-size="9.5" font-weight="800" font-family="Arial,sans-serif">R</text></svg>`;
    case "START":
    default:
      return `<svg class="apx-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#222a38" stroke="#9fb0c8" stroke-width="1.4"/><line x1="7" y1="9" x2="17" y2="9" stroke="#eef3fa" stroke-width="1.8" stroke-linecap="round"/><line x1="7" y1="12" x2="17" y2="12" stroke="#eef3fa" stroke-width="1.8" stroke-linecap="round"/><line x1="7" y1="15" x2="17" y2="15" stroke="#eef3fa" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  }
}
