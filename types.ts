/**
 * Type Definitions
 * File holds all type definitions required for TypeScript support for the Loggify project
 * Note: The assets imported from ansi file and emojis files are required, since some of the types are dynamically built
 */

/** Import assets to dynamically build types */
import { ansiCodes } from './ansi.js';
import { emojis } from './emojis.js';

/**
 * LogLevel defines how detailed the log information will be
 * - 'off' = no logs at all (only errors)
 * - 'minimal' = only important logs
 * - 'full' = all logs
 */
export type LogLevel = 'off' | 'minimal' | 'full';

/** Timestamp mode for logging */
export type LogTimestampMode = 'time' | 'dateTime';

/** Context modes for context presentation */
export type ContextMode = 'off' | 'startEnd' | 'full';

/**
 * Control the timestamp logging by either enabling or disabling it or decide whether you want time only be logged to
 * save some space or go with the full date and time
 */
export interface LogTimestampOptions {
    enabled?: boolean;            // optional
    mode?: LogTimestampMode;      // optional 'time' | 'dateTime'
}

/**
 * Options for console logs. Control specificly wheter to hide the timestamp in this particular output, join an output 
 * to a context or provide metrics for a standardized way of presenting durations
 */
export interface LogConsoleOptions {
    // Timestamp
    timestamp?: boolean;

    // Log Level
    logLevel?: LogLevel;

    // Custom caller stack level
    callerInformation?: {
        hideCallerInformation?: boolean;
        forceCallerInformation?: boolean;
        hideFunctionInfo?: boolean;
        overwriteCallerStackLevel?: number;
    }

    // Badge
    badge?: {
        label: string;
        color?: AnsiColorCodesOnlyDynamicTypes;
        inverse?: boolean;
    }

    // Context
    context?: {
        id?: string | symbol;
        title?: string;
        mode?: ContextMode;
        color?: AnsiColorCodesOnlyDynamicTypes;
        /** Start time of the context (performance.now()); default: time of the first log of the context */
        readonly start?: number;
        /** End time of the context (performance.now()); default: time of the latest log of the context */
        readonly end?: number;
        /** @deprecated Has no effect; will be removed in 1.0.0 */
        readonly logs?: Array<string>;
    }

    // Metrics
    metrics?: {
        start?: number;
        end?: number;
        duration?: number;
    }

    // GrafanaLoki
    grafanaLoki?: {
        doNotPush?: boolean;
        levelOverwrite?: string;
        labels?: GrafanaLokiLabels;
    }
}

/** Banner content defines which and how content should be used within banner */
export interface BannerContent {
    title?: string;
    description?: string;
}

/** Banner options allows or empowers you to modify banner rendering, e.g. colors or frame options */
export interface BannerOptions {
    frame?: {
        color?: AnsiColorCodesOnlyDynamicTypes
    }
}

/** Fixed or static log types  */
export type FixedLogTypes = 'none' | 'okay' | 'success' | 'info' | 'debug' | 'warn' | 'warning' | 'error' | 'metrics';

/** Dynamically build types based on the ansi code object  */
export type AnsiCodeDynamicTypes = keyof typeof ansiCodes;
export type AnsiColorCodesOnlyDynamicTypes = Exclude<keyof typeof ansiCodes, 'reset' | 'bold' | 'dim' | 'italic' | 'underline' | 'inverse' | 'hidden' | 'strikethrough'>;

/** Dynamically build types based on the emoji object */
export type EmojiDynamicTypes = keyof typeof emojis;

/** Build a custom type with static start and dynamic end */
export type CustomLogTypes = `custom=${string}`; // e.g. 'custom=TRIGGER', 'custom=IMPORT'
export type LogType = FixedLogTypes | EmojiDynamicTypes | CustomLogTypes;

/** Connection status */
export type ConnectionStatus = undefined | 'connecting' | 'connected' | 'error';

/** LogTypeBadge */
export type LogTypeBadge = 'off' | 'emoji' | 'tiny' | 'mini' | 'full';

