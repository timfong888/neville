// Local design tokens for the library restyle.
// When the foundation PR (native/src/theme.ts) merges, these should be replaced
// with imports from ../theme and this file deleted.
export const lt = {
  night: '#0e1020',
  nightRaised: '#161a30',
  violet: '#7c5cfc',
  blue: '#60a5fa',
  muted: '#8e9bb5',
  text: '#ffffff',
  border: 'rgba(255,255,255,0.14)',
} as const;

// Cover tile palette — one per slot, chosen by ID hash.
const COVER_PALETTE = [
  '#7c5cfc',
  '#60a5fa',
  '#3b82f6',
  '#8b5cf6',
  '#06b6d4',
  '#a855f7',
] as const;

export function coverColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return COVER_PALETTE[h % COVER_PALETTE.length];
}
