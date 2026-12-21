/**
 * ^Console class
 * This is a common library that handels all console operations. It's purpose is to provide a fast and powerful package
 * of methods and features that allows to go from zero to hero in no time using standards accross all projects.
 * Loggify runs natively on Bun; on Node.js the compatibility mode is used (see runtime.ts). The browser build uses this
 * file as well, with runtime.browser.ts and loki.browser.ts in place of runtime.ts and loki.ts.
 */
import { ansiCodes } from './ansi.js';
import { emojis } from './emojis.js';
import {
    RESET, ansiOf, closeStyle, createStyleTemplate, expandStyles, formatDate, formatDuration, formatTime, indentContinuation,
    padEndAnsiSafe, renderMarkup, replaceAnsi, safeStringify, sanitize, sanitizeInline, sizeOf, truncateUtf8, wrapAnsi,
    type StyleTemplate,
} from './format.js';
import { GrafanaLokiClient, buildLokiLine } from './loki.js';
import {
    compatibilityMode, detectColors, getStdoutSink, inspect, memoryUsage, nativeObjects, randomId, runtime, runtimeVersion, stripAnsi,
    terminalColumns, useCallSites, writeStderr, type Sink,
} from './runtime.js';
import type { OutputLevel, OutputPart } from './sink.js';
import type {
    BannerContent, BannerOptions, ConstructorOptions, ContextMode, FlushOptions, GrafanaLoki, GrafanaLokiEntry,
    GrafanaLokiLabels, LogConsoleOptions, LogLevel, LoggifyRuntime, LogType, LogTypeBadge,
} from './types.js';

export type * from './types.js';
export { formatDuration, safeStringify } from './format.js';
export { stringWidth, stripAnsi } from './runtime.js';

/** Default line level per log type: errors are always shown, warnings from "minimal", everything else at "full" */
function defaultLineLevel(type: LogType | undefined): number {
    if (type === 'error') return LEVEL_RANK.off;
    if (type === 'warn' || type === 'warning') return LEVEL_RANK.minimal;
    return LEVEL_RANK.full;
}

/**
 * Todo section
 */
//TODO: Prepare everything to make everything v1.0.0 ready
//TODO: Constructor: implement default ANSI default color&style

/** Console method of a log type in the browser (DevTools level filter); the terminal ignores it */
function outputLevel(type: LogType | undefined): OutputLevel {
    if (type === undefined) return 'log';
    if (type === 'error') return 'error';
    if (type === 'warn' || type === 'warning') return 'warn';
    if (type === 'info') return 'info';
    if (type === 'debug') return 'debug';
    return 'log';
}

/** Severity of console methods: a context is written with the most severe method of its lines */
const OUTPUT_SEVERITY: Record<OutputLevel, number> = { debug: 0, log: 1, info: 1, warn: 2, error: 3 };

/** Numeric log levels: a line is rendered when its level is lower than or equal to the instance level */
/** Firefox and Safari have no Error.stackTraceLimit: never create it there */
const HAS_STACK_TRACE_LIMIT = 'stackTraceLimit' in Error;

const LEVEL_RANK: Record<LogLevel, number> = { off: 0, minimal: 1, full: 2 };

/** Indentation of continuation lines and rendered objects */
const INDENT = '         ';

/** Badge colors and labels of the fixed log types for the modes tiny, mini and full */
const BADGES: Record<string, { color: string; label: string }> = {
    okay: { color: 'green', label: 'OKAY' },
    success: { color: 'green', label: 'SUCCESS' },
    info: { color: 'cyan', label: 'INFO' },
    debug: { color: 'blue', label: 'DEBUG' },
    warn: { color: 'yellow', label: 'WARNING' },
    warning: { color: 'yellow', label: 'WARNING' },
    error: { color: 'red', label: 'ERROR' },
    create: { color: 'green', label: 'CREATE' },
    add: { color: 'green', label: 'ADD' },
    remove: { color: 'brightRed', label: 'REMOVE' },
    metrics: { color: 'brightMagenta', label: 'METRICS' },
    init: { color: 'orange', label: 'INIT' },
    finished: { color: 'gray', label: 'FINISHED' },
};

/** A context collects log lines in memory until it is flushed */
interface ContextRecord {
    title: string | undefined;
    mode: ContextMode;
    color: string;
    start: number;
    end: number;
    /** Rendered output; an array holds native objects (browser) */
    logs: Array<string | OutputPart[]>;
    /** TRUE when logs holds native objects */
    native: boolean;
    /** Console method the context is written with: the most severe of its lines */
    level: OutputLevel;
    chars: number;
    dropped: number;
    /** Lines for GrafanaLoki; sent when the context is flushed, dropped when it is discarded */
    loki: Array<{ line: string; labels: GrafanaLokiLabels; ts: string }>;
}

/**
 * Console class
 */
const MEMORY_REFRESH_MS = 100;
const CALLER_CACHE_SIZE = 1000;

