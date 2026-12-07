// Quote block layout and animation constants.
// Pure TS — no React Native imports — so web tests can import this too.

/** Fade duration (ms) for the quote cross-fade animation. */
export const FADE_MS = 1200;

/** Line-height used for quoteText. Must match the style in index.tsx. */
export const QUOTE_LINE_HEIGHT = 22;

/** Vertical padding (each side) of the quoteWrap container. Matches space.md = 12. */
export const QUOTE_PADDING_V = 12;

/** Fixed inner content height (3 lines). */
export const QUOTE_BOX_HEIGHT = 3 * QUOTE_LINE_HEIGHT; // 66

/** Total height of the quoteWrap, including vertical padding on both sides. */
export const QUOTE_WRAP_HEIGHT = QUOTE_BOX_HEIGHT + 2 * QUOTE_PADDING_V; // 90
