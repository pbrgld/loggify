/**
 * Runtime adapter
 * Loggify runs natively on Bun and uses Bun's built-in APIs whenever they are available. When Loggify is loaded by
 * Node.js, the compatibility mode is activated and every Bun API falls back to its Node.js equivalent. All
 * runtime-specific code lives in this file, so the rest of the library stays runtime-agnostic.
 */
import { writeSync } from 'node:fs';
import { inspect as nodeInspect } from 'node:util';

/** Bun exposes a global `Bun` object; Node.js does not */
const bun = typeof Bun !== 'undefined' ? Bun : undefined;

/** Name of the runtime Loggify is executed by */
export const runtime: 'bun' | 'node' = bun ? 'bun' : 'node';

/** Version of the runtime Loggify is executed by */
export const runtimeVersion: string = bun ? bun.version : process.versions.node ?? 'unknown';

/** TRUE when Loggify runs on Node.js and uses the fallback implementations */
export const compatibilityMode: boolean = !bun;

// Matches ANSI/VT escape sequences (CSI, OSC, single-character escapes)
const ANSI_SEQUENCE = /[\u001B\u009B](?:\][^\u0007\u001B]*(?:\u0007|\u001B\\)?|[[()#;?]*(?:\d{1,4}(?:;\d{0,4})*)?[\dA-ORZcf-nqry=><~])/g;

/** Removes all ANSI escape sequences from a string */
export const stripAnsi: (str: string) => string = bun
    ? (str) => bun.stripANSI(str)
    : (str) => str.replace(ANSI_SEQUENCE, '');

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Splits text into graphemes (user-perceived characters, e.g. "👨‍👩‍👧" or "1️⃣" is one grapheme) */
export function graphemes(str: string): string[] {
    const result: string[] = [];
    for (const { segment } of segmenter.segment(str)) result.push(segment);
    return result;
}

// Zero-width graphemes: control characters, combining marks, format characters
const ZERO_WIDTH = /^[\p{Cc}\p{Mn}\p{Me}\p{Cf}]+$/u;
// Emoji rendered as wide: emoji presentation, VS16 (emoji style), keycaps, ZWJ sequences, regional indicator flags
const WIDE_EMOJI = /\p{Emoji_Presentation}|\uFE0F|\u20E3|\u200D|[\u{1F1E6}-\u{1F1FF}]/u;
// East Asian wide and fullwidth characters
const WIDE = /^[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;

/** Visible width of one grapheme (Node.js fallback, matches Bun.stringWidth) */
function graphemeWidth(grapheme: string): number {
    if (grapheme.length === 1) {
        const code = grapheme.charCodeAt(0);
        if (code >= 0x20 && code < 0x7f) return 1;
    }
    if (ZERO_WIDTH.test(grapheme)) return 0;
    if (WIDE_EMOJI.test(grapheme) || WIDE.test(grapheme)) return 2;
    return 1;
}

/** Node.js fallback: visible terminal width of a string, measured per grapheme */
export function fallbackStringWidth(str: string): number {
    const plain = stripAnsi(str);
    // Fast path: printable ASCII only
    if (/^[\x20-\x7e]*$/.test(plain)) return plain.length;
    let width = 0;
    for (const { segment } of segmenter.segment(plain)) width += graphemeWidth(segment);
    return width;
}

/** Visible terminal width of a string: ANSI codes count zero, emojis and wide characters count two */
export const stringWidth: (str: string) => number = bun
    ? (str) => bun.stringWidth(str)
    : fallbackStringWidth;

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

/** Destination for formatted log output */
export interface Sink {
    write(chunk: string): void;
    flush(): void;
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

    write(chunk: string): void {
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