type CallerLocation = {
    function: string | null;
    file: string;
    fileName: string;
    line: number;
    column: number;
    /** Rendered caller information, with and without function: cached with the location */
    text: string | undefined;
    textWithoutFunction: string | undefined;
};

const returnCallSites = (_: Error, callSites: NodeJS.CallSite[]) => callSites;
const frameHolder: { stack?: unknown } = {};

/** Caller information segment: file, line and (optionally) function */
function renderCaller(location: CallerLocation, withFunction: boolean): string {
    const functionInfo = withFunction && location.function ? `${ansiCodes.brightMagenta}(Func:${location.function})${RESET}` : '';
    return `${ansiCodes.blue}${location.fileName}${RESET}:${ansiCodes.yellow}${location.line}${RESET}${functionInfo} `;
}

/** File name of a path or URL; the query and hash of a URL (e.g. "app.ts?t=1700000000") are removed */
function fileNameOf(file: string): string {
    const path = /^[a-z][\w+.-]*:\/\//i.test(file) ? file.replace(/[?#].*$/, '') : file;
    return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/**
 * Parses a stack frame: V8/Bun ("at func (file:1:2)", "at file:1:2") and Firefox/Safari ("func@file:1:2") format.
 * Function and file names are sanitized, as they can contain control characters (computed names).
 */
function parseFrame(frame: string): CallerLocation | null {
    const location = (func: string | undefined, file: string, line: string, column: string): CallerLocation =>
        ({ function: func ? sanitizeInline(stripAnsi(func)) : null, file, fileName: sanitizeInline(stripAnsi(fileNameOf(file))), line: Number(line), column: Number(column), text: undefined, textWithoutFunction: undefined });

    const withFunction = /^\s*(?:at )?(.+?) \((.+):(\d+):(\d+)\)$/.exec(frame);
    if (withFunction) return location(withFunction[1], withFunction[2]!, withFunction[3]!, withFunction[4]!);
    if (!/^\s*at /.test(frame)) {
        const gecko = /^(.*?)@(.+):(\d+):(\d+)$/.exec(frame);
        if (gecko) return location(gecko[1], gecko[2]!, gecko[3]!, gecko[4]!);
    }
    const withoutFunction = /^\s*(?:at )?(.+):(\d+):(\d+)$/.exec(frame);
    if (withoutFunction) return location(undefined, withoutFunction[1]!, withoutFunction[2]!, withoutFunction[3]!);
    return null;
}

export class Loggify {
    private logLevel: LogLevel = 'full';
    private logTimestamp: boolean = true;
    private logTimestampType: string = 'time';
    private logTypeBadge: LogTypeBadge = 'emoji';
    private logCallerInformation: boolean = false;
    private memoryCache: { at: number; text: string } | undefined;
    private readonly callerCache = new Map<string, CallerLocation | null>();
    private readonly styles = new Map<string, StyleTemplate>();
    private logCallerCallStackLevel: number = 3;
    private logMemory: boolean = true;
    private syncOutput: boolean = false;
    private objectDepth: number = 10;
    private maxContexts: number = 1000;
    private maxLogsPerContext: number = 10_000;
    private maxCharsPerContext: number = 1024 * 1024;
    private logObjectSize: boolean = true;
    private colors: boolean = detectColors();
    private logBuffer = new Map<string | symbol, ContextRecord>();
    /** Contexts whose lines were all below the log level: flush() returns false for them without an error */
    private filteredContexts = new Set<string | symbol>();
    private badgeCache = new Map<string, string>();
    private sink: Sink = getStdoutSink();
    private loki: GrafanaLokiClient | undefined;

    /** Runtime Loggify is executed by: 'bun' (native), 'node' (compatibility mode) or 'browser' (browser build) */
    public readonly runtime: LoggifyRuntime = runtime;

    /**
     * Initializing the log class to be used over console.log, as it should hopefully be faster and less resource
     * demanding, while supporting quite some nice features, such as ANSI coloring and styling without requiring third
     * party packages.
     * @param {ConstructorOptions} options Constructor Options
     */
    constructor(options?: ConstructorOptions) {
        // Init/set class
        if (options?.logLevel && Object.hasOwn(LEVEL_RANK, options.logLevel)) this.logLevel = options.logLevel;
        if (typeof options?.logTypeBadge === 'string') this.logTypeBadge = options.logTypeBadge;
        if (typeof options?.logTimestamp?.enabled === 'boolean') this.logTimestamp = options.logTimestamp.enabled;
        if (typeof options?.logTimestamp?.mode === 'string') this.logTimestampType = options.logTimestamp.mode;
        if (typeof options?.logCallerInformation === 'boolean') this.logCallerInformation = options.logCallerInformation;
        if (Number.isInteger(options?.callerStackLevel) && options!.callerStackLevel! >= 0) this.logCallerCallStackLevel = options!.callerStackLevel!;
        if (typeof options?.logMemoryUsage === 'boolean') this.logMemory = options.logMemoryUsage;
        if (typeof options?.syncOutput === 'boolean') this.syncOutput = options.syncOutput;
        if (Number.isInteger(options?.objectDepth) && options!.objectDepth! >= 0) this.objectDepth = options!.objectDepth!;
        if (Number.isInteger(options?.contextLimits?.maxContexts) && options!.contextLimits!.maxContexts! > 0) this.maxContexts = options!.contextLimits!.maxContexts!;
        if (Number.isInteger(options?.contextLimits?.maxLogsPerContext) && options!.contextLimits!.maxLogsPerContext! > 0) this.maxLogsPerContext = options!.contextLimits!.maxLogsPerContext!;
        if (Number.isInteger(options?.contextLimits?.maxCharsPerContext) && options!.contextLimits!.maxCharsPerContext! > 0) this.maxCharsPerContext = options!.contextLimits!.maxCharsPerContext!;
        if (typeof options?.logObjectSize === 'boolean') this.logObjectSize = options.logObjectSize;
        if (typeof options?.colors === 'boolean') this.colors = options.colors;
        if (options?.styles) for (const [name, template] of Object.entries(options.styles)) this.defineStyle(name, template);

        // Output (info)
        if (options?.initSilent !== true) {
            this.printInit();
        }

        // Initialize GrafanaLoki
        if (options?.grafanaLoki) {
            this.grafanaLokiInit(options.grafanaLoki);
        }
    }

    /** Logs the current initialization and setup of Loggify; called from the constructor */
    private printInit() {
        // Buffered in a frameless context: one write, i.e. one entry in the browser console
        const id = Symbol('init');
        const opts: LogConsoleOptions = { logLevel: 'off', callerInformation: { overwriteCallerStackLevel: this.logCallerCallStackLevel + 2 }, grafanaLoki: { doNotPush: true }, context: { id, mode: 'off' } };
        this.console(`╭ Loggify (@pbrgld/loggify) loaded [ansi:reset]`, `init`, opts);
        this.console(`├─── Runtime: [ansi:magenta]${runtime} ${runtimeVersion}[ansi:reset] ${runtime === 'browser' ? '[ansi:green](browser build)[ansi:reset]' : compatibilityMode ? '[ansi:yellow](compatibility mode)[ansi:reset]' : '[ansi:green](native)[ansi:reset]'}`, undefined, opts);
        this.console(`├─── Colors: [ansi:magenta]${this.colors}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log level: [ansi:magenta]${this.logLevel}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log timestamp: [ansi:magenta]${this.logTimestamp}[ansi:reset]`, undefined, opts);
        if (this.logTimestamp) this.console(`├─── Timestamp format: [ansi:magenta]${this.logTimestampType}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log type badge: [ansi:magenta]${this.logTypeBadge}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log caller information: [ansi:magenta]${this.logCallerInformation}[ansi:reset]`, undefined, opts);
        this.console(`├─── Default caller information level: [ansi:magenta]${this.logCallerCallStackLevel}[ansi:reset]`, undefined, opts);
        this.console(`╰─── Log memory usage: [ansi:magenta]${this.logMemory}[ansi:reset]`, undefined, opts);
        if (this.logBuffer.has(id)) this.flushContext(id, false);
    }

    /**
     * Get current log level
     */
    public get currentLogLevel(): LogLevel {
        return this.logLevel;
    }

    /**
     * Defines (or replaces) a style template: `[style:name]text[/style]` then applies the whole template with one tag.
     * The template is markup like in log messages: `[ansi:...]` styles and `[emoji:...]` icons.
     * @example loggify.defineStyle("file", "[emoji:upload] [ansi:bold][ansi:white][ansi:underline]");
     *          loggify.console("Saved [style:file]report.pdf[/style]");
     */
    defineStyle(name: string, template: string): this {
        this.styles.set(name, createStyleTemplate(name, template));
        return this;
    }

    /** Renders style templates, [ansi:...] and [emoji:...] markup */
    private markup(str: string): string {
        return renderMarkup(expandStyles(str, this.styles));
    }

    /** Method to set/change the log level */
    setLogLevel(logLevel: LogLevel) {
        // Save current log level
        const currentLogLevel: string = this.logLevel;

        //! Unknown log level
        if (!Object.hasOwn(LEVEL_RANK, logLevel)) {
            this.console(`Loggify @LogLevel: unknown log level "${String(logLevel)}"`, 'error', { logLevel: 'off', callerInformation: { overwriteCallerStackLevel: this.logCallerCallStackLevel + 1 } });
            return false;
        }

        // Log Level has been changed
        if (currentLogLevel != logLevel) {
            this.logLevel = logLevel;
            this.console(`Loggify @LogLevel: "[ansi:brightBlue]${currentLogLevel}[ansi:reset]" => "[ansi:brightGreen]${this.logLevel}[ansi:reset]"`, 'info', { logLevel: 'off', callerInformation: { overwriteCallerStackLevel: this.logCallerCallStackLevel + 1 } });
            return true;
        }

        // No change required - new value equals current value
        else {
            this.console(`Loggify @LogLevel: already set to "${logLevel}"`, 'warn', { logLevel: 'minimal', callerInformation: { overwriteCallerStackLevel: this.logCallerCallStackLevel + 1 } });
            return false;
        }
    }

    /**
     * Initialize Grafana Loki. The options object is not modified. The connection is tested in the background; log
     * lines logged meanwhile are queued.
     */
    grafanaLokiInit(options: GrafanaLoki) {
        // Replacing the client: send what the old one still holds, then stop it
        if (this.loki) void this.loki.close();
        this.loki = new GrafanaLokiClient(options, (message, type, level) => {
            this.console(message, type, { logLevel: level, callerInformation: { hideCallerInformation: true }, grafanaLoki: { doNotPush: true } });
        });
    }

    /**
     * Test connection to Grafana Loki will test the server and port settings provided as well as user and password or
     * bearer token.
     * @returns {Boolean} TRUE in case of success, otherwise FALSE
     */
    async grafanaLokiTestConnection(): Promise<boolean> {
        if (!this.loki) {
            this.console('GrafanaLoki: [ansi:red]Not initialized![ansi:reset] Cannot test connection!', 'error', { logLevel: 'off', grafanaLoki: { doNotPush: true } });
            return false;
        }
        this.loki.status = 'connecting';
        this.loki.ready = this.loki.testConnection();
        return this.loki.ready;
    }

    /**
     * Pushes entries directly (not batched) to the connected GrafanaLoki server. The entries are not modified.
     * @param {GrafanaLokiEntry} entries Records to push. TS (nanoseconds) is set automatically if not provided. Objects are serialized to JSON
     * @param {GrafanaLokiLabels} labels Labels of the stream, merged with the global labels (local labels win)
     * @param {any} options { silent: true } suppresses console output
     * @returns {Boolean} TRUE when Loki accepted the entries
     */
    async grafanaLokiPush(entries: Array<GrafanaLokiEntry>, labels?: GrafanaLokiLabels, options?: { silent?: boolean }): Promise<boolean> {
        if (!this.loki) {
            if (options?.silent !== true) this.console(`GrafanaLoki: [ansi:red]Cannot push![ansi:reset] No connection setup!`, 'error', { grafanaLoki: { doNotPush: true } });
            return false;
        }
        return this.loki.push(entries, labels, options?.silent === true);
    }

    /**
     * Sends all log lines queued for GrafanaLoki immediately. Call it before ending the process with process.exit().
     * @returns {Boolean} TRUE when all queued lines were delivered (or nothing was queued)
     */
    async grafanaLokiFlush(): Promise<boolean> {
        return this.loki ? this.loki.flush() : true;
    }

    /**
     * Ends logging gracefully: renders all open contexts, writes pending output and sends all lines queued for
     * GrafanaLoki (one final attempt). Call it on shutdown, e.g. in a SIGTERM handler, before the process exits.
     * @returns {Boolean} TRUE when all GrafanaLoki lines were delivered (or GrafanaLoki is not used)
     */
    async close(): Promise<boolean> {
        for (const id of [...this.logBuffer.keys()]) this.flushContext(id, false, 'flushed on close');
        this.filteredContexts.clear();
        this.sink.flush();
        return this.loki ? this.loki.close() : true;
    }

    /** State of the GrafanaLoki connection: status, message, server info and the number of dropped log lines */
    get grafanaLokiStatus() {
        const loki = this.loki;
        return loki ? { status: loki.status, message: loki.message, serverInfo: loki.serverInfo, pending: loki.pending, dropped: loki.dropped } : undefined;
    }

    /** Renders the log type badge; fixed types are cached, custom types are rendered on each call */
    private renderBadge(type: LogType | undefined): string {
        const key = type ?? '';
        const cached = this.badgeCache.get(key);
        if (cached !== undefined) return cached;

        let badge: string;
        const custom = key.startsWith('custom=') ? this.parseCustomType(key) : undefined;

        if (this.logTypeBadge === 'off') badge = '';
        else if (this.logTypeBadge === 'emoji') {
            badge = `${Object.hasOwn(emojis, key) ? emojis[key as keyof typeof emojis] : '  '} `;
        }
        else if (this.logTypeBadge === 'tiny' || this.logTypeBadge === 'mini') {
            const spacer = this.logTypeBadge === 'mini' ? '   ' : ' ';
            const style = custom ? custom.style : BADGES[key] ? `${ansiOf(BADGES[key].color)}${ansiCodes.inverse}` : '';
            badge = `${style}${spacer}${RESET} `;
        }
        else {
            const label = custom ? `${custom.style}${custom.label}` : BADGES[key] ? `${ansiOf(BADGES[key].color)}${ansiCodes.inverse}${BADGES[key].label}` : '';
            badge = `${padEndAnsiSafe(label, 11, ' ', true)}${RESET} `;
        }

        if (!custom && this.badgeCache.size < 256) this.badgeCache.set(key, badge);
        return badge;
    }

    /** Parses "custom=<style>=<label>", "custom=<label>" or "custom=<style>" */
    private parseCustomType(type: string): { style: string; label: string } {
        const rest = type.slice('custom='.length);
        const separator = rest.indexOf('=');
        if (separator >= 0) return { style: replaceAnsi(sanitizeInline(rest.slice(0, separator))), label: sanitizeInline(rest.slice(separator + 1)) };
        if (rest.startsWith('[ansi:')) return { style: replaceAnsi(sanitizeInline(rest)), label: '' };
        return { style: '', label: sanitizeInline(rest) };
    }

    /** Memory usage segment */
    private renderMemory(): string {
        // Reading the memory usage costs about as much as a whole log line: refresh at most every 100 ms
        const now = performance.now();
        if (this.memoryCache && now - this.memoryCache.at < MEMORY_REFRESH_MS) return this.memoryCache.text;
        // The browser reports the JavaScript heap only (Chromium), other browsers report nothing
        const usage = memoryUsage();
        const { gray, cyan, brightBlue, white } = ansiCodes;
        const rss = usage?.rss !== undefined ? `${gray}|${RESET}${white}${(usage.rss / 1048576).toFixed(2)}MB${RESET}` : '';
        const text = usage ? `${gray}[${RESET}${cyan}${(usage.heapUsed / 1048576).toFixed(2)}MB${RESET}${gray} of ${RESET}${brightBlue}${(usage.heapTotal / 1048576).toFixed(2)}MB${RESET}${rss}${gray}]${RESET} ` : '';
        this.memoryCache = { at: now, text };
        return text;
    }

    /** Returns the context of a log line and creates it on first use */
    private openContext(id: string | symbol, options: NonNullable<LogConsoleOptions['context']>): ContextRecord {
        let context = this.logBuffer.get(id);
        const now = performance.now();

        if (!context) {
            // Protect memory: flush the oldest context when too many contexts are open
            if (this.logBuffer.size >= this.maxContexts) {
                const oldest = this.logBuffer.keys().next().value!;
                this.flushContext(oldest, false, 'auto-flushed: context limit reached');
            }

            const mode: ContextMode = options.mode ?? 'full';
            const color = options.color ?? 'orange';
            const title = options.title === undefined ? undefined : sanitizeInline(String(options.title));
            const start = options.start ?? now;
            context = { title, mode, color, start, end: start, logs: [], native: false, level: 'debug', chars: 0, dropped: 0, loki: [] };
            this.logBuffer.set(id, context);
            this.filteredContexts.delete(id);

            const name = closeStyle(this.markup(title ?? `contextId: ${sanitizeInline(String(id))}`));
            const style = ansiOf(color);
            if (mode === 'full') context.logs.push(`${style}╔═══════════════< Context start: ${name}${RESET}\n`);
            else if (mode === 'startEnd') context.logs.push(`${style}<───────────────| Context start: ${name}${RESET}${style} |───────────────>${RESET}\n`);
        }

        // End time: always the latest log of the context (or the explicitly provided end)
        context.end = options.end ?? now;
        return context;
    }

    /** Remembers a context that only received filtered lines, bounded like the open contexts */
    private rememberFilteredContext(id: string | symbol): void {
        if (this.filteredContexts.has(id)) return;
        if (this.filteredContexts.size >= this.maxContexts) this.filteredContexts.delete(this.filteredContexts.values().next().value!);
        this.filteredContexts.add(id);
    }

    /** Adds output to a context, respecting the line limit */
    private pushToContext(context: ContextRecord, output: string | OutputPart[], level: OutputLevel): void {
        const chars = typeof output === 'string' ? output.length : output.reduce((sum, part) => sum + (typeof part === 'string' ? part.length : 0), 0);
        if (context.logs.length < this.maxLogsPerContext && context.chars + chars <= this.maxCharsPerContext) {
            context.logs.push(output);
            context.chars += chars;
            if (typeof output !== 'string') context.native = true;
        }
        else context.dropped++;
        // Dropped lines count too: a context with a dropped error is still written as an error
        if (OUTPUT_SEVERITY[level] > OUTPUT_SEVERITY[context.level]) context.level = level;
    }

    /** Writes output to stdout (browser: to the console with the method of the level) */
    private write(output: string | OutputPart[], level: OutputLevel): void {
        let chunk: string | OutputPart[] = output;
        if (!this.colors) chunk = typeof output === 'string' ? stripAnsi(output) : output.map((part) => (typeof part === 'string' ? stripAnsi(part) : part));
        this.sink.write(chunk, level);
        if (this.syncOutput) this.sink.flush();
    }

    /**
     * Console output
     * Based on the log level and the type lines will be added to the console. Loggify never throws: an internal error
     * is reported to stderr and the call returns FALSE.
     * @param {String} message Message you want to display - can contain ANSI colors and styling
     * @param {String} type Type of styling to be applied to output (e.g. info, error, success, debug, etc ...)
     * @param {Object} options Set of options to be applied to the output (e.g. timestamp: true)
     * @param {Object} object Along with the message provide an object to be displayed within the output
     * @returns {Boolean} TRUE when the line was logged, FALSE when it was filtered by the log level
     */
    console(input?: unknown, type?: LogType, options?: LogConsoleOptions, object?: unknown): boolean {
        try {
            // Log level control: explicit line level, otherwise derived from the log type
            const lineLevel = options?.logLevel !== undefined && Object.hasOwn(LEVEL_RANK, options.logLevel) ? LEVEL_RANK[options.logLevel] : defaultLineLevel(type);
            if (lineLevel > LEVEL_RANK[this.logLevel]) {
                const filteredId = options?.context?.id;
                if (filteredId !== undefined && filteredId !== '' && !this.logBuffer.has(filteredId)) this.rememberFilteredContext(filteredId);
                return false;
            }

            // Auto-Handle Object as a message and check message for a string
            let message: string;
            if (input === null) message = '[ansi:blue][ansi:italic]null[ansi:reset]';
            else if (typeof input === 'string') message = sanitize(input);
            else if (typeof input === 'object') {
                object = input;
                message = 'Found object in message => object:';
            }
            else if (typeof input === 'number' || typeof input === 'bigint') message = `[ansi:yellow]${input}${typeof input === 'bigint' ? 'n' : ''}[ansi:reset]`;
            else if (typeof input === 'undefined') message = '[ansi:gray][ansi:italic]undefined[ansi:reset]';
            else if (typeof input === 'boolean') message = `[ansi:magenta][ansi:italic]${input}[ansi:reset]`;
            else {
                message = `Invalid data type [ansi:red]"${typeof input}"[ansi:reset] for message! Must be either string, number or object`;
                type = 'error';
            }

            // Context
            const contextId = options?.context?.id;
            const context = contextId !== undefined && contextId !== '' ? this.openContext(contextId, options!.context!) : undefined;
            const contextFrame = context?.mode === 'full' ? `${ansiOf(context.color)}║${RESET} ` : '';

            // Log type badge
            const typeTag = this.renderBadge(type);

            // Option: Timestamp
            let timestamp = '';
            if (this.logTimestamp || options?.timestamp) {
                const now = Date.now();
                const time = this.logTimestampType === 'dateTime' ? `${formatDate(now)} ${formatTime(now)}` : formatTime(now);
                timestamp = `${ansiCodes.gray}~${time}~${RESET} `;
            }

            // Caller information
            let callerInformation = '';
            if ((this.logCallerInformation || options?.callerInformation?.forceCallerInformation) && !options?.callerInformation?.hideCallerInformation) {
                const location = this.callerLocation(options?.callerInformation?.overwriteCallerStackLevel ?? this.logCallerCallStackLevel);
                if (location) {
                    // Rendered once per call site (the location is cached)
                    if (options?.callerInformation?.hideFunctionInfo) callerInformation = location.textWithoutFunction ??= renderCaller(location, false);
                    else callerInformation = location.text ??= renderCaller(location, true);
                }
                else callerInformation = `${ansiCodes.red}Caller unknown!${RESET} `;
            }

            // Memory usage
            const memory = this.logMemory ? this.renderMemory() : '';

            // Badge
            let badge = '';
            if (options?.badge?.label) {
                const { color, inverse, label } = options.badge;
                badge = `${ansiOf(color)}${inverse ? `${ansiCodes.inverse} ` : ''}${closeStyle(this.markup(sanitizeInline(String(label))))}${inverse ? ' ' : ''}${RESET} `;
            }

            // Render message
            let output = '';
            let parts: OutputPart[] | undefined;
            if (message) {
                message = closeStyle(this.markup(message));

                // Metrics: prefix duration
                if (options?.metrics?.start && options?.metrics?.end) {
                    message = `${ansiCodes.gray}[${RESET}${ansiCodes.magenta}Duration: ${RESET}${formatDuration(options.metrics.end - options.metrics.start)}${ansiCodes.gray}]${RESET} ${message}`;
                }
                if (options?.metrics?.duration) {
                    message = `${ansiCodes.gray}[${RESET}${ansiCodes.magenta}Duration: ${RESET}${formatDuration(options.metrics.duration)}${ansiCodes.gray}]${RESET} ${message}`;
                }

                output = `${contextFrame}${typeTag}${timestamp}${memory}${badge}${callerInformation}${indentContinuation(message, contextFrame + INDENT)}\n`;
            }

            // Render object (written together with its message: one entry in the browser console)
            let objectJson: string | undefined;
            if (object !== null && typeof object === 'object') {
                const linePrefix = `${contextFrame}${INDENT}`;
                const sendToLoki = this.loki?.active === true && options?.grafanaLoki?.doNotPush !== true;
                if (this.logObjectSize || sendToLoki) objectJson = safeStringify(object, 0);
                let sizeInfo = '';
                if (this.logObjectSize) {
                    const objectInfo = sizeOf(objectJson!);
                    sizeInfo = `${linePrefix}${ansiCodes.gray}Object has "${objectInfo.chars}" characters with a total size of ${objectInfo.size} ${RESET}\n`;
                }
                if (nativeObjects) parts = [`${output}${linePrefix}`, { object }, `\n${sizeInfo}`];
                else {
                    // sanitize() removes bidi overrides that the inspector prints unescaped
                    const objectFormatted = sanitize(inspect(object, { colors: this.colors, depth: this.objectDepth }));
                    output += `${linePrefix}${objectFormatted.replaceAll('\n', `\n${linePrefix}`)}\n${sizeInfo}`;
                }
            }

            const chunk = parts ?? output;
            if (chunk !== '') {
                const level = outputLevel(type);
                if (context) this.pushToContext(context, chunk, level);
                else this.write(chunk, level);
            }

            // Push to GrafanaLoki (context lines are sent when the context is flushed)
            if (this.loki?.active && options?.grafanaLoki?.doNotPush !== true) {
                const line = buildLokiLine(message ? stripAnsi(message) : undefined, objectJson, contextId, this.loki.maxLineBytes);
                const labels: GrafanaLokiLabels = { level: type, ...options?.grafanaLoki?.labels };
                if (options?.grafanaLoki?.levelOverwrite) labels.level = options.grafanaLoki.levelOverwrite;
                if (context) {
                    if (context.loki.length < this.maxLogsPerContext) context.loki.push({ line, labels, ts: `${Date.now()}000000` });
                }
                else this.loki.enqueue(line, labels);
            }

            return true;
        }
        catch (error) {
            // A logger must never crash the application
            writeStderr(`[Loggify] Internal error while logging: ${String(error)}\n`);
            return false;
        }
    }

    /**
     * Renders a banner with a frame over the full width of the terminal. Long lines are wrapped by visible width;
     * styles continue on the next line and never leak into the frame.
     */
    banner(content: string | BannerContent, options?: BannerOptions) {
        // Inside a context the banner is buffered and rendered with the context when it is flushed
        const contextId = options?.context?.id;
        const context = contextId !== undefined && contextId !== '' ? this.openContext(contextId, options!.context!) : undefined;
        const prefix = context?.mode === 'full' ? `${ansiOf(context.color)}║${RESET} ` : '';

        const width = Math.max(10, terminalColumns() - (prefix ? 2 : 0));
        const frameStyle = ansiOf(options?.frame?.color ?? 'brightWhite') || ansiCodes.brightWhite;
        const border = `${frameStyle}│${RESET}`;

        // Upgrade content string to object
        const banner: BannerContent = typeof content === 'string' ? { title: content } : content;

        const frameTop = `${frameStyle}╒${'═'.repeat(width - 2)}╕${RESET}`;
        const frameSpacer = `${border}${' '.repeat(width - 2)}${border}`;
        const frameBottom = `${frameStyle}╘${'═'.repeat(width - 2)}╛${RESET}`;
        const lines: string[] = [frameTop];

        // Title: centered, wrapped when wider than the frame
        if (banner.title) {
            for (const line of wrapAnsi(this.markup(sanitizeInline(banner.title)), width - 2, true)) {
                lines.push(`${border}${padEndAnsiSafe(line, width - 2, ' ', true)}${border}`);
            }
        }
        else lines.push(frameSpacer);

        // Description: tabs become 4 spaces, leading spaces of source indentation are removed
        if (banner.description) {
            const description = sanitize(banner.description)
                .split('\n')
                .map((line) => line.replace(/^ +/, '').replaceAll('\t', '    '))
                .join('\n');
            lines.push(frameSpacer);
            for (const line of wrapAnsi(this.markup(description), width - 4, true)) {
                lines.push(`${border} ${padEndAnsiSafe(line, width - 4)} ${border}`);
            }
            lines.push(frameSpacer);
        }

        lines.push(frameBottom);
        const output = `${prefix}${lines.join(`\n${prefix}`)}\n`;
        if (context) this.pushToContext(context, output, 'log');
        else this.write(output, 'log');
    }

    /**
     * Reads the call stack to find where a log has been called from.
     * @param {number} depth Level of the stack to read: 1 = this method, 2 = console(), 3 = caller of console()
     * @returns {Object} Function, file, line and column, or null when the level does not exist
     */
    private callerLocation(depth: number): CallerLocation | null {
        if (!Number.isInteger(depth) || depth < 1) return null;

        // Capture inline (no helper frame) and only the frames that are needed; frame 1 is this method.
        // Node.js without source maps and with its default Error.prepareStackTrace uses the structured CallSite API
        // (no formatting of the whole stack, see useCallSites); Bun, browsers, and Node.js with source maps or a custom
        // Error.prepareStackTrace read the formatted stack so positions stay source-mapped.
        // Error.prepareStackTrace and Error.stackTraceLimit are global: always restore them, even if capturing throws
        let frame: string | undefined;
        const previousLimit = Error.stackTraceLimit;
        const previousPrepare = Error.prepareStackTrace;
        try {
            if (HAS_STACK_TRACE_LIMIT) Error.stackTraceLimit = depth;
            if (compatibilityMode && useCallSites(previousPrepare)) {
                Error.prepareStackTrace = returnCallSites;
                Error.captureStackTrace(frameHolder);
                const callSites = frameHolder.stack;
                frameHolder.stack = undefined;
                if (Array.isArray(callSites)) frame = (callSites as NodeJS.CallSite[])[depth - 1]?.toString();
            }
            else {
                // A custom Error.prepareStackTrace may return anything: only a string is a readable stack
                const stack: unknown = new Error().stack;
                if (typeof stack === 'string') {
                    // V8 and Bun: line 0 is "Error", line n is frame n. Firefox and Safari: no header, line n - 1 is
                    // frame n. The line is the cache key, parseFrame strips "at "
                    let start = 0;
                    const skip = stack.startsWith('Error\n') ? depth : depth - 1;
                    for (let i = 0; i < skip; i++) {
                        start = stack.indexOf('\n', start) + 1;
                        if (start === 0) break;
                    }
                    if (start > 0 || skip === 0) {
                        const end = stack.indexOf('\n', start);
                        frame = stack.slice(start, end === -1 ? undefined : end);
                    }
                }
            }
        }
        finally {
            if (Error.prepareStackTrace !== previousPrepare) Error.prepareStackTrace = previousPrepare;
            if (HAS_STACK_TRACE_LIMIT) Error.stackTraceLimit = previousLimit;
        }
        if (frame === undefined) return null;

        // Parsing and path handling are cached per call site; the frame text includes file, line and column
        let location = this.callerCache.get(frame);
        if (location === undefined) {
            location = parseFrame(frame);
            if (this.callerCache.size >= CALLER_CACHE_SIZE) this.callerCache.clear();
            this.callerCache.set(frame, location);
        }
        return location;
    }

    /**
     * Generates a unique context ID to be used grouping functions and parallel executions together
     * @returns {String} Unique context ID (UUID v7 on Bun, UUID v4 on Node.js)
     */
    generateContextId(): string {
        return randomId();
    }

    /** Renders a context to stdout (unless discarded) and removes it from the log buffer */
    private flushContext(contextId: string | symbol, discard: boolean, note?: string): void {
        const context = this.logBuffer.get(contextId)!;
        this.logBuffer.delete(contextId);
        if (discard) return;

        if (this.loki?.active) for (const entry of context.loki) this.loki.enqueue(entry.line, entry.labels, entry.ts);

        const style = ansiOf(context.color);
        const name = closeStyle(this.markup(context.title ?? `contextId: ${sanitizeInline(String(contextId))}`));
        const duration = formatDuration(context.end - context.start);
        let output = '';

        const frame = context.mode === 'full' ? `${style}║${RESET} ` : '';
        if (context.dropped > 0) output += `${frame}${ansiCodes.yellow}… ${context.dropped} log lines dropped (limit: ${this.maxLogsPerContext} lines / ${this.maxCharsPerContext} characters per context)${RESET}\n`;
        if (note) output += `${frame}${ansiCodes.yellow}… ${note}${RESET}\n`;

        if (context.mode === 'full') {
            output += `${style}╚═══════════════> Context end: ${name}${RESET} | ${ansiCodes.magenta}Duration:${RESET} ${duration}\n`;
        }
        else if (context.mode === 'startEnd') {
            output += `${style}┌───────────────│ Context end: ${name}${RESET}\n${style}└───────────────> ${ansiCodes.magenta}Duration:${RESET} ${duration}\n`;
        }
        // The whole context is one write: one entry in the browser console, with the most severe method of its lines
        if (context.native) this.write([...context.logs.flat(), output], context.level);
        else this.write((context.logs as string[]).join('') + output, context.level);
    }

    /**
     * Flush specific context from log buffer will dump a specific log record set to the standard output and remove it
     * from log buffer. When a context ID is not found or does not exist anymore the function will log an error and
     * return FALSE, else it will print the logs and return TRUE. A context whose lines were all filtered by the log
     * level returns FALSE without an error (e.g. a request context with info lines and logLevel "minimal").
     * @param {String} contextId Unique ID to identify the context area that holds all relevant logs
     * @param {FlushOptions} options Options like discarding the logs and not render to console
     * @returns {Boolean} Returns FALSE when context ID cannot found in log buffer, otherwise will return TRUE
     */
    flush(contextId: string | symbol, options?: FlushOptions): boolean {
        //! ContextId not found in LogBuffer
        if (!this.logBuffer.has(contextId)) {
            if (this.filteredContexts.delete(contextId)) return false;
            this.console(`Context ID "[ansi:yellow]${String(contextId)}[ansi:reset]" does not exist in log buffer!`, 'error', { logLevel: 'off', grafanaLoki: { doNotPush: true } });
            return false;
        }
        this.flushContext(contextId, options?.discardContextLog === true);
        return true;
    }

}

export default Loggify;
