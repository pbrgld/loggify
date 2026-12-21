/**
 * Browser console formatting
 * Converts Loggify output (text with ANSI SGR codes, optionally native objects) into console arguments: a format string
 * with %c (CSS) and %s / %o placeholders, followed by the values.
 * Security: logged text is never part of the format string, it is always passed as a %s value, so "%c", "%s" or "%o"
 * in a message cannot style, hide or forge output. CSS is only built from the fixed palette below and from numbers,
 * never from logged text: no url(), no external requests from the console.
 */
import type { OutputPart } from './sink.js';

/**
 * Colors of the 16 ANSI colors, readable on the light and the dark DevTools theme. White and bright white use the
 * default text color of the theme (they would be invisible on a light background).
 */
const PALETTE: ReadonlyArray<string | undefined> = [
    '#6e7681', '#e5534b', '#2ea043', '#c69026', '#4184e4', '#b259d0', '#1b9fb5', undefined,
    '#8b949e', '#f47067', '#3fb950', '#d9a13b', '#5ea2f7', '#d371e6', '#2fb8cc', undefined,
];
/** Text color of inverted text without background color, background of inverted text without color */
const INVERSE_TEXT = '#1e1e1e';
const INVERSE_BACKGROUND = '#9e9e9e';
const DIM_TEXT = '#8b949e';

/** xterm 256 color palette */
function color256(n: number): string | undefined {
    if (n < 16) return PALETTE[n];
    if (n < 232) {
        const steps = [0, 95, 135, 175, 215, 255];
        const i = n - 16;
        return `rgb(${steps[Math.floor(i / 36)]},${steps[Math.floor(i / 6) % 6]},${steps[i % 6]})`;
    }
    if (n < 256) {
        const gray = 8 + (n - 232) * 10;
        return `rgb(${gray},${gray},${gray})`;
    }
    return undefined;
}

const byte = (n: number | undefined) => Math.min(255, Math.max(0, n ?? 0));

interface Style {
    fg: string | undefined;
    bg: string | undefined;
    bold: boolean;
    dim: boolean;
    italic: boolean;
    underline: boolean;
    inverse: boolean;
    hidden: boolean;
    strike: boolean;
}

const plainStyle = (): Style => ({ fg: undefined, bg: undefined, bold: false, dim: false, italic: false, underline: false, inverse: false, hidden: false, strike: false });

/** Applies the parameters of one SGR sequence, e.g. "1;38;5;208" */
function applySgr(style: Style, parameters: string): void {
    const codes = (parameters || '0').split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
        const code = codes[i]!;
        if (code === 0) Object.assign(style, plainStyle());
        else if (code === 1) style.bold = true;
        else if (code === 2) style.dim = true;
        else if (code === 3) style.italic = true;
        else if (code === 4) style.underline = true;
        else if (code === 7) style.inverse = true;
        else if (code === 8) style.hidden = true;
        else if (code === 9) style.strike = true;
        else if (code === 22) style.bold = style.dim = false;
        else if (code === 23) style.italic = false;
        else if (code === 24) style.underline = false;
        else if (code === 27) style.inverse = false;
        else if (code === 28) style.hidden = false;
        else if (code === 29) style.strike = false;
        else if (code >= 30 && code <= 37) style.fg = PALETTE[code - 30];
        else if (code >= 90 && code <= 97) style.fg = PALETTE[code - 82];
        else if (code === 39) style.fg = undefined;
        else if (code >= 40 && code <= 47) style.bg = PALETTE[code - 40];
        else if (code >= 100 && code <= 107) style.bg = PALETTE[code - 92];
        else if (code === 49) style.bg = undefined;
        else if (code === 38 || code === 48) {
            let color: string | undefined;
            if (codes[i + 1] === 5) {
                color = color256(codes[i + 2] ?? -1);
                i += 2;
            }
            else if (codes[i + 1] === 2) {
                color = `rgb(${byte(codes[i + 2])},${byte(codes[i + 3])},${byte(codes[i + 4])})`;
                i += 4;
            }
            if (code === 38) style.fg = color;
            else style.bg = color;
        }
    }
}

/** CSS of a style; an empty string for unstyled text */
function cssOf(style: Style): string {
    let fg = style.fg;
    let bg = style.bg;
    if (style.inverse) {
        fg = style.bg ?? INVERSE_TEXT;
        bg = style.fg ?? INVERSE_BACKGROUND;
    }
    const rules: string[] = [];
    if (style.hidden) rules.push('color:transparent');
    else if (fg) rules.push(`color:${fg}`);
    else if (style.dim) rules.push(`color:${DIM_TEXT}`);
    if (bg) rules.push(`background:${bg}`);
    if (style.bold) rules.push('font-weight:bold');
    if (style.italic) rules.push('font-style:italic');
    if (style.underline || style.strike) rules.push(`text-decoration:${[style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ')}`);
    return rules.join(';');
}

const SGR = /\x1b\[([\d;]*)m/g;
// Control characters left in the text (line breaks and tabs are kept)
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * Converts output into console arguments, e.g. ["%c%s%c%s", "color:#e5534b", "Error", "", " text"]. A style is only
 * emitted when text follows it. A trailing line break is removed (every console call is one entry).
 */
export function toConsoleArguments(chunk: string | readonly OutputPart[]): unknown[] {
    const parts = typeof chunk === 'string' ? [chunk] : chunk;
    const values: unknown[] = [];
    const style = plainStyle();
    let format = '';
    let active = '';
    let css = '';
    /** TRUE when the last value is text in the active style: further text is appended to it */
    let lastWasText = false;

    const addText = (text: string) => {
        if (text === '') return;
        text = text.replace(CONTROL, '');
        if (text === '') return;
        if (css !== active) {
            format += '%c';
            values.push(css);
            active = css;
            lastWasText = false;
        }
        if (lastWasText) values[values.length - 1] += text;
        else {
            format += '%s';
            values.push(text);
        }
        lastWasText = true;
    };

    for (let p = 0; p < parts.length; p++) {
        const part = parts[p]!;
        if (typeof part !== 'string') {
            format += '%o';
            values.push(part.object);
            lastWasText = false;
            continue;
        }
        const source = p === parts.length - 1 && part.endsWith('\n') ? part.slice(0, -1) : part;
        let last = 0;
        for (const match of source.matchAll(SGR)) {
            addText(source.slice(last, match.index));
            last = match.index + match[0].length;
            applySgr(style, match[1]!);
            css = cssOf(style);
        }
        addText(source.slice(last));
    }
    return [format, ...values];
}
