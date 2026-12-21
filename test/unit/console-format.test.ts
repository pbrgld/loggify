import { describe, expect, test } from 'bun:test';
import { ansiCodes } from '../../ansi.js';
import { toConsoleArguments } from '../../console-format.js';

const { red, bold, reset, inverse, green, orange, white } = ansiCodes;

describe('toConsoleArguments', () => {
    test('plain text is passed as a %s value, never as the format string', () => {
        expect(toConsoleArguments('hello\n')).toEqual(['%s', 'hello']);
    });

    test('format specifiers in logged text are not interpreted', () => {
        const [format, ...values] = toConsoleArguments('100% done %c%s%o%d %%\n');
        expect(format).toBe('%s');
        expect(values).toEqual(['100% done %c%s%o%d %%']);
    });

    test('ANSI styles become CSS from the palette', () => {
        expect(toConsoleArguments(`${red}Error${reset} text`)).toEqual(['%c%s%c%s', 'color:#e5534b', 'Error', '', ' text']);
        // A style is only emitted when text follows
        expect(toConsoleArguments(`${bold}${red}x${reset}`)).toEqual(['%c%s', 'color:#e5534b;font-weight:bold', 'x']);
        expect(toConsoleArguments(`a${red}${reset}b`)).toEqual(['%s', 'ab']);
    });

    test('inverse swaps text and background color (badges)', () => {
        expect(toConsoleArguments(`${green}${inverse} OK ${reset}`)).toEqual(['%c%s', 'color:#1e1e1e;background:#2ea043', ' OK ']);
    });

    test('256 colors and true colors are built from numbers only', () => {
        expect(toConsoleArguments(`${orange}o`)[1]).toBe('color:rgb(255,135,0)');
        expect(toConsoleArguments('\x1b[38;2;1;999;3mx')[1]).toBe('color:rgb(1,255,3)');
        expect(toConsoleArguments('\x1b[38;5;300mx')).toEqual(['%s', 'x']);
    });

    test('white uses the theme color (readable on light and dark DevTools)', () => {
        expect(toConsoleArguments(`${white}w`)).toEqual(['%s', 'w']);
    });

    test('objects stay native (%o) and keep their position', () => {
        const object = { a: 1 };
        const [format, ...values] = toConsoleArguments(['message\n   ', { object }, '\nsize\n']);
        expect(format).toBe('%s%o%s');
        expect(values).toEqual(['message\n   ', object, '\nsize']);
        expect(values[1]).toBe(object);
    });

    test('remaining control characters are removed, line breaks and tabs are kept', () => {
        expect(toConsoleArguments('a\x07b\x1bc\td\ne')).toEqual(['%s', 'abc\td\ne']);
    });

    test('logged text cannot inject CSS', () => {
        // Only SGR numbers are parsed; text such as "background:url(...)" is always a %s value
        const args = toConsoleArguments('\x1b[31m background:url(https://example.com/beacon) \x1b[1;url(x)m%c');
        const specifiers = (args[0] as string).match(/%[cso]/g)!;
        const css = args.slice(1).filter((_, index) => specifiers[index] === '%c') as string[];
        expect(css.length).toBeGreaterThan(0);
        for (const rule of css) expect(rule).toMatch(/^[a-z-]+:[#\w(),. -]+(;[a-z-]+:[#\w(),. -]+)*$|^$/);
        for (const rule of css) expect(rule).not.toContain('url');
    });
});
