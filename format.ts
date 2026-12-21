/**
 * Formatting helpers
 * Pure, side-effect free functions used by Loggify to build log lines: ANSI and emoji markup, sanitizing of untrusted
 * text, ANSI-aware padding and wrapping, time and size formatting and safe serialization.
 */
import { ansiCodes } from './ansi.js';
import { emojis } from './emojis.js';
import { graphemes, stringWidth } from './runtime.js';
import type { ObjectSizeResponse } from './types.js';

/** ANSI reset code */
export const RESET = ansiCodes.reset;

// Matches SGR (color & style) sequences only
const SGR = /\x1b\[[\d;]*m/g;

/** Returns the ANSI code of a color or style name, or an empty string for unknown names */
export function ansiOf(name: string | undefined): string {
    return name !== undefined && Object.hasOwn(ansiCodes, name) ? ansiCodes[name as keyof typeof ansiCodes] : '';
}

/** Replaces [ansi:name] markup with the matching ANSI code; unknown names are kept as text */
export function replaceAnsi(str: string): string {
    if (!str.includes('[ansi:')) return str;
    return str.replace(/\[ansi:(\w+)\]/g, (match, key: string) => ansiOf(key) || match);
}

/** Replaces [emoji:name] markup with the matching emoji; unknown names are kept as text */
export function replaceEmojis(str: string): string {
    if (!str.includes('[emoji:')) return str;
    return str.replace(/\[emoji:(\w+)\]/g, (match, key: string) =>
        Object.hasOwn(emojis, key) ? emojis[key as keyof typeof emojis] : match);
}

/** A style template: its markup and the [ansi:...] codes to restore it after a nested style ends */
export interface StyleTemplate {
    template: string;
    restore: string;
}

const STYLE_NAME = /^[\w-]+$/;
/** Maximum nesting of styles: every [/style] repeats the open styles, so the depth bounds the output (untrusted text) */
const MAX_STYLE_DEPTH = 16;
const STYLE_TAGS = /\[style:([\w-]+)\]|\[\/style\]/g;

/** Validates and prepares a style template (see Loggify.defineStyle) */
export function createStyleTemplate(name: string, template: string): StyleTemplate {
    if (typeof name !== 'string' || !STYLE_NAME.test(name)) throw new TypeError(`Invalid style name "${String(name)}": use letters, digits, "_" and "-"`);
    if (typeof template !== 'string') throw new TypeError(`Style "${name}": the template must be a string`);
    if (template.includes('[style:') || template.includes('[/style]')) throw new TypeError(`Style "${name}": a template cannot contain [style:...] or [/style]`);
    const clean = sanitize(template);
    return { template: clean, restore: clean.match(/\[ansi:\w+\]/g)?.join('') ?? '' };
}

/**
 * Expands [style:name] markup into the template of the style; [/style] ends the innermost open style and restores the
 * styling of the outer one. Unknown styles, a [/style] without open style and styles nested deeper than 16 levels are
 * kept as text.
 */
export function expandStyles(str: string, styles: ReadonlyMap<string, StyleTemplate>): string {
    if (styles.size === 0 || !str.includes('[style:')) return str;
    const open: StyleTemplate[] = [];
    return str.replace(STYLE_TAGS, (match, name: string | undefined) => {
        if (name !== undefined) {
            const style = styles.get(name);
            if (!style || open.length >= MAX_STYLE_DEPTH) return match;
            open.push(style);
            return style.template;
        }
        if (open.length === 0) return match;
        open.pop();
        return `[ansi:reset]${open.map((style) => style.restore).join('')}`;
    });
}

/** Renders [ansi:...] and [emoji:...] markup */
export function renderMarkup(str: string): string {
    return replaceEmojis(replaceAnsi(str));
}

// Control characters that can manipulate a terminal or forge log lines:
// ESC sequences, C0/C1 controls (except \t and \n), DEL, bidi overrides (Trojan Source) and line/paragraph separators
const UNSAFE_CHARS = /\x1b\[[\d;]*m|[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const UNSAFE_TEST = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/**
 * Removes control characters from untrusted text. Plain SGR color/style codes are kept, every other escape sequence
 * (cursor movement, screen clearing, window title, hyperlinks, ...) is neutralized by removing its ESC character.
 */
export function sanitize(str: string): string {
    if (!UNSAFE_TEST.test(str)) return str;
    return str.replace(UNSAFE_CHARS, (match) => (match.length > 1 ? match : ''));
}

/** Sanitizes text that must stay on one line (titles, labels, IDs): line breaks and tabs become spaces */
export function sanitizeInline(str: string): string {
    return sanitize(str).replace(/[\n\t]/g, ' ');
}

/** Appends a reset when the text ends with an active style, so the style cannot leak into later output */
export function closeStyle(str: string): string {
    return activeStyle(str) ? str + RESET : str;
}

/**
 * Indents every continuation line of a multi-line message. A line break inside a message can therefore never look
 * like a new, independent log line (log forging). An active style is closed before the line break and re-opened
 * after the indentation, so the indentation is never styled.
 */
export function indentContinuation(str: string, prefix: string): string {
    if (!str.includes('\n')) return str;
    let style = '';
    return str.split('\n').map((line, index) => {
        const start = style;
        style = activeStyle(line, style);
        return `${index > 0 ? prefix : ''}${start}${line}${style ? RESET : ''}`;
    }).join('\n');
}

/**
 * Tracks the SGR codes that are active at the end of a string. A reset clears all codes before it.
 * @returns {String} The concatenated active codes, or an empty string when no style is active
 */
export function activeStyle(str: string, initial: string = ''): string {
    if (!str.includes('\x1b[')) return initial;
    let active = initial;
    for (const match of str.matchAll(SGR)) {
        active = match[0] === RESET || match[0] === '\x1b[m' ? '' : active + match[0];
    }
    return active;
}

/**
 * ANSI safe version of padEnd(): pads by visible width (ANSI codes count zero, emojis count two)
 * @param {String} str Text that may contain ANSI codes
 * @param {Number} targetLength Visible width to reach
 * @param {String} padChar Character used for padding
 * @param {Boolean} center Centers the text; the left padding takes over the active style of the text
 */
export function padEndAnsiSafe(str: string = '', targetLength: number, padChar: string = ' ', center: boolean = false): string {
    const totalPadding = Math.max(0, targetLength - stringWidth(str));
    if (totalPadding === 0) return str;
    if (!center) return str + padChar.repeat(totalPadding);

    const padLeft = Math.floor(totalPadding / 2);
    const style = activeStyle(str);
    return `${style}${padChar.repeat(padLeft)}${style ? RESET : ''}${str}${padChar.repeat(totalPadding - padLeft)}`;
}

/** Splits text into tokens: SGR sequences and single graphemes */
function tokenize(str: string): string[] {
    const tokens: string[] = [];
    let last = 0;
    for (const match of str.matchAll(SGR)) {
        if (match.index > last) for (const g of graphemes(str.slice(last, match.index))) tokens.push(g);
        tokens.push(match[0]);
        last = match.index + match[0].length;
    }
    if (last < str.length) for (const g of graphemes(str.slice(last))) tokens.push(g);
    return tokens;
}

/**
 * Splits text into lines with a maximum visible width. The split never happens inside an ANSI code and every line
 * is self-contained: a line that ends with an active style is closed with a reset, and the next line opens the same
 * style again. Frames around the text therefore never take over a style, and no style is lost after a line break.
 * Empty lines are dropped and trailing whitespace is removed.
 * @param {String} text Text that may contain ANSI codes and line breaks
 * @param {Number} maxWidth Maximum visible width of a line (at least 1)
 * @param {Boolean} wordWrap TRUE breaks between words; words longer than a line are split
 */
export function wrapAnsi(text: string, maxWidth: number, wordWrap: boolean = false): string[] {
    const width = Math.max(1, Math.floor(maxWidth) || 1);
    const lines: string[] = [];
    let style = '';

    // Closes a line and re-opens its style on the following one
    const pushLine = (content: string) => {
        const start = style;
        style = activeStyle(content, style);
        lines.push(`${start}${content}${style ? RESET : ''}`);
    };

    // Splits a single piece into chunks of the maximum width
    const hardWrap = (piece: string, firstWidth: number): { chunks: string[]; rest: string; restWidth: number } => {
        const chunks: string[] = [];
        let current = '';
        let currentWidth = 0;
        let limit = firstWidth;
        for (const token of tokenize(piece)) {
            if (token.length > 1 && token.charCodeAt(0) === 0x1b) {
                current += token;
                continue;
            }
            const tokenWidth = stringWidth(token);
            if (currentWidth + tokenWidth > limit && currentWidth > 0) {
                chunks.push(current);
                current = '';
                currentWidth = 0;
                limit = width;
            }
            current += token;
            currentWidth += tokenWidth;
        }
        return { chunks, rest: current, restWidth: currentWidth };
    };

    for (const rawLine of text.split('\n')) {
        const line = rawLine.trimEnd();

        if (!wordWrap) {
            const { chunks, rest, restWidth } = hardWrap(line, width);
            for (const chunk of chunks) pushLine(chunk);
            if (restWidth > 0) pushLine(rest);
            else style = activeStyle(rest, style);
            continue;
        }

        // Leading indentation is kept on the first line
        let buffer = /^\s*/.exec(line)![0];
        let bufferWidth = stringWidth(buffer);
        for (const word of line.match(/\S+\s*/g) ?? []) {
            const wordWidth = stringWidth(word);
            const visibleWordWidth = stringWidth(word.trimEnd());

            // Word fits (trailing whitespace may overflow and is cut later)
            if (bufferWidth + visibleWordWidth <= width) {
                buffer += word;
                bufferWidth += wordWidth;
                continue;
            }

            if (stringWidth(buffer.trimEnd()) > 0) pushLine(buffer.trimEnd());
            buffer = '';
            bufferWidth = 0;

            // Word longer than a line
            if (visibleWordWidth > width) {
                const { chunks, rest, restWidth } = hardWrap(word, width);
                for (const chunk of chunks) pushLine(chunk);
                buffer = rest;
                bufferWidth = restWidth;
            }
            else {
                buffer = word;
                bufferWidth = wordWidth;
            }
        }
        if (stringWidth(buffer.trimEnd()) > 0) pushLine(buffer.trimEnd());
        else style = activeStyle(buffer, style);
    }

    return lines;
}

// Cache for the time part of a timestamp, refreshed once per second
let cachedSecond = -1;
let cachedTime = '';
let cachedDay = -1;
let cachedDate = '';

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

/** Local time as HH:MM:SS.mmm (current time zone, not UTC). Formatting is cached per second. */
export function formatTime(now: number = Date.now()): string {
    const second = Math.floor(now / 1000);
    if (second !== cachedSecond) {
        const date = new Date(now);
        cachedSecond = second;
        cachedTime = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.`;
    }
    const ms = now - second * 1000;
    return cachedTime + (ms < 10 ? `00${ms}` : ms < 100 ? `0${ms}` : `${ms}`);
}

/** Local date as YYYY-MM-DD (current time zone, not UTC). Formatting is cached per day. */
export function formatDate(now: number = Date.now()): string {
    const date = new Date(now);
    const day = date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate();
    if (day !== cachedDay) {
        cachedDay = day;
        cachedDate = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    }
    return cachedDate;
}

/**
 * Converts milliseconds into human readable time, e.g. "1h 2m 3.456s". Negative or invalid values count as zero.
 */
export function formatDuration(ms: number): string {
    const value = Number.isFinite(ms) && ms > 0 ? ms : 0;
    const hours = Math.floor(value / 3_600_000);
    const minutes = Math.floor((value % 3_600_000) / 60_000);
    const seconds = Math.floor((value % 60_000) / 1000);
    const milliseconds = Math.floor(value % 1000);

    const parts: string[] = [];
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (seconds || (!hours && !minutes)) parts.push(`${seconds}.${String(milliseconds).padStart(3, '0')}s`);
    return parts.join(' ');
}

/** Size information of a serialized value */
export function sizeOf(serialized: string): ObjectSizeResponse {
    const bytes = Buffer.byteLength(serialized, 'utf8');
    let size: string;
    if (bytes < 1024) size = `${bytes} Bytes`;
    else if (bytes < 1024 * 1024) size = `${(bytes / 1024).toFixed(2)} KB`;
    else size = `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    return { size, bytes, chars: serialized.length };
}

/** Returns a copy in which own enumerable getters are replaced by "[Getter]", or the object itself when it has none */
function withoutGetters(obj: Record<string, unknown>): Record<string, unknown> {
    const keys = Object.keys(obj);
    const isAccessor = (key: string) => {
        const descriptor = Object.getOwnPropertyDescriptor(obj, key);
        return Boolean(descriptor?.get || descriptor?.set);
    };
    if (!keys.some(isAccessor)) return obj;
    const copy: Record<string, unknown> = {};
    for (const key of keys) copy[key] = isAccessor(key) ? '[Getter]' : obj[key];
    return copy;
}

/**
 * Safe version of JSON.stringify(); never throws and always returns valid JSON. Circular references become
 * "[Circular]", BigInt values become strings (e.g. "1n"), functions become "[Function: name]" (their source is never
 * included), getters are never executed (they become "[Getter]"), errors are serialized with name, message and
 * stack, values without a JSON representation become null and values that cannot be serialized become
 * "[Unserializable]".
 */
export function safeStringify(value: unknown, space: number = 2): string {
    const ancestors: unknown[] = [];
    try {
        const json = JSON.stringify(value, function (this: unknown, _key, val: unknown) {
            if (typeof val === 'bigint') return `${val}n`;
            if (typeof val === 'function') return `[Function: ${val.name || 'anonymous'}]`;
            if (typeof val !== 'object' || val === null) return val;

            // Keep only the parents of the current value: repeated (non-circular) references stay intact
            while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) ancestors.pop();
            if (ancestors.includes(val)) return '[Circular]';
            ancestors.push(val);

            if (val instanceof Error) {
                const error: Record<string, unknown> = { name: val.name, message: val.message, stack: val.stack };
                for (const key of Object.keys(val)) error[key] = (val as unknown as Record<string, unknown>)[key];
                if ('cause' in val) error.cause = val.cause;
                ancestors.push(error);
                return error;
            }

            // JSON.stringify would execute getters: replace accessor properties before their values are read
            if (!Array.isArray(val)) {
                const copy = withoutGetters(val as Record<string, unknown>);
                if (copy !== val) {
                    ancestors.push(copy);
                    return copy;
                }
            }
            return val;
        }, space);
        return json ?? 'null';
    } catch {
        return '"[Unserializable]"';
    }
}

/**
 * Truncates a string to a maximum number of UTF-8 bytes; a truncated string ends with a marker
 * @returns {String} The string itself when it fits, otherwise the truncated string
 */
export function truncateUtf8(str: string, maxBytes: number, marker: string = '…[truncated]'): string {
    if (str.length * 3 <= maxBytes || Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
    const limit = Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8'));
    const bytes = Buffer.from(str, 'utf8');
    let end = Math.min(limit, bytes.length);
    // Do not cut inside a multi-byte character
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
    return bytes.subarray(0, end).toString('utf8') + marker;
}
