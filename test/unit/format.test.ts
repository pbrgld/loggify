import { describe, expect, test } from 'bun:test';
import {
    createStyleTemplate, expandStyles,
    activeStyle, formatDate, formatDuration, formatTime, indentContinuation, padEndAnsiSafe, renderMarkup, replaceAnsi,
    replaceEmojis, safeStringify, sanitize, sanitizeInline, sizeOf, truncateUtf8, wrapAnsi,
} from '../../format.js';
import { detectColors, fallbackStringWidth, stringWidth, stripAnsi } from '../../runtime.js';

const RED = '\x1b[31m';
const BLUE = '\x1b[34m';
const RESET = '\x1b[0m';

describe('markup', () => {
    test('replaces known ANSI names and keeps unknown ones', () => {
        expect(replaceAnsi('[ansi:red]x[ansi:reset]')).toBe(`${RED}x${RESET}`);
        expect(replaceAnsi('[ansi:nope]x')).toBe('[ansi:nope]x');
    });

    test('does not resolve prototype keys', () => {
        expect(replaceAnsi('[ansi:constructor]')).toBe('[ansi:constructor]');
        expect(replaceEmojis('[emoji:toString]')).toBe('[emoji:toString]');
    });

    test('replaces emojis', () => {
        expect(replaceEmojis('[emoji:rocket] go')).toBe('🚀 go');
        expect(renderMarkup('[ansi:red][emoji:star]')).toBe(`${RED}⭐️`);
    });
});

describe('sanitize', () => {
    test('keeps plain text, tabs, newlines and SGR colors', () => {
        expect(sanitize('a\tb\nc')).toBe('a\tb\nc');
        expect(sanitize(`${RED}red${RESET}`)).toBe(`${RED}red${RESET}`);
    });

    test('neutralizes terminal control sequences', () => {
        expect(sanitize('\x1b]0;pwned\x07title')).toBe(']0;pwnedtitle');
        expect(sanitize('\x1b[2Jclear')).toBe('[2Jclear');
        expect(sanitize('over\rwrite')).toBe('overwrite');
        expect(sanitize('\x9b31m')).toBe('31m');
    });

    test('removes bidi overrides and unicode line separators', () => {
        expect(sanitize('a\u202Eb\u2028c')).toBe('abc');
    });

    test('indents continuation lines', () => {
        expect(indentContinuation('a\nb', '  ')).toBe('a\n  b');
        expect(indentContinuation('a', '  ')).toBe('a');
    });
});

describe('width and padding', () => {
    test('stringWidth ignores ANSI and counts emojis as two columns', () => {
        expect(stringWidth(`${RED}abc${RESET}`)).toBe(3);
        expect(stringWidth('🚀')).toBe(2);
        expect(stripAnsi(`${RED}abc${RESET}`)).toBe('abc');
    });

    test('padEndAnsiSafe pads by visible width', () => {
        expect(padEndAnsiSafe(`${RED}ab${RESET}`, 5)).toBe(`${RED}ab${RESET}   `);
        expect(padEndAnsiSafe('🚀', 4)).toBe('🚀  ');
        expect(padEndAnsiSafe('abcdef', 3)).toBe('abcdef');
    });

    test('padEndAnsiSafe centers and carries the active style to the left padding', () => {
        expect(padEndAnsiSafe(`${RED}ab`, 6, ' ', true)).toBe(`${RED}  ${RESET}${RED}ab  `);
    });

    test('activeStyle tracks codes until a reset', () => {
        expect(activeStyle(`${RED}a${BLUE}b`)).toBe(`${RED}${BLUE}`);
        expect(activeStyle(`${RED}a${RESET}b`)).toBe('');
        expect(activeStyle('plain', RED)).toBe(RED);
    });
});

