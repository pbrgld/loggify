/**
 * Output types shared by the runtime adapters (runtime.ts for Bun and Node.js, runtime.browser.ts for browsers)
 */

/** Console method a chunk is written with in the browser; the terminal ignores it */
export type OutputLevel = 'log' | 'debug' | 'info' | 'warn' | 'error';

/** An object shown natively (browser): DevTools renders it expandable instead of as text */
export interface ObjectPart {
    readonly object: unknown;
}

/** Output is text with ANSI codes; in the browser it may contain native objects */
export type OutputPart = string | ObjectPart;

/** Destination for formatted log output */
export interface Sink {
    write(chunk: string | readonly OutputPart[], level: OutputLevel): void;
    flush(): void;
}
