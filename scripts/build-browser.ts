/**
 * Builds dist/browser.js: Loggify for browsers as one ES module without Node.js APIs.
 * The same source (index.ts) is bundled with runtime.browser.ts and loki.browser.ts in place of runtime.ts and
 * loki.ts. Bundlers pick the file through the "browser" condition in package.json (Vite/SvelteKit, webpack, esbuild,
 * Rollup); without a bundler it is imported as "@pbrgld/loggify/browser".
 * The output is not minified: the application's bundler minifies it, and readable code keeps stack traces readable.
 *
 * Usage: bun scripts/build-browser.ts   (part of `bun run build`)
 */
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

const result = await Bun.build({
    entrypoints: [join(root, 'index.ts')],
    outdir: join(root, 'dist'),
    naming: 'browser.js',
    target: 'browser',
    format: 'esm',
    minify: false,
    plugins: [{
        name: 'loggify-browser-modules',
        setup(build) {
            build.onResolve({ filter: /^\.\/(runtime|loki)\.js$/ }, (args) => ({ path: join(root, `${args.path.slice(2, -3)}.browser.ts`) }));
        },
    }],
});

if (!result.success) {
    for (const message of result.logs) console.error(message);
    process.exit(1);
}

// Guard: the browser build must not contain Node.js or Bun APIs
const code = await Bun.file(join(root, 'dist', 'browser.js')).text();
const forbidden = [/\bnode:/, /\bprocess\./, /\bBuffer\./, /\bBun\./, /\brequire\(/, /\bfetch\(/];
const found = forbidden.filter((pattern) => pattern.test(code));
if (found.length > 0) {
    console.error(`dist/browser.js contains server APIs: ${found.join(', ')}`);
    process.exit(1);
}
const gzip = Bun.gzipSync(code).length;
console.log(`dist/browser.js  ${(code.length / 1024).toFixed(1)} KB (${(gzip / 1024).toFixed(1)} KB gzip)`);
