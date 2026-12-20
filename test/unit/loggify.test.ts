import { describe, expect, test } from 'bun:test';
import { spyOn } from 'bun:test';
import Loggify, { Loggify as NamedLoggify, formatDuration, safeStringify, stringWidth, stripAnsi } from '../../index.js';
import type { ConstructorOptions } from '../../index.js';

/** Creates a silent logger whose output is captured instead of written to stdout */
function capture(options: ConstructorOptions = {}) {
    const logger = new Loggify({ initSilent: true, logMemoryUsage: false, logCallerInformation: false, logTimestamp: { enabled: false }, colors: true, ...options });
    const chunks: string[] = [];
    (logger as unknown as { sink: { write(c: string): void; flush(): void } }).sink = { write: (c) => chunks.push(c), flush: () => {} };
    const text = () => stripAnsi(chunks.join(''));
    return { logger, chunks, text };
}

describe('log levels', () => {
    test('lines are filtered by the instance level', () => {
        const { logger, text } = capture({ logLevel: 'minimal' });
        expect(logger.console('full line', 'info')).toBe(false);
        expect(logger.console('minimal line', 'info', { logLevel: 'minimal' })).toBe(true);
        expect(logger.console('off line', 'info', { logLevel: 'off' })).toBe(true);
        expect(text()).not.toContain('full line');
        expect(text()).toContain('minimal line');
        expect(text()).toContain('off line');
    });

    test('the default line level follows the log type', () => {
        const { logger, text } = capture({ logLevel: 'off' });
        expect(logger.console('an error', 'error')).toBe(true);
        expect(logger.console('a warning', 'warn')).toBe(false);
        expect(logger.console('an info', 'info')).toBe(false);
        logger.setLogLevel('minimal');
        expect(logger.console('a warning', 'warning')).toBe(true);
        expect(logger.console('an info', 'info')).toBe(false);
        // An explicit line level wins over the type
        expect(logger.console('hidden error', 'error', { logLevel: 'full' })).toBe(false);
        expect(text()).toContain('an error');
        expect(text()).not.toContain('hidden error');
    });

    test('setLogLevel changes the level and rejects unknown values', () => {
        const { logger } = capture();
        expect(logger.setLogLevel('off')).toBe(true);
        expect(logger.currentLogLevel).toBe('off');
        expect(logger.setLogLevel('off')).toBe(false);
        expect(logger.setLogLevel('verbose' as never)).toBe(false);
        expect(logger.currentLogLevel).toBe('off');
    });
});

describe('message types', () => {
    test('renders primitive values', () => {
        const { logger, text } = capture();
        logger.console(undefined);
        logger.console(null);
        logger.console(42);
        logger.console(7n);
        logger.console(false);
        expect(text()).toContain('undefined');
        expect(text()).toContain('null');
        expect(text()).toContain('42');
        expect(text()).toContain('7n');
        expect(text()).toContain('false');
    });

    test('a function as message is reported as invalid type', () => {
        const { logger, text } = capture();
        logger.console(() => {});
        expect(text()).toContain('Invalid data type "function"');
    });

    test('does not modify the options object', () => {
        const { logger } = capture();
        const options = { timestamp: false };
        logger.console(() => {}, 'info', options);
        expect(options).toEqual({ timestamp: false });
    });
});

describe('badges', () => {
    test('emoji badge', () => {
        const { logger, text } = capture({ logTypeBadge: 'emoji' });
        logger.console('m', 'rocket');
        expect(text()).toBe('🚀 m\n');
    });

    test('full badge with fixed and custom types', () => {
        const { logger, text } = capture({ logTypeBadge: 'full' });
        logger.console('a', 'error');
        logger.console('b', 'custom=TRIGGER');
        logger.console('c', 'custom=[ansi:orange][ansi:inverse]=myTag');
        expect(text().split('\n')).toEqual(['   ERROR    a', '  TRIGGER   b', '   myTag    c', '']);
    });

    test('tiny badge uses the custom style', () => {
        const { logger, chunks } = capture({ logTypeBadge: 'tiny' });
        logger.console('m', 'custom=[ansi:red]=X');
        expect(chunks[0]).toStartWith('\x1b[31m \x1b[0m ');
    });
});

