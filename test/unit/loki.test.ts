import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import Loggify from '../../index.js';
import { GrafanaLokiClient, buildLokiAuthorization, buildLokiBaseUrl } from '../../loki.js';

type Push = { streams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> };

/** Fake Loki server recording all push requests */
let buildInfoStatus = 200;
let pushStatus = 204;
/** Status codes returned by the next push requests, before pushStatus applies */
const pushSequence: number[] = [];
const pushes: Push[] = [];
const authHeaders: Array<string | null> = [];
const server = Bun.serve({
    port: 0,
    async fetch(request) {
        const url = new URL(request.url);
        authHeaders.push(request.headers.get('authorization'));
        if (url.pathname === '/loki/api/v1/status/buildinfo') {
            return Response.json({ version: '3.0.0', revision: 'abc', buildDate: 'today' }, { status: buildInfoStatus });
        }
        if (url.pathname === '/loki/api/v1/push') {
            const status = pushSequence.shift() ?? pushStatus;
            const body = await request.json() as Push;
            if (status < 300) pushes.push(body);
            return new Response(status < 300 ? null : 'rejected', { status });
        }
        return new Response('not found', { status: 404 });
    },
});
afterAll(() => server.stop(true));

beforeEach(() => {
    buildInfoStatus = 200;
    pushStatus = 204;
    pushes.length = 0;
    pushSequence.length = 0;
    authHeaders.length = 0;
});

const lokiOptions = (extra = {}) => ({ hostname: '127.0.0.1', port: server.port, isSecure: false, labels: { app: 'test' }, ...extra });

function logger(extra = {}) {
    const instance = new Loggify({ initSilent: true, logMemoryUsage: false, logCallerInformation: false, grafanaLoki: lokiOptions(extra) });
    (instance as unknown as { sink: { write(): void; flush(): void } }).sink = { write: () => {}, flush: () => {} };
    return instance;
}

describe('configuration', () => {
    test('defaults to HTTPS and port 3100', () => {
        expect(buildLokiBaseUrl({ hostname: 'loki.example.com' })).toBe('https://loki.example.com:3100');
    });

    test('isSecure wins over the scheme in the hostname', () => {
        expect(buildLokiBaseUrl({ hostname: 'https://loki', isSecure: false, port: 8000 })).toBe('http://loki:8000');
        expect(buildLokiBaseUrl({ hostname: 'http://loki', port: 8080 })).toBe('http://loki:8080');
    });

    test('supports a path prefix', () => {
        expect(buildLokiBaseUrl({ hostname: 'loki', port: 8443, path: 'proxy/loki/' })).toBe('https://loki:8443/proxy/loki');
    });

    test('rejects a missing hostname', () => {
        expect(() => buildLokiBaseUrl({ hostname: 'https://' })).toThrow('Missing hostname');
    });

    test('authorization header', () => {
        expect(buildLokiAuthorization({ type: 'basic', user: 'u', pass: 'p' })).toBe(`Basic ${btoa('u:p')}`);
        expect(buildLokiAuthorization({ type: 'bearer', bearerToken: 't' })).toBe('Bearer t');
        expect(buildLokiAuthorization(undefined)).toBe('');
    });

    test('does not modify the options object', () => {
        const options = lokiOptions();
        const copy = structuredClone(options);
        logger(options);
        expect(options).toEqual(copy);
    });

    test('warns when credentials would be sent over HTTP', () => {
        const messages: string[] = [];
        new GrafanaLokiClient({ ...lokiOptions(), auth: { type: 'basic', user: 'u', pass: 'p' } }, (m) => messages.push(m));
        expect(messages.join()).toContain('unencrypted');
    });

    test('label names are normalized and an empty stream gets a default label', () => {
        const client = new GrafanaLokiClient({ hostname: '127.0.0.1', port: server.port, isSecure: false }, () => {});
        expect(client.buildStream({})).toEqual({ service_name: 'loggify' });
        expect(client.buildStream({ level: 'none' })).toEqual({ service_name: 'loggify' });
        expect(client.buildStream({ 'bad-key': 'a', '1st': 'b', __reserved: 'c', ['x'.repeat(10)]: 'y'.repeat(3000) })).toEqual({
            _1st: 'b', _reserved: 'c', bad_key: 'a', xxxxxxxxxx: 'y'.repeat(2048),
        });
    });

    test('stream labels: string values, mapping, warn merged into warning, none removed', () => {
        const client = new GrafanaLokiClient({ ...lokiOptions(), logTypeMapping: { squareRed: 'server error' } }, () => {});
        expect(client.buildStream({ level: 'squareRed', n: 1 })).toEqual({ app: 'test', level: 'server error', n: '1' });
        expect(client.buildStream({ level: 'warn' }).level).toBe('warning');
        expect(client.buildStream({ level: 'none' }).level).toBeUndefined();
        expect(client.buildStream({ host: 'this' }).host).toMatch(/\[.+\]$/);
    });
});

