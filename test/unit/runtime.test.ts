import { describe, expect, test } from 'bun:test';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FdSink, byteLength, memoryUsage, terminalColumns, useCallSites, writeStderr } from '../../runtime.js';

/** Opens a temporary file as sink target */
function tempFile() {
    const dir = mkdtempSync(join(tmpdir(), 'loggify-sink-'));
    const path = join(dir, 'out.txt');
    const fd = openSync(path, 'w');
    return { fd, read: () => readFileSync(path, 'utf8'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('runtime helpers (server)', () => {
    test('byteLength counts UTF-8 bytes', () => {
        expect(byteLength('abc')).toBe(3);
        expect(byteLength('ä€😀')).toBe(2 + 3 + 4);
    });

    test('memoryUsage reports heap and RSS', () => {
        const usage = memoryUsage()!;
        expect(usage.heapUsed).toBeGreaterThan(0);
        expect(usage.heapTotal).toBeGreaterThan(0);
        expect(usage.rss).toBeGreaterThan(0);
    });

    test('terminalColumns falls back to 80 without a terminal', () => {
        expect(terminalColumns()).toBeGreaterThan(0);
    });

    test('Bun reads the formatted stack, never call sites', () => {
        expect(useCallSites(undefined)).toBe(false);
    });

    test('writeStderr never throws', () => {
        expect(() => writeStderr('')).not.toThrow();
    });
});

describe('FdSink', () => {
    test('joins the text parts of an array chunk (objects are rendered as text on the server)', () => {
        const file = tempFile();
        try {
            const sink = new FdSink(file.fd);
            sink.write(['a', { object: { x: 1 } }, 'b\n'], 'log');
            sink.write('c\n');
            sink.flush();
            expect(file.read()).toBe('ab\nc\n');
        } finally {
            closeSync(file.fd);
            file.cleanup();
        }
    });

    test('a closed file descriptor closes the sink and counts dropped output', () => {
        const file = tempFile();
        closeSync(file.fd);
        try {
            const sink = new FdSink(file.fd);
            sink.write('lost\n');
            expect(() => sink.flush()).not.toThrow();
            sink.write('also lost\n');
            sink.flush();
            expect((sink as unknown as { dropped: number }).dropped).toBe(2);
        } finally {
            file.cleanup();
        }
    });
});
