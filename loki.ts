/**
 * Grafana Loki client
 * Pushes log lines to the Loki push API (/loki/api/v1/push). Log lines are queued and sent in batches: one HTTP request
 * per batch instead of one per log line, at most one request at a time, with a timeout and a bounded queue.
 * Temporary failures (network errors, timeouts, 429, 5xx) are retried with exponential backoff, so Loki may start
 * after the application or restart while it runs. The client never throws; its state is reported through a callback.
 */
import os from 'node:os';
import { safeStringify, truncateUtf8 } from './format.js';
import type { ConnectionStatus, GrafanaLoki, GrafanaLokiEntry, GrafanaLokiLabels, LogType } from './types.js';

/** Callback used by the client to report its state; Loggify renders these messages without pushing them to Loki */
export type LokiReporter = (message: string, type: LogType, level: 'off' | 'minimal' | 'full') => void;

/** Server information returned by the build info endpoint */
export interface LokiServerInfo {
    connectionTested: boolean;
    version: string;
    revision: string;
    branch: string;
    buildUser: string;
    buildDate: string;
    goVersion: string;
}

interface QueuedEntry {
    streamKey: string;
    stream: Record<string, string>;
    value: [string, string];
    bytes: number;
}

/** Result of one push request */
type SendResult = 'ok' | 'retry' | 'drop';

const PATH_BUILD_INFO = '/loki/api/v1/status/buildinfo';
const PATH_PUSH = '/loki/api/v1/push';
const DEFAULT_PORT = 3100;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30_000;
/** Maximum time the final flush may delay the end of the process */
const EXIT_TIMEOUT_MS = 2000;
/** Loki's default limits */
const MAX_LABEL_NAME_LENGTH = 1024;
const MAX_LABEL_VALUE_LENGTH = 2048;
/** Stream used when a log line has no labels at all: Loki rejects streams without labels */
const DEFAULT_STREAM: Record<string, string> = { service_name: 'loggify' };

/** Clients with queued entries are flushed before the process exits */
const activeClients = new Set<GrafanaLokiClient>();
let exitHookInstalled = false;

function installExitHook(): void {
    if (exitHookInstalled) return;
    exitHookInstalled = true;
    // beforeExit fires when the event loop is empty. The final flush is a single attempt with a short timeout, so a
    // Loki server that is down cannot keep the process alive.
    process.on('beforeExit', () => {
        for (const client of activeClients) {
            if (client.pending > 0) void client.flushFinal();
        }
    });
}

let hostLabel: string | undefined;

/** Host label for the "this" placeholder: hostname and first external IPv4 address, resolved once */
function resolveHostLabel(): string {
    if (hostLabel === undefined) {
        const ip = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;
        hostLabel = `${os.hostname()}[${ip ?? 'unknown'}]`;
    }
    return hostLabel;
}

/** Converts a label name into a valid Loki label name ([a-zA-Z_][a-zA-Z0-9_]*, no reserved "__" prefix) */
export function normalizeLabelName(name: string): string | undefined {
    let normalized = name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, MAX_LABEL_NAME_LENGTH);
    if (/^\d/.test(normalized)) normalized = `_${normalized}`;
    if (normalized.startsWith('__')) normalized = normalized.replace(/^_+/, '_');
    return normalized === '' || normalized === '_' ? undefined : normalized;
}

/** Builds the base URL. An explicit isSecure wins, then a scheme in the hostname; the default is HTTPS. */
export function buildLokiBaseUrl(options: GrafanaLoki): string {
    const raw = (options.hostname ?? '').trim();
    const scheme = /^(https?):\/\//i.exec(raw)?.[1]?.toLowerCase();
    const host = raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!host) throw new Error('Incomplete connection setup! Missing hostname!');

    const secure = options.isSecure ?? (scheme ? scheme === 'https' : true);
    const url = new URL(`${secure ? 'https' : 'http'}://${host}`);
    url.port = String(options.port ?? DEFAULT_PORT);
    const path = (options.path ?? '').replace(/\/+$/, '');
    return `${url.origin}${path && !path.startsWith('/') ? `/${path}` : path}`;
}

/** Builds the value of the Authorization header; empty when no authentication is configured */
export function buildLokiAuthorization(auth: GrafanaLoki['auth']): string {
    if (auth?.type === 'basic') return `Basic ${Buffer.from(`${auth.user ?? ''}:${auth.pass ?? ''}`).toString('base64')}`;
    if (auth?.type === 'bearer') return `Bearer ${auth.bearerToken ?? ''}`;
    return '';
}

