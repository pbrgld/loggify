/**
 * Runtime adapter for browsers
 * Replaces runtime.ts in the browser build (dist/browser.js, see scripts/build-browser.ts) and exports the same names.
 * Output goes to the browser console: ANSI styles become CSS (%c), objects stay native and expandable, the log type
 * selects the console method (log, debug, info, warn, error), so the DevTools level filter works.
 */
import { toConsoleArguments } from './console-format.js';
import type { OutputLevel, OutputPart, Sink } from './sink.js';
import { fallbackStringWidth, fallbackStripAnsi } from './text.js';
import type { LoggifyRuntime } from './types.js';

export { fallbackStringWidth, graphemes } from './text.js';
export type { Sink } from './sink.js';

export const runtime: LoggifyRuntime = 'browser';

/** Browser name and major version, e.g. "Chrome 143" */
export const runtimeVersion: string = (() => {
    const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    const match = /(Edg|Firefox|Chrome|Version)\/(\d+)/.exec(agent);
    if (!match) return 'unknown';
    const name = match[1] === 'Edg' ? 'Edge' : match[1] === 'Version' ? 'Safari' : match[1];
    return `${name} ${match[2]}`;
})();

export const compatibilityMode: boolean = false;

/** Objects are passed to the console as they are: DevTools shows them expandable */
export const nativeObjects: boolean = true;

export const stripAnsi: (str: string) => string = fallbackStripAnsi;

export const stringWidth: (str: string) => number = fallbackStringWidth;

const encoder = new TextEncoder();

/** Size of a string in UTF-8 bytes */
export function byteLength(str: string): number {
    return encoder.encode(str).length;
}

/** JavaScript heap of the page (Chromium only: performance.memory); undefined in other browsers */
export function memoryUsage(): { heapUsed: number; heapTotal: number; rss?: number } | undefined {
    const memory = (performance as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    return memory ? { heapUsed: memory.usedJSHeapSize, heapTotal: memory.totalJSHeapSize } : undefined;
}

/** Width of banners in the console (the console has no columns) */
export function terminalColumns(): number {
    return 80;
}

/** Browsers read the caller from the formatted stack */
export const useCallSites: (previousPrepare: Function | undefined) => boolean = () => false;

/** Options for rendering objects */
export interface InspectOptions {
    colors: boolean;
    depth: number;
}

/** Objects are shown natively (nativeObjects): only used as a textual fallback */
export const inspect: (value: unknown, options: InspectOptions) => string = (value) => String(value);

/** Generates a unique ID (UUID v4); crypto.randomUUID() exists in secure contexts only (HTTPS, localhost) */
export const randomId: () => string = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** Every current browser console renders CSS styles (%c) */
export function detectColors(): boolean {
    return true;
}

/** Writes every chunk immediately with the console method of its level */
export class ConsoleSink implements Sink {
    write(chunk: string | readonly OutputPart[], level: OutputLevel): void {
        console[level](...toConsoleArguments(chunk));
    }

    flush(): void {
        // Nothing is buffered
    }
}

let consoleSink: ConsoleSink | undefined;

export function getStdoutSink(): Sink {
    return consoleSink ??= new ConsoleSink();
}

/** Reports an internal error; never throws */
export function writeStderr(message: string): void {
    try {
        console.error(message.trimEnd());
    } catch {
        // console not available
    }
}