describe('batching', () => {
    test('many log lines are sent in one request', async () => {
        const instance = logger();
        for (let i = 0; i < 50; i++) instance.console(`line ${i}`, 'info');
        expect(await instance.grafanaLokiFlush()).toBe(true);
        expect(pushes).toHaveLength(1);
        expect(pushes[0]!.streams[0]!.values).toHaveLength(50);
        expect(pushes[0]!.streams[0]!.stream).toEqual({ app: 'test', level: 'info' });
    });

    test('requests are split by batch size and grouped by stream', async () => {
        const instance = logger({ batch: { size: 10 } });
        for (let i = 0; i < 25; i++) instance.console(`line ${i}`, i % 2 ? 'info' : 'error');
        await instance.grafanaLokiFlush();
        expect(pushes).toHaveLength(3);
        const total = pushes.flatMap((p) => p.streams).reduce((sum, s) => sum + s.values.length, 0);
        expect(total).toBe(25);
        expect(pushes[0]!.streams).toHaveLength(2);
    });

    test('the timer flushes automatically', async () => {
        const instance = logger({ batch: { intervalMs: 10 } });
        await instance.grafanaLokiTestConnection();
        instance.console('auto', 'info');
        await Bun.sleep(100);
        expect(pushes).toHaveLength(1);
    });

    test('contextId is part of the log line, not a label', async () => {
        const instance = logger();
        instance.console('ctx', 'info', { context: { id: 'abc' } });
        instance.flush('abc');
        await instance.grafanaLokiFlush();
        const stream = pushes[0]!.streams[0]!;
        expect(stream.stream.contextId).toBeUndefined();
        expect(JSON.parse(stream.values[0]![1])).toEqual({ message: 'ctx', contextId: 'abc' });
    });

    test('levelOverwrite and console labels are applied', async () => {
        const instance = logger();
        instance.console('x', 'circleRed', { grafanaLoki: { levelOverwrite: 'critical', labels: { job: 'worker' } } });
        await instance.grafanaLokiFlush();
        expect(pushes[0]!.streams[0]!.stream).toEqual({ app: 'test', job: 'worker', level: 'critical' });
    });

    test('doNotPush is respected', async () => {
        const instance = logger();
        instance.console('secret', 'info', { grafanaLoki: { doNotPush: true } });
        await instance.grafanaLokiFlush();
        expect(pushes).toHaveLength(0);
    });

    test('circular objects and BigInt are pushed without crashing', async () => {
        const instance = logger();
        const obj: Record<string, unknown> = { n: 1n };
        obj.self = obj;
        expect(instance.console('circular', 'info', undefined, obj)).toBe(true);
        await instance.grafanaLokiFlush();
        expect(JSON.parse(pushes[0]!.streams[0]!.values[0]![1])).toEqual({ message: 'circular', object: { n: '1n', self: '[Circular]' } });
    });

    test('the queue is bounded', async () => {
        const instance = logger({ batch: { size: 5, maxQueue: 5 } });
        // Lines are queued while the connection test is still running: 5 fit, 3 are dropped
        for (let i = 0; i < 8; i++) instance.console(`line ${i}`, 'info');
        await instance.grafanaLokiFlush();
        expect(instance.grafanaLokiStatus?.dropped).toBe(3);
        expect(pushes.flatMap((p) => p.streams[0]!.values)).toHaveLength(5);
    });

    test('lines above maxLineBytes are shortened and stay valid JSON', async () => {
        const instance = logger({ maxLineBytes: 2048 });
        instance.console('big object', 'info', undefined, { data: 'x'.repeat(5000) });
        instance.console('m'.repeat(5000), 'info');
        await instance.grafanaLokiFlush();
        const lines = pushes[0]!.streams[0]!.values.map((v) => v[1]);
        for (const line of lines) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(2048);
        expect(JSON.parse(lines[0]!)).toEqual({ message: 'big object', object: { truncated: true, bytes: 5011 } });
        expect(JSON.parse(lines[1]!).message).toEndWith('…[truncated]');
    });

    test('batches are limited by bytes', async () => {
        const instance = logger({ batch: { maxBytes: 4096 } });
        for (let i = 0; i < 10; i++) instance.console('x'.repeat(1000), 'info');
        await instance.grafanaLokiFlush();
        expect(pushes.length).toBeGreaterThanOrEqual(3);
        expect(pushes.flatMap((p) => p.streams[0]!.values)).toHaveLength(10);
    });

    test('an object with toJSON returning undefined yields valid JSON', async () => {
        const instance = logger();
        instance.console('obj', 'info', undefined, { toJSON: () => undefined });
        await instance.grafanaLokiFlush();
        expect(JSON.parse(pushes[0]!.streams[0]!.values[0]![1])).toEqual({ message: 'obj', object: null });
    });

    test('box drawing characters in user messages are kept', async () => {
        const instance = logger();
        instance.console('a─b╭c', 'info');
        await instance.grafanaLokiFlush();
        expect(JSON.parse(pushes[0]!.streams[0]!.values[0]![1]).message).toBe('a─b╭c');
    });

    test('discarded contexts are not sent to Loki, flushed contexts are', async () => {
        const instance = logger();
        instance.console('discarded', 'info', { context: { id: 'd' } });
        instance.console('kept', 'info', { context: { id: 'k' } });
        instance.flush('d', { discardContextLog: true });
        instance.flush('k');
        await instance.grafanaLokiFlush();
        const messages = pushes.flatMap((p) => p.streams[0]!.values.map((v) => JSON.parse(v[1]).message));
        expect(messages).toEqual(['kept']);
    });

    test('a timestamp is the current time in nanoseconds', async () => {
        const instance = logger();
        const before = BigInt(Date.now()) * 1_000_000n;
        instance.console('ts', 'info');
        await instance.grafanaLokiFlush();
        const ts = BigInt(pushes[0]!.streams[0]!.values[0]![0]);
        expect(ts >= before).toBe(true);
    });
});

