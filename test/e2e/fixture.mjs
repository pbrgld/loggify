/**
 * E2E fixture: runs one scenario in a separate process.
 * Usage: <runtime> fixture.mjs <path to loggify entry> <scenario> [loki port]
 */
const [entry, scenario, lokiPort] = process.argv.slice(2);
const { default: Loggify } = await import(entry);

const quiet = { logMemoryUsage: false, logTimestamp: { enabled: false } };

switch (scenario) {
    case 'init': {
        new Loggify(quiet);
        break;
    }
    case 'basic': {
        const logger = new Loggify({ ...quiet, initSilent: true, logTypeBadge: 'full' });
        logger.console('hello [ansi:green]world[ansi:reset]', 'success');
        const circular = { a: 1, n: 2n };
        circular.self = circular;
        logger.console('object', 'info', undefined, circular);
        const id = logger.generateContextId();
        logger.console('in context', 'info', { context: { id, title: 'Job' } });
        logger.flush(id);
        break;
    }
    case 'exit': {
        // process.exit() right after logging: buffered output must still be written, also to a slow reader
        const logger = new Loggify({ ...quiet, initSilent: true, logCallerInformation: false, logTypeBadge: 'off' });
        for (let i = 0; i < 200000; i++) logger.console(`line ${i}`);
        process.exit(0);
    }
    case 'epipe': {
        // The reader closes the pipe early (`app | head`): the application must keep running
        const logger = new Loggify({ ...quiet, initSilent: true });
        for (let i = 0; i < 100000; i++) logger.console(`line ${i}`);
        await new Promise((resolve) => setTimeout(resolve, 200));
        logger.banner('still alive');
        logger.console('ctx', 'info', { context: { id: 'c' } });
        logger.flush('c');
        process.stderr.write('SURVIVED\n');
        break;
    }
    case 'colors': {
        // stdout is a pipe: no ANSI codes unless forced
        const logger = new Loggify({ initSilent: true, logTypeBadge: 'full' });
        logger.console('[ansi:red]plain[ansi:reset]', 'error', undefined, { a: 1 });
        logger.banner('banner');
        break;
    }
    case 'sigterm': {
        const logger = new Loggify({
            ...quiet,
            initSilent: true,
            grafanaLoki: { hostname: '127.0.0.1', port: Number(lokiPort), isSecure: false, batch: { intervalMs: 60000 } },
        });
        process.on('SIGTERM', async () => {
            await logger.close();
            process.exit(0);
        });
        for (let i = 0; i < 50; i++) logger.console(`queued ${i}`, 'info');
        setInterval(() => {}, 1000);
        process.stderr.write('ready\n');
        break;
    }
    case 'sync': {
        const logger = new Loggify({ ...quiet, initSilent: true, logCallerInformation: false, logTypeBadge: 'off', syncOutput: true });
        logger.console('first');
        console.log('second');
        logger.console('third');
        break;
    }
    case 'caller': {
        const logger = new Loggify({ ...quiet, initSilent: true, logTypeBadge: 'off', logCallerInformation: true });
        function callerFunction() {
            logger.console('from function');
        }
        callerFunction();
        break;
    }
    case 'loki': {
        const logger = new Loggify({
            ...quiet,
            initSilent: true,
            grafanaLoki: { hostname: '127.0.0.1', port: Number(lokiPort), isSecure: false, labels: { app: 'e2e' }, batch: { intervalMs: 60000 } },
        });
        for (let i = 0; i < 100; i++) logger.console(`loki ${i}`, 'info');
        const circular = { a: 1 };
        circular.self = circular;
        logger.console('circular', 'error', undefined, circular);
        // No explicit flush: the process ends naturally and the queue is flushed before exit
        break;
    }
    default:
        throw new Error(`Unknown scenario ${scenario}`);
}
