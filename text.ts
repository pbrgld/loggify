/**
 * Text measurement helpers
 * Pure JavaScript implementations without runtime APIs: used on Node.js and in the browser, and as reference for
 * Bun's native functions (Bun.stripANSI, Bun.stringWidth).
 */

// Matches ANSI/VT escape sequences (CSI, OSC, single-character escapes)
const ANSI_SEQUENCE = /[\u001B\u009B](?:\][^\u0007\u001B]*(?:\u0007|\u001B\\)?|[[()#;?]*(?:\d{1,4}(?:;\d{0,4})*)?[\dA-ORZcf-nqry=><~])/g;

/** Removes all ANSI escape sequences from a string */
export function fallbackStripAnsi(str: string): string {
    return str.replace(ANSI_SEQUENCE, '');
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Splits text into graphemes (user-perceived characters, e.g. "👨‍👩‍👧" or "1️⃣" is one grapheme) */
export function graphemes(str: string): string[] {
    const result: string[] = [];
    for (const { segment } of segmenter.segment(str)) result.push(segment);
    return result;
}

// Zero-width graphemes: control characters, combining marks, format characters
const ZERO_WIDTH = /^[\p{Cc}\p{Mn}\p{Me}\p{Cf}]+$/u;
// Emoji rendered as wide: emoji presentation, VS16 (emoji style), keycaps, ZWJ sequences, regional indicator flags
const WIDE_EMOJI = /\p{Emoji_Presentation}|\uFE0F|\u20E3|\u200D|[\u{1F1E6}-\u{1F1FF}]/u;
// East Asian wide and fullwidth characters
const WIDE = /^[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;

/** Visible width of one grapheme (matches Bun.stringWidth) */
function graphemeWidth(grapheme: string): number {
    if (grapheme.length === 1) {
        const code = grapheme.charCodeAt(0);
        if (code >= 0x20 && code < 0x7f) return 1;
    }
    if (ZERO_WIDTH.test(grapheme)) return 0;
    if (WIDE_EMOJI.test(grapheme) || WIDE.test(grapheme)) return 2;
    return 1;
}

/** Visible terminal width of a string, measured per grapheme: ANSI codes count zero, emojis and wide characters two */
export function fallbackStringWidth(str: string): number {
    const plain = fallbackStripAnsi(str);
    // Fast path: printable ASCII only
    if (/^[\x20-\x7e]*$/.test(plain)) return plain.length;
    let width = 0;
    for (const { segment } of segmenter.segment(plain)) width += graphemeWidth(segment);
    return width;
}
