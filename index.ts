/**
 * ^Console class
 * This is a common library that handels all console operations. It's purpose is to provide a fast and powerful package
 * of methods and features that allows to go from zero to hero in no time using standards accross all projects.
 * Loggify runs natively on Bun; on Node.js the compatibility mode is used (see runtime.ts).
 */
import { basename } from 'node:path';
import { ansiCodes } from './ansi.js';
import { emojis } from './emojis.js';
import {
    RESET, ansiOf, closeStyle, formatDate, formatDuration, formatTime, indentContinuation, padEndAnsiSafe, renderMarkup,
    replaceAnsi, replaceEmojis, safeStringify, sanitize, sanitizeInline, sizeOf, truncateUtf8, wrapAnsi,
} from './format.js';
import { GrafanaLokiClient, buildLokiAuthorization } from './loki.js';
import { compatibilityMode, detectColors, getStdoutSink, inspect, randomId, runtime, runtimeVersion, stripAnsi, stringWidth, writeStderr, type Sink } from './runtime.js';
import type {
    BannerContent, BannerOptions, ConstructorOptions, ContextMode, FlushOptions, GrafanaLoki, GrafanaLokiEntry,
    GrafanaLokiLabels, LogConsoleOptions, LogLevel, LogType, LogTypeBadge, ObjectSizeResponse,
} from './types.js';

export type * from './types.js';
export { formatDuration, safeStringify } from './format.js';
export { stringWidth, stripAnsi } from './runtime.js';

/** Names that already printed their deprecation warning */
const deprecationsWarned = new Set<string>();

/** Prints a deprecation warning once per name (stderr, via process.emitWarning) */
function deprecate(name: string, hint: string): void {
    if (deprecationsWarned.has(name)) return;
    deprecationsWarned.add(name);
    try {
        process.emitWarning(`Loggify: ${name} is deprecated and will be removed in 1.0.0. ${hint}`, { type: 'DeprecationWarning', code: 'LOGGIFY_DEPRECATED' });
    } catch {
        // warnings must never break logging
    }
}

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

/** Numeric log levels: a line is rendered when its level is lower than or equal to the instance level */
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
    logs: string[];
    chars: number;
    dropped: number;
    /** Lines for GrafanaLoki; sent when the context is flushed, dropped when it is discarded */
    loki: Array<{ line: string; labels: GrafanaLokiLabels; ts: string }>;
}

/**
 * Console class
 */
export class Loggify {
    private logLevel: LogLevel = 'full';
    private logTimestamp: boolean = true;
    private logTimestampType: string = 'time';
    private logTypeBadge: LogTypeBadge = 'emoji';
    private logCallerInformation: boolean = true;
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
    private badgeCache = new Map<string, string>();
    private sink: Sink = getStdoutSink();
    private loki: GrafanaLokiClient | undefined;

    /** Runtime Loggify is executed by: 'bun' (native) or 'node' (compatibility mode) */
    public readonly runtime = runtime;

