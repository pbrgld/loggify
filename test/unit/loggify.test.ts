import { describe, expect, spyOn, test } from 'bun:test';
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

});

describe('objects', () => {
    test('getters of logged objects are not executed', () => {
        const { logger } = capture();
        let called = false;
        logger.console('getter', 'info', undefined, { get secret() { called = true; return 1; }, plain: 2 });
        expect(called).toBe(false);
    });

    test('the deprecated helper methods are removed from the class', () => {
        const { logger } = capture();
        for (const name of ['logInit', 'getCallerLocation', 'flattenObject', 'replaceAnsi', 'stripAnsi', 'replaceEmojis', 'padEndAnsiSafe', 'stringWidth', 'getLocalDateString', 'getLocalTimeString', 'formatDuration', 'getObjectSize', 'splitTextByNewLineLength', 'safeStringify', 'grafanaLokiAuthorizationHeader']) {
            expect((logger as unknown as Record<string, unknown>)[name]).toBeUndefined();
        }
    });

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

    test('a context whose lines were all filtered by the log level flushes silently', () => {
        const { logger, text } = capture({ logLevel: 'minimal' });
        logger.console('request start', 'info', { context: { id: 'req', title: 'GET /' } });
        logger.console('status 200', 'success', { context: { id: 'req' } });
        expect(logger.flush('req')).toBe(false);
        expect(text()).toBe('');
        // Remembered once: a second flush of the same ID is an error again
        expect(logger.flush('req')).toBe(false);
        expect(text()).toContain('does not exist in log buffer');
    });

    test('an unknown context ID still reports an error', () => {
        const { logger, text } = capture({ logLevel: 'minimal' });
        expect(logger.flush('typo')).toBe(false);
        expect(text()).toContain('Context ID "typo" does not exist in log buffer!');
    });

    test('a context with filtered and visible lines is rendered normally', () => {
        const { logger, text } = capture({ logLevel: 'minimal' });
        logger.console('hidden', 'info', { context: { id: 'mix' } });
        logger.console('visible', 'warn', { context: { id: 'mix' } });
        expect(logger.flush('mix')).toBe(true);
        expect(text()).toContain('visible');
        expect(text()).not.toContain('hidden');
        expect(text()).not.toContain('does not exist');
    });

    test('remembered filtered contexts are bounded by maxContexts', () => {
        const { logger, text } = capture({ logLevel: 'minimal', contextLimits: { maxContexts: 2 } });
        for (const id of ['f1', 'f2', 'f3']) logger.console('x', 'info', { context: { id } });
        expect((logger as unknown as { filteredContexts: Set<string> }).filteredContexts.size).toBe(2);
        expect(logger.flush('f3')).toBe(false);
        expect(text()).toBe('');
        expect(logger.flush('f1')).toBe(false);
        expect(text()).toContain('Context ID "f1" does not exist');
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
    test('a banner inside a context is buffered and framed by the context', () => {
        const { logger, text } = capture({});
        const id = logger.generateContextId();
        logger.console('first', 'info', { context: { id, title: 'job' } });
        logger.banner('Phase 1', { context: { id } });
        expect(text()).toBe('');
        logger.flush(id);
        const lines = text().split('\n');
        const top = lines.findIndex((line) => line.includes('╒'));
        expect(lines[top]!.startsWith('║ ╒')).toBe(true);
        expect(lines[top + 1]).toContain('Phase 1');
        expect(lines.slice(top, top + 3).every((line) => line.startsWith('║ '))).toBe(true);
        expect(text().indexOf('first')).toBeLessThan(text().indexOf('Phase 1'));
    });

    test('a banner in a discarded context is not written', () => {
        const { logger, text } = capture({});
        const id = logger.generateContextId();
        logger.banner('secret', { context: { id, mode: 'startEnd' } });
        logger.flush(id, { discardContextLog: true });
        expect(text()).toBe('');
    });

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

    test('callerStackLevel sets the default caller level', () => {
        const { logger, text } = capture({ logCallerInformation: true, callerStackLevel: 0 });
        logger.console('x', 'info');
        expect(text()).toContain('Caller unknown!');
    });

    test('caller information is off by default and can be forced per log', () => {
        const logger = new Loggify({ initSilent: true, logMemoryUsage: false });
        const chunks: string[] = [];
        (logger as unknown as { sink: { write(c: string): void; flush(): void } }).sink = { write: (c) => chunks.push(c), flush: () => {} };
        const text = () => stripAnsi(chunks.join(''));
        logger.console('plain', 'info');
        expect(stripAnsi(text())).not.toContain('loggify.test.ts');
        logger.console('forced', 'info', { callerInformation: { forceCallerInformation: true } });
        expect(stripAnsi(text())).toMatch(/loggify\.test\.ts:\d+.*forced/);
    });

    test('repeated call sites resolve to the right line (cache)', () => {
        const { logger, text } = capture({ logCallerInformation: true, logMemoryUsage: false });
        for (let i = 0; i < 2; i++) logger.console(`loop ${i}`, 'info');
        logger.console('other line', 'info');
        const lines = stripAnsi(text()).trim().split('\n').map((line) => Number(/loggify\.test\.ts:(\d+)/.exec(line)?.[1]));
        expect(lines[0]).toBe(lines[1]);
        expect(lines[2]).toBe(lines[0]! + 1);
    });

    test('control characters in function names are not written to the terminal', () => {
        const { logger, chunks } = capture({ logCallerInformation: true });
        const name = 'evil\x1b[2Jname';
        const holder = { [name]: function () { logger.console('x', 'info'); } };
        holder[name]!();
        const raw = chunks.join('');
        expect(raw).not.toContain('\x1b[2J');
        expect(stripAnsi(raw)).toContain('(Func:evil');
    });

    test('a custom Error.prepareStackTrace neither breaks logging nor is changed', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        const custom = () => ({ notAString: true });
        const previous = Error.prepareStackTrace;
        Error.prepareStackTrace = custom;
        const limit = Error.stackTraceLimit;
        try {
            logger.console('still logged', 'info');
            expect(Error.prepareStackTrace).toBe(custom);
            expect(Error.stackTraceLimit).toBe(limit);
        } finally {
            Error.prepareStackTrace = previous;
        }
        expect(text()).toContain('still logged');
        expect(text()).toContain('Caller unknown!');
    });

    test('Firefox/Safari stack frames and URLs with a query are read (browser)', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        const previous = Error.prepareStackTrace;
        Error.prepareStackTrace = () => [
            'callerLocation@http://localhost:5173/node_modules/.vite/deps/@pbrgld_loggify.js?v=1a2b:900:5',
            'console@http://localhost:5173/node_modules/.vite/deps/@pbrgld_loggify.js?v=1a2b:800:9',
            'importCustomers@http://localhost:5173/src/routes/+page.svelte?t=1700000000#x:42:7',
        ].join('\n');
        try {
            logger.console('from Firefox', 'info');
            logger.console('anonymous', 'info', { callerInformation: { overwriteCallerStackLevel: 1 } });
        } finally {
            Error.prepareStackTrace = previous;
        }
        expect(text()).toContain('+page.svelte:42(Func:importCustomers) from Firefox');
        expect(text()).toContain('@pbrgld_loggify.js:900(Func:callerLocation) anonymous');
    });

    test('a path with "?" or "#" is not cut (only URLs have a query)', () => {
        const { logger, text } = capture({ logCallerInformation: true });
        const previous = Error.prepareStackTrace;
        Error.prepareStackTrace = () => 'Error\n    at a (/x.js:1:1)\n    at b (/x.js:1:1)\n    at c (/home/dev/C#/app?.ts:3:4)';
        try {
            logger.console('path', 'info');
        } finally {
            Error.prepareStackTrace = previous;
        }
        expect(text()).toContain('app?.ts:3(Func:c) path');
    });

    test('style templates from the constructor and defineStyle()', () => {
        const { logger, chunks, text } = capture({ styles: { file: '[ansi:bold][ansi:underline]' } });
        expect(logger.defineStyle('id', '[emoji:star] [ansi:cyan]')).toBe(logger);
        logger.console('Saved [style:file]a.pdf[/style] [style:id]42[/style]', 'info');
        expect(chunks.join('')).toContain('\x1b[1m\x1b[4ma.pdf\x1b[0m');
        expect(text()).toContain('Saved a.pdf ⭐️ 42');
        expect(() => logger.defineStyle('bad name', '')).toThrow(TypeError);
    });

    test('memory usage is refreshed at most every 100 ms', async () => {
        const { logger, text } = capture({ logMemoryUsage: true });
        const spy = spyOn(process, 'memoryUsage');
        for (let i = 0; i < 50; i++) logger.console('x', 'info');
        expect(spy).toHaveBeenCalledTimes(1);
        await Bun.sleep(110);
        logger.console('y', 'info');
        expect(spy).toHaveBeenCalledTimes(2);
        spy.mockRestore();
        expect(stripAnsi(text())).toMatch(/\[[\d.]+MB of [\d.]+MB\|[\d.]+MB\]/);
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
