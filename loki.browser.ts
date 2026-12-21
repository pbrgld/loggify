/**
 * Grafana Loki in the browser build: not supported
 * Replaces loki.ts in the browser build (see scripts/build-browser.ts). Pushing from the browser would expose the Loki
 * credentials to every visitor and needs CORS on the Loki server; send client logs through an endpoint of your own
 * application instead. The client reports this once and stays inactive, so no log line is queued or sent.
 */
import type { ConnectionStatus, GrafanaLoki, GrafanaLokiEntry, GrafanaLokiLabels, LogType } from './types.js';

export type LokiReporter = (message: string, type: LogType, level: 'off' | 'minimal' | 'full') => void;

export interface LokiServerInfo {
    connectionTested: boolean;
    version: string;
    revision: string;
    branch: string;
    buildUser: string;
    buildDate: string;
    goVersion: string;
}

const NOT_SUPPORTED = 'GrafanaLoki: [ansi:red]not supported in the browser[ansi:reset] (credentials would be public). Send client logs through your own server endpoint.';

export function buildLokiLine(_message: string | undefined, _objectJson: string | undefined, _contextId: string | symbol | undefined, _maxBytes: number): string {
    return '';
}

export class GrafanaLokiClient {
    status: ConnectionStatus = undefined;
    message = 'not supported in the browser';
    serverInfo: LokiServerInfo | undefined = undefined;
    dropped = 0;
    ready: Promise<boolean> = Promise.resolve(false);
    readonly maxLineBytes = 0;
    readonly pending = 0;
    readonly active = false;

    constructor(_options: GrafanaLoki, private readonly report: LokiReporter) {
        report(NOT_SUPPORTED, 'error', 'off');
    }

    async testConnection(): Promise<boolean> {
        this.report(NOT_SUPPORTED, 'error', 'off');
        return false;
    }

    enqueue(_line: string, _labels?: GrafanaLokiLabels, _ts?: string): void {
        this.dropped++;
    }

    async push(_entries: Array<GrafanaLokiEntry>, _labels?: GrafanaLokiLabels, silent: boolean = false): Promise<boolean> {
        if (!silent) this.report(NOT_SUPPORTED, 'error', 'off');
        return false;
    }

    async flush(): Promise<boolean> {
        return true;
    }

    async close(): Promise<boolean> {
        return true;
    }
}
