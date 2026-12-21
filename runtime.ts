/**
 * Runtime adapter
 * Loggify runs natively on Bun and uses Bun's built-in APIs whenever they are available. When Loggify is loaded by
 * Node.js, the compatibility mode is activated and every Bun API falls back to its Node.js equivalent. All
 * runtime-specific code lives in this file, so the rest of the library stays runtime-agnostic. The browser build
 * replaces this file with runtime.browser.ts, which exports the same names (see scripts/build-browser.ts).
 */
import { writeSync } from 'node:fs';
import { inspect as nodeInspect } from 'node:util';
import { fallbackStringWidth, fallbackStripAnsi } from './text.js';
import type { LoggifyRuntime } from './types.js';
import type { OutputLevel, OutputPart, Sink } from './sink.js';

export { fallbackStringWidth, graphemes } from './text.js';
export type { Sink } from './sink.js';

/** Bun exposes a global `Bun` object; Node.js does not */
const bun = typeof Bun !== 'undefined' ? Bun : undefined;

/** Name of the runtime Loggify is executed by */
export const runtime: LoggifyRuntime = bun ? 'bun' : 'node';

/** Version of the runtime Loggify is executed by */
export const runtimeVersion: string = bun ? bun.version : process.versions.node ?? 'unknown';

/** TRUE when Loggify runs on Node.js and uses the fallback implementations */
export const compatibilityMode: boolean = !bun;

/** Objects are rendered as text (the browser shows them natively) */
export const nativeObjects: boolean = false;

/** Removes all ANSI escape sequences from a string */
export const stripAnsi: (str: string) => string = bun
    ? (str) => bun.stripANSI(str)
    : fallbackStripAnsi;

/** Visible terminal width of a string: ANSI codes count zero, emojis and wide characters count two */
export const stringWidth: (str: string) => number = bun
    ? (str) => bun.stringWidth(str)
    : fallbackStringWidth;

/** Size of a string in UTF-8 bytes */
export function byteLength(str: string): number {
    return Buffer.byteLength(str, 'utf8');
}

/** Memory usage of the process in bytes */
export function memoryUsage(): { heapUsed: number; heapTotal: number; rss?: number } | undefined {
    return process.memoryUsage();
}

/** Width of the terminal in columns (80 when stdout is not a terminal) */
export function terminalColumns(): number {
    return process.stdout.columns || 80;
}

/**
 * TRUE when the caller can be read with the structured CallSite API: Node.js without source maps and with its default
 * Error.prepareStackTrace (no formatting of the whole stack). Bun, and Node.js with source maps or a custom
 * Error.prepareStackTrace, read the formatted stack so positions stay source-mapped.
 */
export const useCallSites: (previousPrepare: Function | undefined) => boolean = bun
    ? () => false
    : (previousPrepare) => !process.sourceMapsEnabled && (previousPrepare === undefined || previousPrepare.name === 'ErrorPrepareStackTrace');

/** Options for rendering objects */
export interface InspectOptions {
    colors: boolean;
    depth: number;
}

/** Limits that keep rendering of huge objects cheap */
const INSPECT_LIMITS = { maxArrayLength: 100, maxStringLength: 10_000 };

/** Renders any value as readable (and optionally colored) text; never invokes getters */
export const inspect: (value: unknown, options: InspectOptions) => string = bun
    ? (value, options) => bun.inspect(value, { ...options, ...INSPECT_LIMITS })
    : (value, options) => nodeInspect(value, { ...options, ...INSPECT_LIMITS, compact: false, getters: false });

/** Generates a collision-safe, time-ordered unique ID (UUID v7 on Bun, UUID v4 on Node.js) */
export const randomId: () => string = bun
    ? () => bun.randomUUIDv7()
    : () => crypto.randomUUID();

/**
 * Decides whether ANSI colors are written: NO_COLOR (https://no-color.org) disables them, FORCE_COLOR forces them,
 * otherwise colors are used only when stdout is a terminal.
 */
export function detectColors(env: Record<string, string | undefined> = process.env, isTTY: boolean = Boolean(process.stdout?.isTTY)): boolean {
    if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
    if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
    return isTTY;
}

/** Output is written at the latest when this many characters are buffered */
const MAX_BUFFERED_CHARS = 64 * 1024;
/** A reader that does not read for this long is treated as gone; the pending output is dropped */
const STALLED_READER_MS = 10_000;
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

/**
 * File descriptor sink (stdout)
 * Chunks written in the same tick are collected and written with one synchronous write at the end of the tick, or
 * earlier when 64 KB are buffered. Writing synchronously guarantees that no output is lost when the process exits,
 * and it limits the memory: a slow reader slows the writer down (backpressure) instead of filling the memory.
 * A closed reader (EPIPE, e.g. `app | head`) never crashes the application: the output is dropped from then on.
 */
export class FdSink implements Sink {
    private chunks: string[] = [];
    private buffered = 0;
    private scheduled = false;
    /** TRUE when the reader is gone; output is dropped */
    closed = false;
    /** Number of writes dropped because the reader stalled or was gone */
    dropped = 0;
    private readonly flushBound = () => this.flush();

    constructor(private readonly fd: number) {
        process.on('exit', this.flushBound);
    }

    write(chunk: string | readonly OutputPart[], _level?: OutputLevel): void {
        // Objects are rendered as text on this runtime: only strings arrive here
        if (typeof chunk !== 'string') chunk = chunk.filter((part) => typeof part === 'string').join('');
        if (this.closed) {
            this.dropped++;
            return;
        }
        this.chunks.push(chunk);
        this.buffered += chunk.length;
        if (this.buffered >= MAX_BUFFERED_CHARS) this.flush();
        else if (!this.scheduled) {
            this.scheduled = true;
            queueMicrotask(this.flushBound);
        }
    }

    flush(): void {
        this.scheduled = false;
        if (this.chunks.length === 0) return;
        const output = this.chunks.length === 1 ? this.chunks[0]! : this.chunks.join('');
        this.chunks.length = 0;
        this.buffered = 0;
        if (this.closed) {
            this.dropped++;
            return;
        }
        this.writeAll(Buffer.from(output));
    }

    private writeAll(data: Uint8Array): void {
        let offset = 0;
        let stalledSince = 0;
        while (offset < data.length) {
            try {
                offset += writeSync(this.fd, data, offset, data.length - offset);
                stalledSince = 0;
            } catch (error) {
                const code = (error as { code?: string }).code;
                // Non-blocking pipe is full: wait for the reader
                if (code === 'EAGAIN' || code === 'EWOULDBLOCK') {
                    const now = Date.now();
                    if (stalledSince === 0) stalledSince = now;
                    else if (now - stalledSince > STALLED_READER_MS) {
                        this.dropped++;
                        return;
                    }
                    Atomics.wait(sleepCell, 0, 0, 1);
                    continue;
                }
                // EPIPE, EBADF, ...: the reader is gone
                this.closed = true;
                this.dropped++;
                return;
            }
        }
    }
}

let stdoutSink: FdSink | undefined;

/** Shared standard output sink: one per process, so the order of lines is kept across Loggify instances */
export function getStdoutSink(): FdSink {
    return stdoutSink ??= new FdSink(1);
}

/** Writes a message to stderr; never throws */
export function writeStderr(message: string): void {
    try {
        writeSync(2, message);
    } catch {
        // stderr not writable
    }
}