describe('security', () => {
    test('terminal control sequences in messages are neutralized', () => {
        const { logger, chunks } = capture();
        logger.console('a\x1b]0;pwned\x07b\x1b[2J', 'info');
        expect(chunks.join('')).not.toContain('\x1b]');
        expect(chunks.join('')).not.toContain('\x1b[2J');
    });

    test('a newline in a message cannot forge a new log line', () => {
        const { logger, text } = capture({ logTypeBadge: 'full' });
        logger.console('real\nERROR forged', 'info');
        const lines = text().split('\n');
        expect(lines[1]).toStartWith('         ');
    });

    test('badge labels and context titles are sanitized', () => {
        const { logger, chunks } = capture();
        logger.console('m', 'info', { badge: { label: 'x\x1b]0;t\x07' }, context: { id: 'c', title: 'y\x1b[2J' } });
        logger.flush('c');
        expect(chunks.join('')).not.toMatch(/\x1b\]|\x1b\[2J/);
    });

    test('context IDs are unique UUIDs', () => {
        const { logger } = capture();
        const ids = new Set(Array.from({ length: 10_000 }, () => logger.generateContextId()));
        expect(ids.size).toBe(10_000);
        expect([...ids][0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    });

    test('flattenObject (deprecated) does not execute getters', () => {
        const { logger } = capture();
        let called = false;
        const obj = { get secret() { called = true; return 1; }, plain: 2 };
        expect(logger.flattenObject(obj)).toEqual({ secret: '[Getter]', plain: 2 });
        expect(called).toBe(false);
    });
});

describe('objects', () => {
    test('circular objects and BigInt do not throw', () => {
        const { logger, text } = capture();
        const obj: Record<string, unknown> = { n: 1n };
        obj.self = obj;
        expect(logger.console('obj', 'info', undefined, obj)).toBe(true);
        expect(text()).toContain('Circular');
        expect(text()).toContain('Object has');
    });

    test('object depth is limited', () => {
        const { logger, text } = capture({ objectDepth: 1 });
        logger.console('deep', 'info', undefined, { a: { b: { c: { d: 1 } } } });
        expect(text()).not.toContain('d:');
    });

    test('getObjectSize (deprecated) reports bytes below 1 KB', () => {
        const { logger } = capture();
        expect(logger.getObjectSize({ a: 1 }).size).toMatch(/Bytes$/);
    });
});

describe('contexts', () => {
    test('collects lines until flush and renders the frame', () => {
        const { logger, text } = capture();
        const id = logger.generateContextId();
        logger.console('first', 'info', { context: { id, title: 'Job' } });
        logger.console('second', 'info', { context: { id } });
        expect(text()).toBe('');
        expect(logger.flush(id)).toBe(true);
        const out = text();
        expect(out).toContain('Context start: Job');
        expect(out).toContain('║ ℹ️  first');
        expect(out).toContain('Context end: Job');
    });

    test('duration of a context with a single log is never negative', () => {
        const { logger, text } = capture();
        logger.console('only', 'info', { context: { id: 'single' } });
        logger.flush('single');
        expect(text()).toContain('Duration: 0.000s');
    });

    test('uses explicitly provided start and end', () => {
        const { logger, text } = capture();
        logger.console('a', 'info', { context: { id: 'timed', start: 1000 } });
        logger.console('b', 'info', { context: { id: 'timed', end: 3500 } });
        logger.flush('timed');
        expect(text()).toContain('Duration: 2.500s');
    });

    test('objects follow the stored context mode', () => {
        const { logger, text } = capture();
        logger.console('a', 'info', { context: { id: 'se', mode: 'startEnd' } });
        logger.console('b', 'info', { context: { id: 'se' } }, { x: 1 });
        logger.flush('se');
        expect(text()).not.toContain('║');
    });

    test('discard removes the context without output', () => {
        const { logger, text } = capture();
        logger.console('a', 'info', { context: { id: 'd' } });
        expect(logger.flush('d', { discardContextLog: true })).toBe(true);
        expect(text()).toBe('');
        expect(logger.flush('d')).toBe(false);
    });

    test('symbol IDs are supported', () => {
        const { logger, text } = capture();
        const id = Symbol('job');
        logger.console('a', 'info', { context: { id } });
        expect(logger.flush(id)).toBe(true);
        expect(text()).toContain('Symbol(job)');
    });

    test('lines above the limit per context are dropped and counted', () => {
        const { logger, text } = capture({ contextLimits: { maxLogsPerContext: 3 } });
        for (let i = 0; i < 10; i++) logger.console(`line ${i}`, 'info', { context: { id: 'big', mode: 'off' } });
        logger.flush('big');
        expect(text()).toContain('line 1');
        expect(text()).not.toContain('line 5');
        expect(text()).toContain('7 log lines dropped');
    });

    test('the oldest context is flushed when the context limit is reached', () => {
        const { logger, text } = capture({ contextLimits: { maxContexts: 2 } });
        logger.console('one', 'info', { context: { id: 'c1' } });
        logger.console('two', 'info', { context: { id: 'c2' } });
        logger.console('three', 'info', { context: { id: 'c3' } });
        expect(text()).toContain('one');
        expect(text()).toContain('auto-flushed');
        expect(text()).not.toContain('two');
        expect(logger.flush('c1')).toBe(false);
    });
});

describe('caller information', () => {
    test('shows file, line and function of the caller', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        function namedCaller() {
            logger.console('here', 'info');
        }
        namedCaller();
        expect(text()).toMatch(/loggify\.test\.ts:\d+\(Func:namedCaller\) here/);
    });

    test('overwriteCallerStackLevel 0 is respected', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        logger.console('x', 'info', { callerInformation: { overwriteCallerStackLevel: 0 } });
        expect(text()).toContain('Caller unknown!');
    });

    test('a higher level resolves the caller of a wrapper', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        // Block body: a wrapper in tail position is removed from the stack by JavaScriptCore (proper tail calls)
        const wrapper = (msg: string) => {
            logger.console(msg, 'info', { callerInformation: { overwriteCallerStackLevel: 4 } });
        };
        function outerCaller() {
            wrapper('wrapped');
        }
        outerCaller();
        expect(text()).toContain('(Func:outerCaller) wrapped');
    });
});