describe('errors', () => {
    test('a failed connection test does not stop pushing', async () => {
        buildInfoStatus = 404;
        const instance = logger();
        instance.console('still delivered', 'info');
        expect(await instance.grafanaLokiFlush()).toBe(true);
        expect(pushes).toHaveLength(1);
        expect(instance.grafanaLokiStatus?.status).toBe('connected');
    });

    test('temporary failures are retried with backoff', async () => {
        pushSequence.push(503, 429);
        const instance = logger({ batch: { intervalMs: 10 } });
        instance.console('retried', 'info');
        expect(await instance.grafanaLokiFlush()).toBe(false);
        expect(instance.grafanaLokiStatus?.status).toBe('error');
        expect(instance.grafanaLokiStatus?.pending).toBe(1);
        // Backoff 1 s, then 2 s
        await Bun.sleep(3300);
        expect(pushes).toHaveLength(1);
        expect(instance.grafanaLokiStatus?.status).toBe('connected');
        expect(instance.grafanaLokiStatus?.dropped).toBe(0);
    }, 6000);

    test('Loki starting after the application receives the queued lines', async () => {
        let up = false;
        const late = Bun.serve({
            port: 0,
            async fetch(request) {
                if (!up) return new Response('down', { status: 503 });
                if (new URL(request.url).pathname.endsWith('/push')) pushes.push(await request.json() as Push);
                return new Response(null, { status: 204 });
            },
        });
        const instance = new Loggify({ initSilent: true, grafanaLoki: { hostname: '127.0.0.1', port: late.port, isSecure: false, batch: { intervalMs: 10 } } });
        (instance as unknown as { sink: { write(): void; flush(): void } }).sink = { write: () => {}, flush: () => {} };
        instance.console('early line', 'info');
        await Bun.sleep(100);
        up = true;
        await Bun.sleep(1500);
        late.stop(true);
        expect(pushes.flatMap((p) => p.streams[0]!.values.map((v) => v[1]))).toContain('{"message":"early line"}');
    }, 4000);

    test('an invalid configuration is reported and nothing is queued', async () => {
        const messages: string[] = [];
        const client = new GrafanaLokiClient({ hostname: '' }, (m) => messages.push(m));
        client.enqueue('x');
        expect(client.status).toBeUndefined();
        expect(client.pending).toBe(0);
        expect(messages.join()).toContain('Missing hostname');
    });

    test('an unreachable server does not throw', async () => {
        const instance = new Loggify({ initSilent: true, grafanaLoki: { hostname: '127.0.0.1', port: 1, isSecure: false, timeoutMs: 500 } });
        (instance as unknown as { sink: { write(): void; flush(): void } }).sink = { write: () => {}, flush: () => {} };
        instance.console('x', 'info');
        expect(await instance.grafanaLokiFlush()).toBe(false);
        expect(instance.grafanaLokiStatus?.status).toBe('error');
    });

    test('a full queue is reported once and counted', async () => {
        const messages: string[] = [];
        const client = new GrafanaLokiClient({ ...lokiOptions(), batch: { size: 2, maxQueue: 2 } }, (m) => messages.push(m));
        for (let i = 0; i < 5; i++) client.enqueue(`line ${i}`);
        expect(client.dropped).toBe(3);
        expect(messages.filter((m) => m.includes('Queue full'))).toHaveLength(1);
        await client.close();
    });

    test('close sends pending lines and stops the client', async () => {
        const instance = logger({ batch: { intervalMs: 60_000 } });
        instance.console('before close', 'info');
        expect(await instance.close()).toBe(true);
        expect(pushes).toHaveLength(1);
        instance.console('after close', 'info');
        expect(instance.grafanaLokiStatus?.pending).toBe(0);
    });

    test('re-initializing sends the lines of the old client', async () => {
        const instance = logger({ batch: { intervalMs: 60_000 } });
        instance.console('old client', 'info');
        instance.grafanaLokiInit(lokiOptions());
        await Bun.sleep(100);
        expect(pushes.flatMap((p) => p.streams[0]!.values)).toHaveLength(1);
    });

    test('rejected pushes are counted as dropped', async () => {
        pushStatus = 400;
        const instance = logger();
        instance.console('rejected', 'info');
        expect(await instance.grafanaLokiFlush()).toBe(false);
        expect(instance.grafanaLokiStatus?.dropped).toBe(1);
    });
});

describe('direct push', () => {
    test('pushes entries without modifying them', async () => {
        const instance = logger();
        const entries = [{ line: { a: 1 } }, { ts: '1', line: 'text' }];
        const copy = structuredClone(entries);
        expect(await instance.grafanaLokiPush(entries, { job: 'direct' }, { silent: true })).toBe(true);
        expect(entries).toEqual(copy);
        expect(pushes[0]!.streams[0]!.values).toEqual([[expect.any(String), '{"a":1}'], ['1', 'text']]);
    });

    test('sends the authorization header', async () => {
        const instance = logger({ auth: { type: 'bearer', bearerToken: 'token' } });
        await instance.grafanaLokiPush([{ line: 'x' }], {}, { silent: true });
        expect(authHeaders.at(-1)).toBe('Bearer token');
    });
});
