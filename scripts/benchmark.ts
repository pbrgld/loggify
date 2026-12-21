/**
 * Benchmark: console.log vs Loggify on Bun and Node.js.
 * Every run is a separate process with stdout redirected to /dev/null; wall time, CPU time and max RSS are measured
 * by this parent process (whole process: startup, logging, final flush). Each combination runs RUNS times, the
 * median is reported.
 *
 * Usage: bun run build && bun scripts/benchmark.ts [lines ...]   (default: 100000 1000000 2000000)
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RUNS = 3;
const dist = join(import.meta.dir, '..', 'dist', 'index.js');
const counts = process.argv.slice(2).map(Number).filter((n) => n > 0);
const lineCounts = counts.length > 0 ? counts : [100_000, 1_000_000, 2_000_000];

const variants: Record<string, string> = {
    'console.log': `for (let i = 0; i < N; i++) console.log("Hello world " + i);`,
    'Loggify defaults': `const l = new Loggify({ initSilent: true });
for (let i = 0; i < N; i++) l.console("Hello world " + i, "info");`,
    'Loggify + caller': `const l = new Loggify({ initSilent: true, logCallerInformation: true });
for (let i = 0; i < N; i++) l.console("Hello world " + i, "info");`,
    'Loggify bare': `const l = new Loggify({ initSilent: true, logMemoryUsage: false, logTimestamp: { enabled: false } });
for (let i = 0; i < N; i++) l.console("Hello world " + i);`,
};

const runtimes = [
    { name: 'Bun', command: process.execPath },
    { name: 'Node', command: Bun.which('node') ?? 'node' },
];

type Sample = { wallMs: number; cpuMs: number; rssMB: number };

async function measure(command: string, file: string, lines: number): Promise<Sample> {
    const start = performance.now();
    const child = Bun.spawn([command, file, String(lines)], { stdout: 'ignore', stderr: 'pipe', env: { ...process.env, NO_COLOR: '1' } });
    const exitCode = await child.exited;
    const wallMs = performance.now() - start;
    if (exitCode !== 0) throw new Error(`${file} failed: ${await new Response(child.stderr).text()}`);
    const usage = child.resourceUsage()!;
    const cpuMs = Number(usage.cpuTime.user + usage.cpuTime.system) / 1000;
    return { wallMs, cpuMs, rssMB: usage.maxRSS / 1024 / 1024 };
}

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

const workDir = mkdtempSync(join(tmpdir(), 'loggify-bench-'));
try {
    const files: Record<string, string> = {};
    for (const [name, body] of Object.entries(variants)) {
        const file = join(workDir, `${name.replace(/\W+/g, '_')}.mjs`);
        writeFileSync(file, `import Loggify from ${JSON.stringify(dist)};\nconst N = Number(process.argv[2]);\n${body}\n`);
        files[name] = file;
    }
    const empty = join(workDir, 'empty.mjs');
    writeFileSync(empty, `import Loggify from ${JSON.stringify(dist)};\n`);

    console.log('| Lines | Runtime | Variant | Time | µs/line | Lines/s | CPU time | CPU % | Max RSS |');
    console.log('|---:|---|---|---:|---:|---:|---:|---:|---:|');
    for (const runtime of runtimes) {
        const base = median(await Promise.all([0, 1, 2].map(() => measure(runtime.command, empty, 0))).then((s) => s.map((x) => x.wallMs)));
        console.error(`${runtime.name} startup ≈ ${base.toFixed(0)} ms`);
    }
    for (const lines of lineCounts) {
        for (const runtime of runtimes) {
            for (const [name, file] of Object.entries(files)) {
                const samples: Sample[] = [];
                for (let run = 0; run < RUNS; run++) samples.push(await measure(runtime.command, file, lines));
                const wall = median(samples.map((s) => s.wallMs));
                const cpu = median(samples.map((s) => s.cpuMs));
                const rss = median(samples.map((s) => s.rssMB));
                console.log(`| ${lines.toLocaleString('en-US')} | ${runtime.name} | ${name} | ${(wall / 1000).toFixed(2)} s | ${((wall * 1000) / lines).toFixed(2)} | ${Math.round(lines / (wall / 1000)).toLocaleString('en-US')} | ${(cpu / 1000).toFixed(2)} s | ${Math.round((cpu / wall) * 100)} % | ${rss.toFixed(0)} MB |`);
            }
        }
    }
} finally {
    rmSync(workDir, { recursive: true, force: true });
}