describe('banner', () => {
    test('every line has exactly the terminal width and styles never reach the frame', () => {
        const { logger, chunks } = capture();
        logger.banner({ title: '[emoji:star] Title', description: `[ansi:blue]${'long text '.repeat(30)}[ansi:reset]\n\t1. item` }, { frame: { color: 'red' } });
        const lines = chunks.join('').trimEnd().split('\n');
        const width = process.stdout.columns || 80;
        for (const line of lines) expect(stringWidth(line)).toBe(width);
        for (const line of lines.slice(1, -1)) expect(line).toEndWith('\x1b[31m│\x1b[0m');
        expect(stripAnsi(lines.find((l) => l.includes('1. item'))!)).toContain('│     1. item');
    });
});

describe('API', () => {
    test('default and named export are the same class', () => {
        expect(NamedLoggify).toBe(Loggify);
    });

    test('helpers are available as named exports', () => {
        expect(stripAnsi('\x1b[31mx\x1b[0m')).toBe('x');
        expect(stringWidth('🚀')).toBe(2);
        expect(formatDuration(1500)).toBe('1.500s');
        expect(safeStringify({ a: 1n }, 0)).toBe('{"a":"1n"}');
    });

    test('callerStackLevel replaces defaultCallerCallStackLevel', () => {
        const { logger, text } = capture({ logCallerInformation: true, callerStackLevel: 0 });
        logger.console('x', 'info');
        expect(text()).toContain('Caller unknown!');
    });

    test('deprecated names keep working and warn once', () => {
        const warn = spyOn(process, 'emitWarning').mockImplementation(() => {});
        const { logger } = capture({ loglevel: 'minimal', defaultCallerCallStackLevel: 4 });
        expect(logger.currentLogLevel).toBe('minimal');
        expect(logger.stripAnsi('\x1b[31mx')).toBe('x');
        expect(logger.stripAnsi('\x1b[31my')).toBe('y');
        const messages = warn.mock.calls.map((call) => String(call[0]));
        expect(messages.filter((m) => m.includes('stripAnsi()'))).toHaveLength(1);
        warn.mockRestore();
    });

    test('getCallerLocation (deprecated) resolves the same level as before', () => {
        const { logger } = capture();
        function caller() {
            const location = logger.getCallerLocation(2);
            return location;
        }
        expect(caller()?.function).toBe('caller');
    });
});