    /**
     * Initializing the log class to be used over console.log, as it should hopefully be faster and less resource
     * demanding, while supporting quite some nice features, such as ANSI coloring and styling without requiring third
     * party packages.
     * @param {ConstructorOptions} options Constructor Options
     */
    constructor(options?: ConstructorOptions) {
        // Init/set class
        if (options?.loglevel !== undefined) deprecate('Option "loglevel"', 'Use "logLevel".');
        const logLevel = options?.logLevel ?? options?.loglevel;
        if (logLevel && Object.hasOwn(LEVEL_RANK, logLevel)) this.logLevel = logLevel;
        if (typeof options?.logTypeBadge === 'string') this.logTypeBadge = options.logTypeBadge;
        if (typeof options?.logTimestamp?.enabled === 'boolean') this.logTimestamp = options.logTimestamp.enabled;
        if (typeof options?.logTimestamp?.mode === 'string') this.logTimestampType = options.logTimestamp.mode;
        if (typeof options?.logCallerInformation === 'boolean') this.logCallerInformation = options.logCallerInformation;
        if (options?.defaultCallerCallStackLevel !== undefined) deprecate('Option "defaultCallerCallStackLevel"', 'Use "callerStackLevel".');
        const callerStackLevel = options?.callerStackLevel ?? options?.defaultCallerCallStackLevel;
        if (Number.isInteger(callerStackLevel) && callerStackLevel! >= 0) this.logCallerCallStackLevel = callerStackLevel!;
        if (typeof options?.logMemoryUsage === 'boolean') this.logMemory = options.logMemoryUsage;
        if (typeof options?.syncOutput === 'boolean') this.syncOutput = options.syncOutput;
        if (Number.isInteger(options?.objectDepth) && options!.objectDepth! >= 0) this.objectDepth = options!.objectDepth!;
        if (Number.isInteger(options?.contextLimits?.maxContexts) && options!.contextLimits!.maxContexts! > 0) this.maxContexts = options!.contextLimits!.maxContexts!;
        if (Number.isInteger(options?.contextLimits?.maxLogsPerContext) && options!.contextLimits!.maxLogsPerContext! > 0) this.maxLogsPerContext = options!.contextLimits!.maxLogsPerContext!;
        if (Number.isInteger(options?.contextLimits?.maxCharsPerContext) && options!.contextLimits!.maxCharsPerContext! > 0) this.maxCharsPerContext = options!.contextLimits!.maxCharsPerContext!;
        if (typeof options?.logObjectSize === 'boolean') this.logObjectSize = options.logObjectSize;
        if (typeof options?.colors === 'boolean') this.colors = options.colors;

        // Output (info)
        if (options?.initSilent !== true) {
            this.printInit();
        }

        // Initialize GrafanaLoki
        if (options?.grafanaLoki) {
            this.grafanaLokiInit(options.grafanaLoki);
        }
    }

    /** Logs the current initialization and setup of Loggify */
    /** @deprecated Will be removed in 1.0.0; the init block is printed by the constructor (initSilent: false) */
    logInit() {
        deprecate('logInit()', 'The init block is printed by the constructor (initSilent: false).');
        this.printInit();
    }

    /** Renders the init block; called from the constructor or logInit(), both one stack level above */
    private printInit() {
        const opts: LogConsoleOptions = { logLevel: 'off', callerInformation: { overwriteCallerStackLevel: this.logCallerCallStackLevel + 2 }, grafanaLoki: { doNotPush: true } };
        this.console(`╭ Loggify (@pbrgld/loggify) loaded [ansi:reset]`, `init`, opts);
        this.console(`├─── Runtime: [ansi:magenta]${runtime} ${runtimeVersion}[ansi:reset] ${compatibilityMode ? '[ansi:yellow](compatibility mode)[ansi:reset]' : '[ansi:green](native)[ansi:reset]'}`, undefined, opts);
        this.console(`├─── Colors: [ansi:magenta]${this.colors}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log level: [ansi:magenta]${this.logLevel}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log timestamp: [ansi:magenta]${this.logTimestamp}[ansi:reset]`, undefined, opts);
        if (this.logTimestamp) this.console(`├─── Timestamp format: [ansi:magenta]${this.logTimestampType}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log type badge: [ansi:magenta]${this.logTypeBadge}[ansi:reset]`, undefined, opts);
        this.console(`├─── Log caller information: [ansi:magenta]${this.logCallerInformation}[ansi:reset]`, undefined, opts);
        this.console(`├─── Default caller information level: [ansi:magenta]${this.logCallerCallStackLevel}[ansi:reset]`, undefined, opts);
        this.console(`╰─── Log memory usage: [ansi:magenta]${this.logMemory}[ansi:reset]`, undefined, opts);
    }