describe('wrapAnsi', () => {
    test('word wrap respects the visible width, ANSI codes count zero', () => {
        const lines = wrapAnsi(`${RED}aaaa bbbb${RESET} cccc`, 9, true);
        expect(lines.map((l) => stripAnsi(l))).toEqual(['aaaa bbbb', 'cccc']);
        for (const line of lines) expect(stringWidth(line)).toBeLessThanOrEqual(9);
    });

    test('a line break closes the style and the next line re-opens it', () => {
        const lines = wrapAnsi(`${BLUE}one two three${RESET} end`, 9, true);
        expect(lines).toEqual([`${BLUE}one two${RESET}`, `${BLUE}three${RESET} end`]);
    });

    test('style continues across explicit newlines', () => {
        expect(wrapAnsi(`${RED}a\nb${RESET}`, 10, true)).toEqual([`${RED}a${RESET}`, `${RED}b${RESET}`]);
    });

    test('never splits inside an ANSI code', () => {
        const lines = wrapAnsi(`ab${RED}cd${RESET}ef`, 3);
        expect(lines.map((l) => stripAnsi(l))).toEqual(['abc', 'def']);
        for (const line of lines) expect(line).not.toMatch(/\x1b\[[\d;]*$/);
    });

    test('splits words longer than a line', () => {
        expect(wrapAnsi('abcdefgh ij', 3, true)).toEqual(['abc', 'def', 'gh', 'ij']);
    });

    test('never splits a grapheme and measures it like the terminal', () => {
        for (const emoji of ['❤️', '1️⃣', '👨‍👩‍👧', '🇩🇪']) {
            const lines = wrapAnsi(emoji.repeat(7), 4);
            expect(lines).toEqual([emoji.repeat(2), emoji.repeat(2), emoji.repeat(2), emoji]);
            for (const line of lines) expect(stringWidth(line)).toBeLessThanOrEqual(4);
        }
    });

    test('counts emojis with their real width', () => {
        expect(wrapAnsi('🚀🚀🚀', 4)).toEqual(['🚀🚀', '🚀']);
    });

    test('keeps leading indentation', () => {
        expect(wrapAnsi('    1. item', 20, true)).toEqual(['    1. item']);
    });

    test('invalid widths do not loop forever', () => {
        expect(wrapAnsi('abc', 0)).toEqual(['a', 'b', 'c']);
        expect(wrapAnsi('abc', -5, true)).toEqual(['a', 'b', 'c']);
        expect(wrapAnsi('abc', Number.NaN)).toEqual(['a', 'b', 'c']);
    });

    test('is linear for long input', () => {
        const text = `${RED}${'word '.repeat(20_000)}${RESET}`;
        const start = performance.now();
        wrapAnsi(text, 80, true);
        expect(performance.now() - start).toBeLessThan(1000);
    });
});

describe('Node.js width fallback', () => {
    test('matches Bun.stringWidth', () => {
        const samples = ['abc', '❤️', '1️⃣', '👨‍👩‍👧', '🇩🇪', '©', '™', '✔', '✔️', '漢字', 'é', 'e\u0301', 'ℹ️', '⚠️', '🚀', '⭐️', 'a\tb', `${RED}x${RESET}`, 'ｶ', 'Ａ'];
        for (const sample of samples) expect([sample, fallbackStringWidth(sample)]).toEqual([sample, Bun.stringWidth(sample)]);
    });
});

describe('color detection', () => {
    test('NO_COLOR, FORCE_COLOR and TTY', () => {
        expect(detectColors({ NO_COLOR: '1' }, true)).toBe(false);
        expect(detectColors({ NO_COLOR: '' }, true)).toBe(true);
        expect(detectColors({ FORCE_COLOR: '1' }, false)).toBe(true);
        expect(detectColors({ FORCE_COLOR: '0' }, true)).toBe(false);
        expect(detectColors({}, false)).toBe(false);
        expect(detectColors({}, true)).toBe(true);
    });
});

describe('time and duration', () => {
    test('formatTime returns HH:MM:SS.mmm', () => {
        const now = new Date(2026, 0, 2, 3, 4, 5, 6).getTime();
        expect(formatTime(now)).toBe('03:04:05.006');
        expect(formatTime(now + 994)).toBe('03:04:06.000');
        expect(formatTime()).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3}$/);
    });

    test('formatDate returns YYYY-MM-DD', () => {
        expect(formatDate(new Date(2026, 11, 20).getTime())).toBe('2026-12-20');
        expect(formatDate(new Date(2026, 0, 2).getTime())).toBe('2026-01-02');
    });

    test('formatDuration', () => {
        expect(formatDuration(1234)).toBe('1.234s');
        expect(formatDuration(3_723_456)).toBe('1h 2m 3.456s');
        expect(formatDuration(-13)).toBe('0.000s');
        expect(formatDuration(Number.NaN)).toBe('0.000s');
    });
});