/** Constructor options */
export interface ConstructorOptions {
    initSilent?: boolean;
    /** Verbosity of the instance (default: 'full') */
    logLevel?: LogLevel;
    /** @deprecated Use logLevel; will be removed in 1.0.0 */
    loglevel?: LogLevel;
    logTypeBadge?: LogTypeBadge;
    logTimestamp?: LogTimestampOptions;
    logCallerInformation?: boolean;
    /** Stack level of the caller shown in the caller information (default: 3 = the code calling console()) */
    callerStackLevel?: number;
    /** @deprecated Use callerStackLevel; will be removed in 1.0.0 */
    defaultCallerCallStackLevel?: number;
    logMemoryUsage?: boolean;
    grafanaLoki?: GrafanaLoki;
    /**
     * Output is collected per tick and written as one block (default, fastest). Set TRUE to write every log line
     * immediately, e.g. when Loggify output is mixed with console.log() and the exact order matters.
     */
    syncOutput?: boolean;
    /** Limits for context logging to protect the memory when contexts are never flushed */
    contextLimits?: ContextLimits;
    /** Maximum depth when rendering objects (default: 10) */
    objectDepth?: number;
    /** Print the size line below a logged object (default: true). FALSE saves one serialization per object. */
    logObjectSize?: boolean;
    /**
     * Write ANSI colors and styles. Default: automatic - off when NO_COLOR is set or stdout is not a terminal (file,
     * pipe, container log), on when FORCE_COLOR is set.
     */
    colors?: boolean;
}

/** Limits for context logging */
export interface ContextLimits {
    /** Maximum number of open contexts; the oldest context is flushed when exceeded (default: 1000) */
    maxContexts?: number;
    /** Maximum number of log lines per context; further lines are counted and dropped (default: 10000) */
    maxLogsPerContext?: number;
    /** Maximum size of the output of one context in characters; further lines are counted and dropped (default: 1048576) */
    maxCharsPerContext?: number;
}

/** Flush Options */
export interface FlushOptions {
    discardContextLog?: boolean;
}

/** Object size response */
export interface ObjectSizeResponse {
    size: string;
    bytes: number;
    chars: number;
}

/** LogTypeMapping used e.g. for Grafana to overwrite LogTypes to desired vales */
export type LogTypeMapping = Partial<Record<LogType, string>>;

/** Grafana Loki Object */
export interface GrafanaLoki {
    /** TRUE = HTTPS, FALSE = HTTP. Default: the scheme given in hostname, otherwise HTTPS */
    isSecure?: boolean;
    hostname?: string;
    /** Default: 3100 */
    port?: number;
    /** Optional path prefix, e.g. when Loki runs behind a reverse proxy */
    path?: string;
    /** Timeout of a request in milliseconds (default: 5000) */
    timeoutMs?: number;
    /** Maximum size of a log line in bytes; longer lines are truncated (default: 262144 = Loki's default limit) */
    maxLineBytes?: number;
    /** Batching of log lines */
    batch?: {
        /** Maximum log lines per request (default: 500) */
        size?: number;
        /** Maximum time a log line waits before it is sent (default: 1000) */
        intervalMs?: number;
        /** Maximum queued log lines; further lines are dropped (default: 10000) */
        maxQueue?: number;
        /** Maximum size of one request in bytes (default: 1048576) */
        maxBytes?: number;
    }
    labels?: GrafanaLokiLabels;
    auth?: {
        type?: AuthType;
        user?: string;
        pass?: string;
        bearerToken?: string;
    }
    /** @deprecated State, not configuration: has no effect. Use loggify.grafanaLokiStatus; will be removed in 1.0.0 */
    connection?: {
        status?: ConnectionStatus;
        message?: string;
    }
    /** @deprecated State, not configuration: has no effect. Use loggify.grafanaLokiStatus; will be removed in 1.0.0 */
    serverInfo?: {
        connectionTested?: boolean;
        version?: string;
        revision?: string;
        branch?: string;
        buildUser?: string;
        buildDate?: string;
        goVersion?: string;
    }
    logTypeMapping?: LogTypeMapping;
}

/** Auth Token  */
export type AuthType = 'none' | 'basic' | 'bearer';

/** Grafana Loki Entry structure */
export interface GrafanaLokiEntry {
    ts?: string;
    line: unknown;
}

/** Grafana Loki Label structure - only flat object with key-value-pairs as string */
export type GrafanaLokiLabels = Partial<{
    app: string;
    job: string;
    env: string;
    level: string;
    host: string;
}> & {
    [key: string]: string | number | boolean | undefined;
};