    /**
     * Get current log level
     */
    public get currentLogLevel(): LogLevel {
        return this.logLevel;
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
     * Build Authorization Header Value for GrafanaLoki REST API requests
     * @returns {String} Returns either empty string for none, basic or bearer token value string for HTTP request header
     */
    /** @deprecated Will be removed in 1.0.0; exposing the credential header is not needed */
    grafanaLokiAuthorizationHeader(): string {
        deprecate('grafanaLokiAuthorizationHeader()', 'There is no replacement.');
        return this.loki?.authorization ?? buildLokiAuthorization(undefined);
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
        const { heapUsed, heapTotal, rss } = process.memoryUsage();
        const { gray, cyan, brightBlue, white } = ansiCodes;
        return `${gray}[${RESET}${cyan}${(heapUsed / 1048576).toFixed(2)}MB${RESET}${gray} of ${RESET}${brightBlue}${(heapTotal / 1048576).toFixed(2)}MB${RESET}${gray}|${RESET}${white}${(rss / 1048576).toFixed(2)}MB${RESET}${gray}]${RESET} `;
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
            context = { title, mode, color, start, end: start, logs: [], chars: 0, dropped: 0, loki: [] };
            this.logBuffer.set(id, context);

            const name = closeStyle(renderMarkup(title ?? `contextId: ${sanitizeInline(String(id))}`));
            const style = ansiOf(color);
            if (mode === 'full') context.logs.push(`${style}╔═══════════════< Context start: ${name}${RESET}\n`);
            else if (mode === 'startEnd') context.logs.push(`${style}<───────────────| Context start: ${name}${RESET}${style} |───────────────>${RESET}\n`);
        }

        // End time: always the latest log of the context (or the explicitly provided end)
        context.end = options.end ?? now;
        return context;
    }

    /** Adds output to a context, respecting the line limit */
    private pushToContext(context: ContextRecord, output: string): void {
        if (context.logs.length < this.maxLogsPerContext && context.chars + output.length <= this.maxCharsPerContext) {
            context.logs.push(output);
            context.chars += output.length;
        }
        else context.dropped++;
    }