describe('size and serialization', () => {
    test('sizeOf picks the right unit', () => {
        expect(sizeOf('x'.repeat(10)).size).toBe('10 Bytes');
        expect(sizeOf('x'.repeat(2048)).size).toBe('2.00 KB');
        expect(sizeOf('x'.repeat(2 * 1024 * 1024)).size).toBe('2.00 MB');
        expect(sizeOf('ä')).toEqual({ size: '2 Bytes', bytes: 2, chars: 1 });
    });

    test('safeStringify handles circular references, BigInt and errors', () => {
        const circular: Record<string, unknown> = { a: 1 };
        circular.self = circular;
        expect(safeStringify(circular, 0)).toBe('{"a":1,"self":"[Circular]"}');
        expect(safeStringify({ n: 10n }, 0)).toBe('{"n":"10n"}');

        const parsed = JSON.parse(safeStringify(new Error('boom')));
        expect(parsed.name).toBe('Error');
        expect(parsed.message).toBe('boom');
    });

    test('safeStringify keeps repeated, non-circular references', () => {
        const shared = { x: 1 };
        expect(safeStringify({ a: shared, b: shared }, 0)).toBe('{"a":{"x":1},"b":{"x":1}}');
    });

    test('safeStringify handles a self-referencing error cause', () => {
        const error = new Error('loop') as Error & { cause?: unknown };
        error.cause = error;
        expect(JSON.parse(safeStringify(error)).cause).toBe('[Circular]');
    });

    test('safeStringify always returns valid JSON and never leaks function source', () => {
        expect(safeStringify({ toJSON: () => undefined })).toBe('null');
        expect(safeStringify(undefined)).toBe('null');
        expect(safeStringify(function secret() { return 'source'; })).toBe('"[Function: secret]"');
    });

    test('truncateUtf8 respects bytes and never cuts a character', () => {
        expect(truncateUtf8('short', 100)).toBe('short');
        const cut = truncateUtf8('ä'.repeat(100), 50);
        expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(50);
        expect(cut).not.toContain('\uFFFD');
        expect(cut).toEndWith('…[truncated]');
    });

    test('sanitizeInline removes line breaks', () => {
        expect(sanitizeInline('a\nb\tc')).toBe('a b c');
    });

    test('safeStringify never executes getters', () => {
        let called = false;
        const obj = { a: 1, get secret() { called = true; return 'x'; }, nested: { get deep() { called = true; return 2; }, b: 2 } };
        expect(safeStringify(obj, 0)).toBe('{"a":1,"secret":"[Getter]","nested":{"deep":"[Getter]","b":2}}');
        expect(called).toBe(false);
        expect(safeStringify({ get x() { return 1; }, y: 2, get z() { return 3; } }, 0)).toBe('{"x":"[Getter]","y":2,"z":"[Getter]"}');
    });

    test('safeStringify never throws', () => {
        const evil = { toJSON() { throw new Error('nope'); } };
        expect(safeStringify(evil)).toBe('"[Unserializable]"');
    });
});

describe('style templates', () => {
    const styles = new Map([
        ['file', createStyleTemplate('file', '[emoji:upload] [ansi:bold][ansi:underline]')],
        ['warn', createStyleTemplate('warn', '[ansi:yellow]')],
    ]);

    test('expands a style and ends it with [/style]', () => {
        expect(expandStyles('a [style:file]x.pdf[/style] b', styles)).toBe('a [emoji:upload] [ansi:bold][ansi:underline]x.pdf[ansi:reset] b');
    });

    test('a nested style restores the outer styling, without repeating its emojis', () => {
        expect(expandStyles('[style:warn]a [style:file]b[/style] c[/style]', styles))
            .toBe('[ansi:yellow]a [emoji:upload] [ansi:bold][ansi:underline]b[ansi:reset][ansi:yellow] c[ansi:reset]');
    });

    test('unknown styles and a [/style] without open style stay text', () => {
        expect(expandStyles('[style:nope]x[/style] [/style]', styles)).toBe('[style:nope]x[/style] [/style]');
        expect(expandStyles('no tags', new Map())).toBe('no tags');
    });

    test('nesting is limited to 16 levels, so crafted input cannot blow up the output', () => {
        const input = '[style:warn]x'.repeat(50_000) + '[/style]'.repeat(50_000);
        const start = performance.now();
        const output = expandStyles(input, styles);
        expect(performance.now() - start).toBeLessThan(500);
        expect(output.length).toBeLessThan(input.length * 2);
        expect(expandStyles('[style:warn]'.repeat(17), styles).endsWith('[ansi:yellow][style:warn]')).toBe(true);
    });

    test('invalid names and templates are rejected, templates are sanitized', () => {
        expect(() => createStyleTemplate('a b', '')).toThrow(TypeError);
        expect(() => createStyleTemplate('x', 1 as unknown as string)).toThrow(TypeError);
        expect(() => createStyleTemplate('x', '[style:y]')).toThrow(TypeError);
        expect(createStyleTemplate('x', '\x1b]0;title\x07[ansi:red]').template).toBe(']0;title[ansi:red]');
        expect(createStyleTemplate('x', '[emoji:star][ansi:red][ansi:bold]').restore).toBe('[ansi:red][ansi:bold]');
    });
});
