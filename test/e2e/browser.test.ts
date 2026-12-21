/**
 * End-to-end tests of the browser build (dist/browser.js): the bundle itself, its behavior with a recorded console,
 * and runs in real browsers (headless Chrome and Firefox, each skipped when not installed). Requires a build.
 */
import { afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const bundle = join(root, 'dist', 'browser.js');

beforeAll(() => {
    if (!existsSync(bundle)) throw new Error('dist/browser.js missing: run `bun run build` first (or `bun run test:e2e`)');
});

type Method = 'log' | 'debug' | 'info' | 'warn' | 'error';
const METHODS: Method[] = ['log', 'debug', 'info', 'warn', 'error'];

/** Records the console calls; the console stays silent */
function recordConsole() {
    const calls: Array<{ method: Method; args: unknown[] }> = [];
    const spies = METHODS.map((method) => spyOn(console, method).mockImplementation((...args: unknown[]) => { calls.push({ method, args }); }));
    /** Text of a call as the console shows it: values of %s and %o, without CSS */
    const textOf = (args: unknown[]) => {
        const values = args.slice(1);
        let index = 0;
        return String(args[0]).replace(/%[cso]/g, (specifier) => {
            const value = values[index++];
            return specifier === '%c' ? '' : specifier === '%o' ? '[object]' : String(value);
        });
    };
    return { calls, textOf, restore: () => spies.forEach((spy) => spy.mockRestore()) };
}

let recorder: ReturnType<typeof recordConsole> | undefined;
afterEach(() => recorder?.restore());

describe('bundle', () => {
    const code = () => readFileSync(bundle, 'utf8');

    test('contains no Node.js, Bun or Grafana Loki code', () => {
        expect(code()).not.toMatch(/\bnode:|\bprocess\.|\bBuffer\.|\bBun\.|\brequire\(|\bfetch\(|loki\/api/);
    });

    test('stays small (< 10 KB minified and gzipped)', async () => {
        const build = await Bun.build({ entrypoints: [bundle], target: 'browser', minify: true });
        const minified = await build.outputs[0]!.text();
        expect(Bun.gzipSync(minified).length).toBeLessThan(10 * 1024);
    });

    test('package.json resolves the browser build for bundlers and the Node.js build otherwise', async () => {
        const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
        expect(pkg.exports['.'].browser).toBe('./dist/browser.js');
        expect(pkg.exports['.'].default).toBe('./dist/index.js');
        expect(pkg.exports['./browser'].default).toBe('./dist/browser.js');
    });
});

describe('browser build', async () => {
    const { default: Loggify } = await import(bundle) as typeof import('../../index.js');

    test('runs as runtime "browser" and prints its setup', () => {
        recorder = recordConsole();
        expect(new Loggify({ initSilent: true }).runtime).toBe('browser');
        new Loggify();
        // The setup is one console entry, not one per line
        expect(recorder.calls).toHaveLength(1);
        const text = recorder.textOf(recorder.calls[0]!.args);
        expect(text).toContain('Runtime: browser');
        expect(text).toContain('(browser build)');
        expect(text).toContain('Log memory usage');
    });

    test('a context with dropped lines keeps the method of its most severe line', () => {
        recorder = recordConsole();
        const logger = new Loggify({ initSilent: true, contextLimits: { maxLogsPerContext: 1 } });
        logger.console('a', 'info', { context: { id: 'x', mode: 'startEnd' } });
        logger.console('b', 'error', { context: { id: 'x' } });
        logger.flush('x');
        expect(recorder.calls.map((call) => call.method)).toEqual(['error']);
        expect(recorder.textOf(recorder.calls[0]!.args)).toContain('2 log lines dropped');
    });

    test('the log type selects the console method (DevTools level filter)', () => {
        recorder = recordConsole();
        const logger = new Loggify({ initSilent: true });
        for (const type of ['error', 'warn', 'warning', 'info', 'debug', 'success'] as const) logger.console(`a ${type}`, type);
        logger.console('no type');
        expect(recorder.calls.map((call) => call.method)).toEqual(['error', 'warn', 'warn', 'info', 'debug', 'log', 'log']);
    });

    test('styles become CSS, logged text is never the format string', () => {
        recorder = recordConsole();
        const logger = new Loggify({ initSilent: true, logTimestamp: { enabled: false } });
        logger.console('[ansi:red]red[ansi:reset] 100% %c%s%o', 'info');
        const { args } = recorder.calls[0]!;
        expect(String(args[0])).toMatch(/^(%[cs])+$/);
        expect(args).toContain('color:#e5534b');
        expect(recorder.textOf(args)).toContain('red 100% %c%s%o');
    });

    test('objects are passed natively, with their message in one entry', () => {
        recorder = recordConsole();
        const logger = new Loggify({ initSilent: true });
        const object = { id: 42, nested: { ok: true } };
        logger.console('Payload', 'download', {}, object);
        expect(recorder.calls).toHaveLength(1);
        expect(recorder.calls[0]!.args).toContain(object);
        expect(recorder.textOf(recorder.calls[0]!.args)).toMatch(/Payload\n\s+\[object\]\n\s+Object has "\d+" characters/);
    });

    test('a context is one entry with the most severe method of its lines; discarded contexts write nothing', () => {
        recorder = recordConsole();
        const logger = new Loggify({ initSilent: true });
        const id = logger.generateContextId();
        expect(id).toMatch(/^[0-9a-f-]{36}$/);
        logger.console('start', 'init', { context: { id, title: 'Checkout' } });
        logger.console('slow', 'warn', { context: { id } });
        logger.console('object', 'info', { context: { id } }, { a: 1 });
        logger.banner('Phase 2', { context: { id } });
        expect(recorder.calls).toHaveLength(0);
        logger.flush(id);
        expect(recorder.calls).toHaveLength(1);
        expect(recorder.calls[0]!.method).toBe('warn');
        const text = recorder.textOf(recorder.calls[0]!.args);
        expect(text).toContain('╔═══════════════< Context start: Checkout');
        expect(text).toContain('Phase 2');
        expect(text).toContain('╚═══════════════> Context end: Checkout');

        const discarded = logger.generateContextId();
        logger.console('hidden', 'error', { context: { id: discarded } });
        logger.flush(discarded, { discardContextLog: true });
        expect(recorder.calls).toHaveLength(1);
    });

    test('banners are 80 characters wide', () => {
        recorder = recordConsole();
        new Loggify({ initSilent: true }).banner({ title: 'Deployment', description: 'Long text '.repeat(20) });
        const lines = recorder.textOf(recorder.calls[0]!.args).split('\n');
        expect(lines.length).toBeGreaterThan(4);
        for (const line of lines) expect(line.length).toBe(80);
    });

    test('colors: false writes plain text', () => {
        recorder = recordConsole();
        new Loggify({ initSilent: true, colors: false }).console('[ansi:red]plain[ansi:reset]', 'error');
        expect(recorder.calls[0]!.args[0]).toBe('%s');
    });

    test('Grafana Loki is refused: no request, no credentials used', () => {
        recorder = recordConsole();
        const fetchSpy = spyOn(globalThis, 'fetch');
        try {
            const logger = new Loggify({ initSilent: true, grafanaLoki: { hostname: 'loki.example.com', auth: { type: 'basic', user: 'u', pass: 'secret' } } });
            logger.console('not pushed', 'info');
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(logger.grafanaLokiStatus?.status).toBeUndefined();
        } finally {
            fetchSpy.mockRestore();
        }
        expect(recorder.textOf(recorder.calls[0]!.args)).toContain('not supported in the browser');
    });

    test('internal errors are reported with console.error, logging never throws', () => {
        recorder = recordConsole();
        const logger = new Loggify({ initSilent: true });
        const hostile = { get [Symbol.toPrimitive]() { throw new Error('boom'); } };
        expect(() => logger.console('ok', 'info', { badge: { label: hostile as never } })).not.toThrow();
        expect(recorder.calls.some((call) => call.method === 'error' && String(call.args[0]).includes('Internal error'))).toBe(true);
    });
});

/** Finds Google Chrome or Chromium */
function chrome(): string | undefined {
    const candidates = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', Bun.which('google-chrome'), Bun.which('chromium'), Bun.which('chromium-browser')];
    return candidates.find((path): path is string => Boolean(path) && existsSync(path!));
}

/** Finds Firefox */
function firefox(): string | undefined {
    const candidates = [process.env.FIREFOX_PATH, '/Applications/Firefox.app/Contents/MacOS/firefox', '/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox', Bun.which('firefox')];
    return candidates.find((path): path is string => Boolean(path) && existsSync(path!));
}

/** The page: records the console calls, logs with Loggify and reports the calls (DOM for Chrome, POST for Firefox) */
const app = `
const calls = [];
for (const method of ['log', 'debug', 'info', 'warn', 'error']) {
    console[method] = (...args) => calls.push({ method, format: args[0], values: args.slice(1).map((v) => (typeof v === 'object' ? { object: v } : v)) });
}
const { default: Loggify } = await import('/browser.js');
new Loggify();
const loggify = new Loggify({ initSilent: true, logCallerInformation: true });
function checkout() {
    loggify.console('[ansi:green]Order[ansi:reset] created', 'success', {}, { id: 4711 });
}
checkout();
loggify.console('Payment slow', 'warn');
const limited = new Loggify({ initSilent: true, contextLimits: { maxLogsPerContext: 1 } });
limited.console('a', 'info', { context: { id: 'x', mode: 'startEnd' } });
limited.console('b', 'error', { context: { id: 'x' } });
limited.flush('x');
const result = JSON.stringify({ calls, runtime: loggify.runtime });
document.body.textContent = result;
fetch('/report', { method: 'POST', body: result });
`;

type BrowserResult = { runtime: string; calls: Array<{ method: string; format: string; values: unknown[] }> };

/** Serves the bundle and the page; resolves with the report of the page (POST /report) */
function servePage() {
    let resolveReport!: (result: BrowserResult) => void;
    const report = new Promise<BrowserResult>((resolve) => (resolveReport = resolve));
    const server = Bun.serve({
        port: 0,
        async fetch(request) {
            const { pathname } = new URL(request.url);
            if (pathname === '/browser.js') return new Response(Bun.file(bundle), { headers: { 'Content-Type': 'text/javascript' } });
            if (pathname === '/app.js') return new Response(app, { headers: { 'Content-Type': 'text/javascript' } });
            if (pathname === '/report') {
                resolveReport(await request.json() as BrowserResult);
                return new Response('ok');
            }
            return new Response('<!DOCTYPE html><html><body><script type="module" src="/app.js"></script></body></html>', { headers: { 'Content-Type': 'text/html' } });
        },
    });
    return { server, report };
}

/** The same expectations for every engine: V8 and Gecko stack frames differ */
function expectBrowserResult(result: BrowserResult) {
    const text = (call: BrowserResult['calls'][0]) => {
        let index = 0;
        return call.format.replace(/%[cso]/g, (specifier) => {
            const value = call.values[index++];
            return specifier === '%s' ? String(value) : specifier === '%o' ? '[object]' : '';
        });
    };
    expect(result.runtime).toBe('browser');
    // Setup (one entry), the order, the warning and the context with a dropped error line
    expect(result.calls.map((call) => call.method)).toEqual(['log', 'log', 'warn', 'error']);
    const [setup, order, warning, context] = result.calls as [BrowserResult['calls'][0], BrowserResult['calls'][0], BrowserResult['calls'][0], BrowserResult['calls'][0]];
    expect(text(setup)).toContain('Runtime: browser');
    expect(text(setup)).toContain('Log memory usage');
    expect(order.format).toMatch(/^(%[cso])+$/);
    expect(order.values).toContainEqual({ object: { id: 4711 } });
    expect(order.values).toContain('color:#2ea043');
    // Caller information: the module and function that called console()
    expect(text(order)).toMatch(/app\.js:\d+\(Func:checkout\) Order created\n\s+\[object\]/);
    expect(text(warning)).toContain('Payment slow');
    expect(text(context)).toContain('2 log lines dropped');
}

const chromePath = chrome();
const firefoxPath = firefox();

describe.skipIf(!chromePath)('real browser (headless Chrome)', () => {
    test('logs to the browser console with styles, native objects, levels and caller information', async () => {
        const { server } = servePage();
        try {
            const child = Bun.spawn([chromePath!, '--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=5000', '--dump-dom', `http://127.0.0.1:${server.port}/`], { stdout: 'pipe', stderr: 'ignore' });
            const dom = await new Response(child.stdout).text();
            await child.exited;
            const json = /<body>([\s\S]*)<\/body>/.exec(dom)?.[1] ?? '';
            expectBrowserResult(JSON.parse(json.replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')) as BrowserResult);
        } finally {
            server.stop(true);
        }
    }, 30_000);
});

describe.skipIf(!firefoxPath)('real browser (headless Firefox)', () => {
    test('logs to the browser console with styles, native objects, levels and caller information', async () => {
        const { server, report } = servePage();
        const profile = mkdtempSync(join(tmpdir(), 'loggify-firefox-'));
        const child = Bun.spawn([firefoxPath!, '--headless', '--no-remote', '--profile', profile, `http://127.0.0.1:${server.port}/`], { stdout: 'ignore', stderr: 'ignore' });
        try {
            const result = await Promise.race([report, Bun.sleep(80_000).then(() => { throw new Error('Firefox sent no report'); })]);
            expectBrowserResult(result);
        } finally {
            child.kill();
            await child.exited;
            server.stop(true);
            rmSync(profile, { recursive: true, force: true });
        }
    }, 90_000); // the first start of Firefox with a new profile takes up to 15 s on CI runners
});