    /** Writes output to stdout */
    private write(output: string): void {
        this.sink.write(this.colors ? output : stripAnsi(output));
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
            if (lineLevel > LEVEL_RANK[this.logLevel]) return false;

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
                    const functionInfo = location.function && !options?.callerInformation?.hideFunctionInfo ? `${ansiCodes.brightMagenta}(Func:${location.function})${RESET}` : '';
                    callerInformation = `${ansiCodes.blue}${basename(location.file)}${RESET}:${ansiCodes.yellow}${location.line}${RESET}${functionInfo} `;
                }
                else callerInformation = `${ansiCodes.red}Caller unknown!${RESET} `;
            }

            // Memory usage
            const memory = this.logMemory ? this.renderMemory() : '';

            // Badge
            let badge = '';
            if (options?.badge?.label) {
                const { color, inverse, label } = options.badge;
                badge = `${ansiOf(color)}${inverse ? `${ansiCodes.inverse} ` : ''}${closeStyle(renderMarkup(sanitizeInline(String(label))))}${inverse ? ' ' : ''}${RESET} `;
            }

            // Render message
            if (message) {
                message = closeStyle(renderMarkup(message));

                // Metrics: prefix duration
                if (options?.metrics?.start && options?.metrics?.end) {
                    message = `${ansiCodes.gray}[${RESET}${ansiCodes.magenta}Duration: ${RESET}${formatDuration(options.metrics.end - options.metrics.start)}${ansiCodes.gray}]${RESET} ${message}`;
                }
                if (options?.metrics?.duration) {
                    message = `${ansiCodes.gray}[${RESET}${ansiCodes.magenta}Duration: ${RESET}${formatDuration(options.metrics.duration)}${ansiCodes.gray}]${RESET} ${message}`;
                }

                const line = `${contextFrame}${typeTag}${timestamp}${memory}${badge}${callerInformation}${indentContinuation(message, contextFrame + INDENT)}\n`;
                if (context) this.pushToContext(context, line);
                else this.write(line);
            }

            // Render object
            let objectJson: string | undefined;
            if (object !== null && typeof object === 'object') {
                const linePrefix = `${contextFrame}${INDENT}`;
                // sanitize() removes bidi overrides that the inspector prints unescaped
                const objectFormatted = sanitize(inspect(object, { colors: this.colors, depth: this.objectDepth }));
                const sendToLoki = this.loki?.active === true && options?.grafanaLoki?.doNotPush !== true;
                if (this.logObjectSize || sendToLoki) objectJson = safeStringify(object, 0);
                let output = `${linePrefix}${objectFormatted.replaceAll('\n', `\n${linePrefix}`)}\n`;
                if (this.logObjectSize) {
                    const objectInfo = sizeOf(objectJson!);
                    output += `${linePrefix}${ansiCodes.gray}Object has "${objectInfo.chars}" characters with a total size of ${objectInfo.size} ${RESET}\n`;
                }
                if (context) this.pushToContext(context, output);
                else this.write(output);
            }

            // Push to GrafanaLoki (context lines are sent when the context is flushed)
            if (this.loki?.active && options?.grafanaLoki?.doNotPush !== true) {
                const line = this.buildLokiLine(message ? stripAnsi(message) : undefined, objectJson, contextId, this.loki.maxLineBytes);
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
     * Builds the JSON log line for GrafanaLoki. A line above the size limit is shortened and stays valid JSON: first
     * the object is replaced by its size, then the message is truncated.
     */
    private buildLokiLine(message: string | undefined, objectJson: string | undefined, contextId: string | symbol | undefined, maxBytes: number): string {
        const contextPart = contextId !== undefined ? `,"contextId":${JSON.stringify(String(contextId))}` : '';
        const build = (msg: string | undefined, obj: string | undefined) =>
            `{${msg !== undefined ? `"message":${JSON.stringify(msg)}` : '"message":null'}${obj !== undefined ? `,"object":${obj}` : ''}${contextPart}}`;

        let line = build(message, objectJson);
        if (line.length * 3 <= maxBytes || Buffer.byteLength(line) <= maxBytes) return line;

        const truncatedObject = objectJson !== undefined ? `{"truncated":true,"bytes":${Buffer.byteLength(objectJson)}}` : undefined;
        line = build(message, truncatedObject);
        if (Buffer.byteLength(line) <= maxBytes) return line;

        const overhead = Buffer.byteLength(build('', truncatedObject)) + 64;
        return build(truncateUtf8(message ?? '', Math.max(0, maxBytes - overhead)), truncatedObject);
    }

    /**
     * Renders a banner with a frame over the full width of the terminal. Long lines are wrapped by visible width;
     * styles continue on the next line and never leak into the frame.
     */
    banner(content: string | BannerContent, options?: BannerOptions) {
        const width = Math.max(10, process.stdout.columns || 80);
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
            for (const line of wrapAnsi(renderMarkup(sanitizeInline(banner.title)), width - 2, true)) {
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
            for (const line of wrapAnsi(renderMarkup(description), width - 4, true)) {
                lines.push(`${border} ${padEndAnsiSafe(line, width - 4)} ${border}`);
            }
            lines.push(frameSpacer);
        }

        lines.push(frameBottom);
        this.write(`${lines.join('\n')}\n`);
    }

    /**
     * Reads the call stack to find where a log has been called from.
     * @param {number} depth Level of the stack to read: 1 = this method, 2 = console(), 3 = caller of console()
     * @returns {Object} Function, file, line and column, or null when the level does not exist
     */
    /** @deprecated Will be removed in 1.0.0; internal */
    getCallerLocation(depth: number = 2) {
        deprecate('getCallerLocation()', 'It is internal; there is no replacement.');
        // One frame more for this wrapper; assigned to a constant so the call is not a tail call (JavaScriptCore)
        const location = this.callerLocation(depth + 1);
        return location;
    }

    private callerLocation(depth: number) {
        if (!Number.isInteger(depth) || depth < 1) return null;

        // Capture only the frames that are needed
        const previousLimit = Error.stackTraceLimit;
        Error.stackTraceLimit = depth + 1;
        const stack = new Error().stack;
        Error.stackTraceLimit = previousLimit;
        if (!stack) return null;

        // Find line number "depth" without splitting the whole stack
        let start = 0;
        for (let i = 0; i < depth; i++) {
            start = stack.indexOf('\n', start) + 1;
            if (start === 0) return null;
        }
        const end = stack.indexOf('\n', start);
        const line = stack.slice(start, end === -1 ? undefined : end).trim();

        const withFunction = /^at (.+?) \((.+):(\d+):(\d+)\)$/.exec(line);
        if (withFunction) {
            const [, func, file, lineNum, colNum] = withFunction;
            return { function: func!, file: file!, line: Number(lineNum), column: Number(colNum) };
        }

        const withoutFunction = /^at (.+):(\d+):(\d+)$/.exec(line);
        if (withoutFunction) {
            const [, file, lineNum, colNum] = withoutFunction;
            return { function: null, file: file!, line: Number(lineNum), column: Number(colNum) };
        }

        return null;
    }

    /**
     * Flattens own and inherited properties of an object into a plain object. Getters are not executed (they could
     * have side effects) and are shown as "[Getter]"; methods are shown as "[Function]".
     * @param {Object} obj Object to be flattened
     * @returns {Object} flattened object
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; there is no replacement. */
    flattenObject(obj: any) {
        deprecate('flattenObject()', "It is internal; there is no replacement.");
        const flat: Record<string, unknown> = {};
        let proto = obj;

        while (proto && proto !== Object.prototype) {
            for (const key of Object.getOwnPropertyNames(proto)) {
                if (key in flat || (proto !== obj && key === 'constructor')) continue;
                const descriptor = Object.getOwnPropertyDescriptor(proto, key)!;
                if (descriptor.get || descriptor.set) flat[key] = descriptor.get ? '[Getter]' : '[Setter]';
                else flat[key] = typeof descriptor.value === 'function' ? '[Function]' : descriptor.value;
            }
            proto = Object.getPrototypeOf(proto);
        }

        return flat;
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
        const name = closeStyle(renderMarkup(context.title ?? `contextID: ${sanitizeInline(String(contextId))}`));
        const duration = formatDuration(context.end - context.start);
        let output = context.logs.join('');

        const frame = context.mode === 'full' ? `${style}║${RESET} ` : '';
        if (context.dropped > 0) output += `${frame}${ansiCodes.yellow}… ${context.dropped} log lines dropped (limit: ${this.maxLogsPerContext} lines / ${this.maxCharsPerContext} characters per context)${RESET}\n`;
        if (note) output += `${frame}${ansiCodes.yellow}… ${note}${RESET}\n`;

        if (context.mode === 'full') {
            output += `${style}╚═══════════════> Context end: ${name}${RESET} | ${ansiCodes.magenta}Duration:${RESET} ${duration}\n`;
        }
        else if (context.mode === 'startEnd') {
            output += `${style}┌───────────────│ Context end: ${name}${RESET}\n${style}└───────────────> ${ansiCodes.magenta}Duration:${RESET} ${duration}\n`;
        }
        this.write(output);
    }

    /**
     * Flush specific context from log buffer will dump a specific log record set to the standard output and remove it
     * from log buffer. When a context ID is not found or does not exist anymore the function will log an error and
     * return FALSE, else it will print the logs and return TRUE.
     * @param {String} contextId Unique ID to identify the context area that holds all relevant logs
     * @param {FlushOptions} options Options like discarding the logs and not render to console
     * @returns {Boolean} Returns FALSE when context ID cannot found in log buffer, otherwise will return TRUE
     */
    flush(contextId: string | symbol, options?: FlushOptions): boolean {
        //! ContextId not found in LogBuffer
        if (!this.logBuffer.has(contextId)) {
            this.console(`Context ID "[ansi:yellow]${String(contextId)}[ansi:reset]" does not exist in log buffer!`, 'error', { logLevel: 'off', grafanaLoki: { doNotPush: true } });
            return false;
        }
        this.flushContext(contextId, options?.discardContextLog === true);
        return true;
    }

    /**
     * Replace ANSI style commands to ANSI CODE in String
     * @param {String} str String to be searched for ANSI commands and replaced into ANSI code
     * @returns {String} String with ANSI characters
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; [ansi:...] markup is rendered by console() and banner(). */
    replaceAnsi(str: string): string {
        deprecate('replaceAnsi()', "It is internal; [ansi:...] markup is rendered by console() and banner().");
        return replaceAnsi(str);
    }

    /**
     * Strip all ANSI code from String and return a clean string
     * @param {String} str Provide a string that may or may not have ANSI code in it
     * @returns {String} Receive a string stripped by ANSI code
     */
    /** @deprecated Will be removed in 1.0.0. Use import { stripAnsi } from '@pbrgld/loggify'. */
    stripAnsi(str: string): string {
        deprecate('stripAnsi()', "Use import { stripAnsi } from '@pbrgld/loggify'.");
        return stripAnsi(str);
    }

    /**
     * Replace emoji code to actual emojis in string
     * @param {String} str String to be searched for emoji commands and replace them with actual emojis.
     * @returns {String} String with actual emoji icons
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; [emoji:...] markup is rendered by console() and banner(). */
    replaceEmojis(str: string): string {
        deprecate('replaceEmojis()', "It is internal; [emoji:...] markup is rendered by console() and banner().");
        return replaceEmojis(str);
    }

    /**
     * ANSI Safe version of padEnd() Function: pads by visible width
     * @param {String} str Message or label you want to handle
     * @param {Number} targetLength The target width you want to stretch the label to
     * @param {String} padChar The character you want to use filling up the space
     * @param {Boolean} center If TRUE, the label will be displayed in center and the ANSI style of the last field will be applied to the front of str filling chars
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; there is no replacement. */
    padEndAnsiSafe(str: string = '', targetLength: number, padChar = ' ', center: boolean = false): string {
        deprecate('padEndAnsiSafe()', "It is internal; there is no replacement.");
        return padEndAnsiSafe(str, targetLength, padChar, center);
    }

    /** Visible terminal width of a string (ANSI codes count zero, emojis count two) */
    /** @deprecated Will be removed in 1.0.0. Use import { stringWidth } from '@pbrgld/loggify'. */
    stringWidth(str: string): number {
        deprecate('stringWidth()', "Use import { stringWidth } from '@pbrgld/loggify'.");
        return stringWidth(str);
    }

    /**
     * Fast way to determine the current date based on the current plattform's time zone. Not using UTC!
     * @returns {String} Local date in current time zone (YYYY-MM-DD)
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; there is no replacement. */
    getLocalDateString(): string {
        deprecate('getLocalDateString()', "It is internal; there is no replacement.");
        return formatDate();
    }

    /**
     * Fast way to determine the current time based on the current plattform's time zone. Not using UTC!
     * @returns {String} Local time in current time zone (HH:MM:SS.mmm)
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; there is no replacement. */
    getLocalTimeString(): string {
        deprecate('getLocalTimeString()', "It is internal; there is no replacement.");
        return formatTime();
    }

    /**
     * Converts miliseconds (ms) into human readable time
     * @param {Number} ms Provide the miliseconds you want to convert into human readabe time
     * @returns {String} Returns human readable string
     */
    /** @deprecated Will be removed in 1.0.0. Use import { formatDuration } from '@pbrgld/loggify'. */
    formatDuration(ms: number): string {
        deprecate('formatDuration()', "Use import { formatDuration } from '@pbrgld/loggify'.");
        return formatDuration(ms);
    }

    /**
     * Converts object into string and than calculates the size
     * @param {Object} obj Object you want to calculate the size of
     * @returns {ObjectSizeResponse} Size formatted string, bytes and characters of the serialized object
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; there is no replacement. */
    getObjectSize(obj: any): ObjectSizeResponse {
        deprecate('getObjectSize()', "It is internal; there is no replacement.");
        return sizeOf(safeStringify(obj));
    }

    /**
     * Splits text into lines with a maximum visible width; styles continue on the following line
     */
    /** @deprecated Will be removed in 1.0.0. It is internal; there is no replacement. */
    splitTextByNewLineLength(text: string, maxLength: number, wordWrap: boolean = false): Array<string> {
        deprecate('splitTextByNewLineLength()', "It is internal; there is no replacement.");
        return wrapAnsi(text, maxLength, wordWrap);
    }

    /**
     * Safe version of Stringify - never throws: circular references, BigInt and errors are handled
     * @param {unknown} value
     * @param {number} space
     */
    /** @deprecated Will be removed in 1.0.0. Use import { safeStringify } from '@pbrgld/loggify'. */
    public safeStringify(value: unknown, space = 2): string {
        deprecate('safeStringify()', "Use import { safeStringify } from '@pbrgld/loggify'.");
        return safeStringify(value, space);
    }
}

export default Loggify;
