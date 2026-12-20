/**
 * End-to-end tests: every scenario of fixture.mjs runs in a real process, on Bun (source and build) and on Node.js
 * (build, compatibility mode). Requires a build: run `bun run test:e2e`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const fixture = join(import.meta.dir, 'fixture.mjs');
const dist = join(root, 'dist', 'index.js');
const nodeBinary = Bun.which('node');

const runtimes = [
    { name: 'bun (source)', command: [process.execPath], entry: join(root, 'index.ts'), mode: 'native' },
    { name: 'bun (build)', command: [process.execPath], entry: dist, mode: 'native' },
    ...(nodeBinary ? [{ name: 'node (build)', command: [nodeBinary], entry: dist, mode: 'compatibility mode' }] : []),
];

beforeAll(() => {
    if (!existsSync(dist)) throw new Error('dist/ missing: run `bun run build` first (or `bun run test:e2e`)');
});

const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined };

async function run(command: string[], entry: string, scenario: string, ...args: string[]) {
    const child = Bun.spawn([...command, fixture, entry, scenario, ...args], { stdout: 'pipe', stderr: 'pipe', env });
    const [raw, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout: Bun.stripANSI(raw), raw, stderr, exitCode };
}

/** Runs a scenario in a shell pipeline, e.g. with a slow reader or a reader that closes early */
async function pipeline(command: string[], entry: string, scenario: string, reader: string) {
    const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    const script = `${[...command, fixture, entry, scenario].map(quote).join(' ')} | ${reader}; echo "exit=\${PIPESTATUS[0]}" >&2`;
    const child = Bun.spawn(['bash', '-c', script], { stdout: 'pipe', stderr: 'pipe', env });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr };
}

/** Fake Loki server */
const received: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> = [];
const loki = Bun.serve({
    port: 0,
    async fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname.endsWith('/buildinfo')) return Response.json({ version: '3.0.0' });
        if (pathname.endsWith('/push')) {
            const body = await request.json() as { streams: typeof received };
            received.push(...body.streams);
            return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 404 });
    },
});
afterAll(() => loki.stop(true));

for (const runtime of runtimes) {
    describe(runtime.name, () => {
        test('init reports the runtime mode', async () => {
            const { stdout, exitCode } = await run(runtime.command, runtime.entry, 'init');
            expect(exitCode).toBe(0);
            expect(stdout).toContain('Loggify (@pbrgld/loggify) loaded');
            expect(stdout).toContain(`(${runtime.mode})`);
        });

        test('renders messages, circular objects and contexts without crashing', async () => {
            const { stdout, stderr, exitCode } = await run(runtime.command, runtime.entry, 'basic');
            expect(exitCode).toBe(0);
            expect(stderr).toBe('');
            expect(stdout).toContain('SUCCESS');
            expect(stdout).toContain('hello world');
            expect(stdout).toContain('Circular');
            expect(stdout).toContain('Context start: Job');
            expect(stdout).toContain('Context end: Job');
        });

        test('writes all output on process.exit(), also to a slow reader', async () => {
            const { stdout, stderr } = await pipeline(runtime.command, runtime.entry, 'exit', '(sleep 1; wc -l)');
            expect(stdout.trim()).toBe('200000');
            expect(stderr).toContain('exit=0');
        }, 20000);

        test('a reader closing the pipe (EPIPE) does not crash the application', async () => {
            const { stderr } = await pipeline(runtime.command, runtime.entry, 'epipe', 'head -1 > /dev/null');
            expect(stderr).toContain('SURVIVED');
            expect(stderr).toContain('exit=0');
            expect(stderr).not.toContain('EPIPE');
        }, 20000);

        test('writes no ANSI codes when stdout is not a terminal', async () => {
            const { raw } = await run(runtime.command, runtime.entry, 'colors');
            expect(raw).toContain('plain');
            expect(raw).not.toContain('\x1b');
        });

        test('syncOutput keeps the order with console.log', async () => {
            const { stdout } = await run(runtime.command, runtime.entry, 'sync');
            expect(stdout.trim().split('\n')).toEqual(['first', 'second', 'third']);
        });

        test('caller information points to the calling function', async () => {
            const { stdout } = await run(runtime.command, runtime.entry, 'caller');
            expect(stdout).toMatch(/fixture\.mjs:\d+\(Func:callerFunction\) from function/);
        });

        test('pushes queued lines to Loki before the process exits', async () => {
            received.length = 0;
            const { exitCode, stderr } = await run(runtime.command, runtime.entry, 'loki', String(loki.port));
            expect(exitCode).toBe(0);
            expect(stderr).toBe('');
            const values = received.flatMap((stream) => stream.values);
            expect(values).toHaveLength(101);
            const circular = values.map(([, line]) => JSON.parse(line)).find((line) => line.message === 'circular');
            expect(circular.object).toEqual({ a: 1, self: '[Circular]' });
        });

        test('close() in a SIGTERM handler delivers all queued lines', async () => {
            received.length = 0;
            const child = Bun.spawn([...runtime.command, fixture, runtime.entry, 'sigterm', String(loki.port)], { stdout: 'ignore', stderr: 'pipe', env });
            await child.stderr.getReader().read();
            child.kill('SIGTERM');
            expect(await child.exited).toBe(0);
            expect(received.flatMap((stream) => stream.values)).toHaveLength(50);
        });
    });
}