describe('colors', () => {
    test('colors: false writes no ANSI codes', () => {
        const logger = new Loggify({ initSilent: true, logCallerInformation: false, colors: false, logTypeBadge: 'full' });
        const chunks: string[] = [];
        (logger as unknown as { sink: { write(c: string): void; flush(): void } }).sink = { write: (c) => chunks.push(c), flush: () => {} };
        logger.console('[ansi:red]red[ansi:reset]', 'error', undefined, { a: 1 });
        logger.banner('title');
        expect(chunks.join('')).not.toContain('\x1b');
    });

    test('an unclosed style is reset at the end of the line', () => {
        const { logger, chunks } = capture();
        logger.console('[ansi:red]no reset', 'info');
        expect(chunks[0]).toEndWith('no reset\x1b[0m\n');
    });

    test('the indentation of continuation lines is not styled', () => {
        const { logger, chunks } = capture({ logTypeBadge: 'off' });
        logger.console('[ansi:red]a\nb[ansi:reset]', 'info');
        expect(chunks[0]).toBe('\x1b[31ma\x1b[0m\n         \x1b[31mb\x1b[0m\n');
    });
});

describe('robustness', () => {
    test('a context title with a line break cannot forge a line', () => {
        const { logger, text } = capture();
        logger.console('m', 'info', { context: { id: 't', title: 'T\nFORGED LINE' } });
        logger.flush('t');
        expect(text().split('\n').some((line) => line.startsWith('FORGED'))).toBe(false);
    });

    test('logInit (deprecated) called by the user shows the caller', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        logger.logInit();
        expect(text()).not.toContain('Caller unknown');
    });

    test('bidi overrides in object values are removed', () => {
        const { logger, chunks } = capture();
        logger.console('o', 'info', undefined, { s: 'a\u202Eb' });
        expect(chunks.join('')).not.toContain('\u202E');
    });

    test('logObjectSize: false skips the size line', () => {
        const { logger, text } = capture({ logObjectSize: false });
        logger.console('o', 'info', undefined, { a: 1 });
        expect(text()).not.toContain('Object has');
    });

    test('large arrays are rendered with a limit', () => {
        const { logger, text } = capture();
        logger.console('o', 'info', undefined, Array.from({ length: 1000 }, (_, i) => i));
        expect(text()).not.toContain('999');
    });

    test('contexts are limited by characters', () => {
        const { logger, text } = capture({ contextLimits: { maxCharsPerContext: 200 } });
        for (let i = 0; i < 20; i++) logger.console(`line ${i} ${'x'.repeat(30)}`, 'info', { context: { id: 'c', mode: 'off' } });
        logger.flush('c');
        expect(text()).toContain('log lines dropped');
    });

    test('close renders open contexts', async () => {
        const { logger, text } = capture();
        logger.console('open', 'info', { context: { id: 'open' } });
        expect(await logger.close()).toBe(true);
        expect(text()).toContain('open');
        expect(text()).toContain('flushed on close');
    });

    test('console never throws', () => {
        const { logger } = capture();
        const hostile = new Proxy({}, { ownKeys() { throw new Error('trap'); } });
        expect(() => logger.console('proxy', 'info', undefined, hostile)).not.toThrow();
    });
});