/** Reads (and thereby releases) a response body; returns at most 200 characters for error messages */
async function readBody(response: Response): Promise<string> {
    try {
        return (await response.text()).slice(0, 200).trim();
    } catch {
        return '';
    }
}

/**
 * Builds the JSON log line of a console() call for Loki. A line above the size limit is shortened and stays valid JSON:
 * first the object is replaced by its size, then the message is truncated.
 */
export function buildLokiLine(message: string | undefined, objectJson: string | undefined, contextId: string | symbol | undefined, maxBytes: number): string {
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

export class GrafanaLokiClient {
    readonly baseUrl: string = '';
    readonly authorization: string;
    /** connecting = not yet confirmed, connected = last request succeeded, error = last request failed (retrying) */
    status: ConnectionStatus;
    message: string;
    serverInfo: LokiServerInfo | undefined;
    /** Number of log lines that could not be delivered */
    dropped = 0;
    /** Resolves when the connection test has finished (successful or not) */
    ready: Promise<boolean>;
    /** Maximum size of a log line in bytes; longer lines are truncated */
    readonly maxLineBytes: number;

    private readonly labels: GrafanaLokiLabels;
    private readonly logTypeMapping: Record<string, string>;
    private readonly timeoutMs: number;
    private readonly batchSize: number;
    private readonly batchBytes: number;
    private readonly intervalMs: number;
    private readonly maxQueue: number;
    private queue: QueuedEntry[] = [];
    private timer: ReturnType<typeof setTimeout> | undefined;
    private backoffMs = 0;
    private chain: Promise<boolean> = Promise.resolve(true);
    private failing = false;
    private overflowing = false;
    private closing = false;
    private closed = false;

    constructor(options: GrafanaLoki, private readonly report: LokiReporter) {
        this.labels = { ...options.labels };
        this.logTypeMapping = { ...(options.logTypeMapping as Record<string, string> | undefined) };
        this.authorization = buildLokiAuthorization(options.auth);
        this.timeoutMs = Math.max(100, options.timeoutMs ?? 5000);
        this.batchSize = Math.max(1, options.batch?.size ?? 500);
        this.batchBytes = Math.max(1024, options.batch?.maxBytes ?? 1024 * 1024);
        this.intervalMs = Math.max(0, options.batch?.intervalMs ?? 1000);
        this.maxQueue = Math.max(this.batchSize, options.batch?.maxQueue ?? 10_000);
        this.maxLineBytes = Math.max(1024, options.maxLineBytes ?? 256 * 1024);

        try {
            this.baseUrl = buildLokiBaseUrl(options);
            this.status = 'connecting';
            this.message = `Connecting to "${this.baseUrl}" ...`;
        } catch (error) {
            this.status = undefined;
            this.message = (error as Error).message;
            this.report(`GrafanaLoki: [ansi:red]${this.message}[ansi:reset]`, 'error', 'off');
        }

        if (this.baseUrl.startsWith('http://') && this.authorization) {
            this.report('GrafanaLoki: [ansi:yellow]Credentials are sent unencrypted over HTTP![ansi:reset] Use isSecure: true (HTTPS).', 'warn', 'off');
        }

        this.ready = this.baseUrl ? this.testConnection() : Promise.resolve(false);
    }

    /** Number of queued log lines */
    get pending(): number {
        return this.queue.length;
    }

    /** TRUE while log lines are accepted: the configuration is valid and the client is not closed */
    get active(): boolean {
        return this.status !== undefined && !this.closed;
    }

    private headers(): Record<string, string> {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (this.authorization) headers.Authorization = this.authorization;
        return headers;
    }

    /**
     * Tests the connection and reads the server's build information. The result is informational: log lines are
     * pushed (and retried) even when the test fails, e.g. because Loki starts later or the endpoint is not exposed.
     */
    async testConnection(): Promise<boolean> {
        if (!this.baseUrl) {
            this.report('GrafanaLoki: [ansi:red]Not initialized![ansi:reset] Cannot test connection!', 'error', 'off');
            return false;
        }

        const url = `${this.baseUrl}${PATH_BUILD_INFO}`;
        try {
            const response = await fetch(url, { headers: this.headers(), signal: AbortSignal.timeout(this.timeoutMs) });
            if (response.status !== 200) {
                const body = await readBody(response);
                this.setFailure(`Bad response connecting to "${url}" => ${response.status} - ${response.statusText}${body ? ` (${body})` : ''}`);
                this.report(`GrafanaLoki: [ansi:yellow]Testing connection failed![ansi:reset] => ${response.status} - ${response.statusText}. Log lines are queued and retried.`, 'warn', 'off');
                return false;
            }

            const body = await response.json() as Partial<Record<keyof LokiServerInfo, string>>;
            this.serverInfo = {
                connectionTested: Boolean(body.version),
                version: body.version ?? '',
                revision: body.revision ?? '',
                branch: body.branch ?? '',
                buildUser: body.buildUser ?? '',
                buildDate: body.buildDate ?? '',
                goVersion: body.goVersion ?? '',
            };
            this.setConnected(`Connected to "${url}"!`);
            this.report(`GrafanaLoki: [ansi:green]Connection successfully tested![ansi:reset] v${this.serverInfo.version}(${this.serverInfo.revision}) [ansi:gray][${this.serverInfo.buildDate}][ansi:reset]`, 'okay', 'minimal');
            return true;
        } catch (error) {
            this.setFailure(`Failed connecting to "${url}" => ${String(error)}`);
            this.report(`GrafanaLoki: [ansi:yellow]Error while testing connection![ansi:reset] => ${String(error)}. Log lines are queued and retried.`, 'warn', 'off');
            return false;
        } finally {
            this.schedule();
        }
    }

    private setConnected(message: string): void {
        this.status = 'connected';
        this.message = message;
    }

    private setFailure(message: string): void {
        this.status = 'error';
        this.message = message;
    }

    /** Merges labels into a valid Loki stream: valid names, string values, level mapped, "this" host resolved */
    buildStream(labels?: GrafanaLokiLabels): Record<string, string> {
        const merged: GrafanaLokiLabels = { ...this.labels, ...labels };
        const stream: Record<string, string> = {};
        for (const key of Object.keys(merged).sort()) {
            const value = merged[key];
            const name = normalizeLabelName(key);
            if (value === undefined || value === null || name === undefined) continue;
            const text = String(value).slice(0, MAX_LABEL_VALUE_LENGTH);
            if (text !== '') stream[name] = text;
        }
        if (stream.level !== undefined) {
            const level = this.logTypeMapping[stream.level] ?? stream.level;
            if (level === 'none' || level === 'undefined' || level === '') delete stream.level;
            else stream.level = level === 'warn' ? 'warning' : level;
        }
        if (stream.host === 'this') stream.host = resolveHostLabel();
        return Object.keys(stream).length > 0 ? stream : { ...DEFAULT_STREAM };
    }

    /** Queues one log line; it is sent with the next batch. Lines longer than maxLineBytes are truncated. */
    enqueue(line: string, labels?: GrafanaLokiLabels, ts: string = `${Date.now()}000000`): void {
        if (!this.active) return;
        if (this.queue.length >= this.maxQueue) {
            this.dropped++;
            if (!this.overflowing) {
                this.overflowing = true;
                this.report(`GrafanaLoki: [ansi:yellow]Queue full (${this.maxQueue} lines)![ansi:reset] Log lines are dropped until the queue drains.`, 'warn', 'off');
            }
            return;
        }
        const stream = this.buildStream(labels);
        const value: [string, string] = [ts, truncateUtf8(line, this.maxLineBytes)];
        this.queue.push({ streamKey: JSON.stringify(stream), stream, value, bytes: value[1].length + 40 });
        activeClients.add(this);
        installExitHook();
        if (this.queue.length >= this.batchSize && this.backoffMs === 0 && this.status !== 'connecting') void this.flush();
        else this.schedule();
    }

    /** Starts the batch timer (or the retry timer while backing off) */
    private schedule(): void {
        if (this.timer || this.queue.length === 0 || this.closed || this.status === 'connecting') return;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            void this.flush();
        }, this.backoffMs || this.intervalMs);
        // Do not keep the process alive only for the timer; beforeExit flushes the rest
        (this.timer as { unref?: () => void }).unref?.();
    }

    /** Sends all queued log lines; requests are serialized. Resolves TRUE when everything was delivered. */
    flush(): Promise<boolean> {
        this.chain = this.chain.then(() => this.drain(), () => this.drain());
        return this.chain;
    }

    private async drain(): Promise<boolean> {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
        await this.ready;
        if (this.status === undefined) {
            this.dropped += this.queue.length;
            this.queue = [];
            return false;
        }

        let success = true;
        while (this.queue.length > 0) {
            const batch = this.takeBatch();
            const result = await this.send(this.payload(batch), batch.length);
            if (result === 'ok') continue;
            success = false;

            if (result === 'retry' && !this.closing) {
                // Put the batch back and retry later with exponential backoff
                this.queue = batch.concat(this.queue);
                this.backoffMs = Math.min(RETRY_MAX_MS, Math.max(RETRY_MIN_MS, this.backoffMs * 2));
                this.schedule();
                return false;
            }
            this.dropped += batch.length;
        }

        this.backoffMs = 0;
        if (this.queue.length < this.maxQueue / 2) this.overflowing = false;
        if (this.queue.length === 0) activeClients.delete(this);
        return success;
    }

    /** Takes the next batch, limited by number of lines and bytes */
    private takeBatch(): QueuedEntry[] {
        let count = 0;
        let bytes = 0;
        while (count < this.queue.length && count < this.batchSize) {
            bytes += this.queue[count]!.bytes;
            if (count > 0 && bytes > this.batchBytes) break;
            count++;
        }
        return this.queue.splice(0, count);
    }

    private payload(batch: QueuedEntry[]) {
        const streams = new Map<string, { stream: Record<string, string>; values: Array<[string, string]> }>();
        for (const entry of batch) {
            const group = streams.get(entry.streamKey);
            if (group) group.values.push(entry.value);
            else streams.set(entry.streamKey, { stream: entry.stream, values: [entry.value] });
        }
        return { streams: [...streams.values()] };
    }

    private async send(payload: unknown, count: number): Promise<SendResult> {
        try {
            const response = await fetch(`${this.baseUrl}${PATH_PUSH}`, {
                method: 'POST',
                body: JSON.stringify(payload),
                headers: this.headers(),
                signal: AbortSignal.timeout(this.closing ? Math.min(this.timeoutMs, EXIT_TIMEOUT_MS) : this.timeoutMs),
            });
            const body = await readBody(response);
            if (response.ok) {
                this.setConnected(`Pushed to "${this.baseUrl}"`);
                if (this.failing) {
                    this.failing = false;
                    this.report('GrafanaLoki: [ansi:green]Pushing recovered[ansi:reset]', 'okay', 'minimal');
                }
                return 'ok';
            }
            const retry = response.status === 429 || response.status >= 500;
            this.fail(count, `Bad response while pushing! ==> ${response.status} ${response.statusText}${body ? ` (${body})` : ''}`, retry);
            return retry ? 'retry' : 'drop';
        } catch (error) {
            this.fail(count, `Push failed! ==> ${String(error)}`, true);
            return 'retry';
        }
    }

    /** Reports only the first failure of a series, so a broken server cannot flood stdout */
    private fail(count: number, message: string, retry: boolean): void {
        this.setFailure(message);
        if (this.failing) return;
        this.failing = true;
        const action = retry && !this.closing ? 'Retrying with backoff.' : `${count} log line(s) dropped.`;
        this.report(`GrafanaLoki: [ansi:yellow]${message}[ansi:reset] ${action}`, 'warn', 'off');
    }

    /**
     * Pushes entries directly (not batched, no retry). Waits for the connection test first. Lines longer than
     * maxLineBytes are truncated; the entries are not modified.
     * @returns {Boolean} TRUE when Loki accepted the entries
     */
    async push(entries: Array<GrafanaLokiEntry>, labels?: GrafanaLokiLabels, silent: boolean = false): Promise<boolean> {
        await this.ready;
        if (!this.active) {
            if (!silent) this.report(`GrafanaLoki: [ansi:red]Cannot push![ansi:reset] ${this.closed ? 'Client closed!' : `No valid connection setup! ${this.message}`}`, 'error', 'off');
            return false;
        }
        if (entries.length === 0) {
            if (!silent) this.report('GrafanaLoki: [ansi:yellow]Nothing to push![ansi:reset] => No records provided in entries!', 'warn', 'full');
            return false;
        }

        const values = entries.map((entry): [string, string] => [
            entry.ts ? String(entry.ts) : `${Date.now()}000000`,
            truncateUtf8(typeof entry.line === 'string' ? entry.line : safeStringify(entry.line, 0), this.maxLineBytes),
        ]);
        const success = (await this.send({ streams: [{ stream: this.buildStream(labels), values }] }, entries.length)) === 'ok';
        if (success && !silent) this.report(`GrafanaLoki: [ansi:green]Successfully pushed![ansi:reset] ==> ${this.baseUrl}`, 'okay', 'full');
        return success;
    }

    /** Sends all queued lines with one attempt per batch and a short timeout (no retry); the client stays usable */
    async flushFinal(): Promise<boolean> {
        this.closing = true;
        this.backoffMs = 0;
        try {
            return await this.flush();
        } finally {
            this.closing = false;
        }
    }

    /**
     * Sends all queued lines with one final attempt per batch (short timeout, no retry) and stops the client.
     * @returns {Boolean} TRUE when all queued lines were delivered
     */
    async close(): Promise<boolean> {
        if (this.closed) return this.queue.length === 0;
        const success = await this.flushFinal();
        this.closed = true;
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        activeClients.delete(this);
        return success;
    }
}
