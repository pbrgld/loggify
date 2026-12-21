/**
 * Generates the README screenshots in documentation/ from real Loggify output.
 * Every terminal scenario runs as app.ts in a separate Bun process with colors forced; its ANSI output is converted to
 * HTML (terminal cell grid, dark theme) and rendered to PNG with headless Chrome.
 * Every browser scenario runs the browser build (dist/browser.js, run `bun run build` first) in headless Chrome: the
 * console calls are recorded and drawn in a console panel styled like Chrome DevTools (dark theme), with the CSS of
 * the %c values exactly as Loggify passed it.
 *
 * Usage: bun run screenshots [scenario ...]
 * Chrome: set CHROME_PATH when Google Chrome is not installed in the default location.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const entry = join(root, 'index.ts');
const browserBundle = join(root, 'dist', 'browser.js');
const outputDir = join(root, 'documentation');

/** Scenarios: file name in documentation/ and the code of app.ts (`Loggify` is imported) */
const scenarios: Record<string, string> = {
    caseSimpleLog: `
const loggify = new Loggify({ initSilent: true });
loggify.console("Hello world", "rocket");`,

    constructorNoMemCaller: `
const loggify = new Loggify({
  logCallerInformation: true,
  logMemoryUsage: false,
  logTimestamp: { enabled: true, mode: "dateTime" },
});
loggify.console("Hello world", "rocket");`,

    constructorInitSilent: `
const loggify = new Loggify({ initSilent: true });
loggify.console("Hello world", "rocket");
loggify.console("No init information printed", "info");`,

    caseColorStyleEmoji: `
const loggify = new Loggify({ initSilent: true });
loggify.console(
  "Hello [ansi:underline]world[ansi:reset]! This will be [ansi:red]red[ansi:reset] and [ansi:blue][ansi:inverse]blue[ansi:reset] text and showing an emoji [emoji:success]",
  "rocket"
);`,

    exampleLogTypeBadge: `
for (const logTypeBadge of ["emoji", "tiny", "mini", "full"] as const) {
  const loggify = new Loggify({ initSilent: true, logTypeBadge, logCallerInformation: false, logMemoryUsage: false });
  for (const type of ["success", "info", "debug", "warn", "error"] as const) {
    loggify.console(\`logTypeBadge: "\${logTypeBadge}" => \${type}\`, type);
  }
}`,

    exampleLogTypeBadgeCustom: `
const loggify = new Loggify({ initSilent: true, logTypeBadge: "full", logCallerInformation: false, logMemoryUsage: false });
loggify.console("Use custom log badge types", "custom=[ansi:orange][ansi:inverse]=myTag");
loggify.console("Import finished", "custom=[ansi:brightBlue][ansi:inverse]=IMPORT");
loggify.console("Built-in badge for comparison", "success");`,

    caseObject: `
const loggify = new Loggify({ initSilent: true });
const object = {
  id: 42,
  name: "Loggify",
  active: true,
  tags: ["bun", "logger", "zero-dependency"],
  owner: { name: "Paul", since: 2025 },
  lastLogin: undefined,
};
loggify.console("Hello world", "rocket", {}, object);`,

    caseMetrics: `
const loggify = new Loggify({ initSilent: true });
const performanceTimerStart = performance.now();
const performanceTimerEnd = performanceTimerStart + 1234.567;
loggify.console("Hello world", "metrics", {
  metrics: { start: performanceTimerStart, end: performanceTimerEnd },
});
loggify.console("Long running job", "metrics", { metrics: { duration: 3_723_456 } });`,

    caseSetLogLevel: `
const loggify = new Loggify({ initSilent: true });
loggify.setLogLevel("minimal");
loggify.setLogLevel("minimal");
loggify.setLogLevel("full");`,

    assignedLogLevels: `
const loggify = new Loggify({ initSilent: true });
loggify.setLogLevel("minimal");
loggify.console("Off", "circleRed", { logLevel: "off" });
loggify.console("Minimal", "circleOrange", { logLevel: "minimal" });
loggify.console("Full", "circleBlue", { logLevel: "full" });
loggify.console("Errors are always logged", "error");
loggify.console("Warnings from minimal", "warn");`,

    caseContext: `
const loggify = new Loggify({ initSilent: true, logMemoryUsage: false });
const uniqueContextId = loggify.generateContextId();
loggify.console("Demo function start", "init", {
  context: { id: uniqueContextId, title: "Demo function for documentation", start: performance.now() - 152.3 },
});
loggify.console("Some logging inside the demo function", undefined, { context: { id: uniqueContextId } });
loggify.console("Payload received", "download", { context: { id: uniqueContextId } }, { items: 3, ok: true });
loggify.console("Demo function end", "finished", { context: { id: uniqueContextId, end: performance.now() } });
loggify.flush(uniqueContextId);`,

    exampleBanner: `
const loggify = new Loggify({ initSilent: true });
loggify.banner("[emoji:rocket] Deployment started", { frame: { color: "green" } });`,

    exampleBannerDescription: `
const loggify = new Loggify({ initSilent: true });
loggify.banner(
  {
    title: "[emoji:circleRed] [ansi:yellow]Maintenance mode[ansi:reset] [emoji:circleRed]",
    description: \`[ansi:bold]Import job paused[ansi:reset] while the database migration is running.
\\t1. [ansi:cyan]Customers[ansi:reset] [emoji:okay]
\\t2. [ansi:cyan]Orders[ansi:reset] [emoji:circleYellow] in progress
\\t3. [ansi:cyan]Invoices[ansi:reset] [emoji:circleBlack] waiting
Long descriptions are wrapped at the terminal width, styles continue on the next line and never leak into the frame.\`,
  },
  { frame: { color: "red" } }
);`,

    exampleGrafanaLoki: `
// Local stand-in for Grafana Loki: prints the push requests exactly as Loki receives them
const received: { stream: Record<string, string>; values: [string, string][] }[] = [];
const loki = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/loki/api/v1/push") return Response.json({ version: "3.5.0", revision: "stand-in" });
    received.push(...(await request.json()).streams);
    return new Response(null, { status: 204 });
  },
});

const loggify = new Loggify({
  initSilent: true,
  logTypeBadge: "tiny",
  logMemoryUsage: false,
  grafanaLoki: { hostname: "127.0.0.1", port: loki.port, isSecure: false, labels: { app: "shop", env: "prod" } },
});
loggify.console("Order 4711 created", "success", {}, { orderId: 4711, items: 3, total: 89.9 });
loggify.console("Payment provider slow (2.4 s)", "warn");
loggify.console("Payment failed: card declined", "error", { grafanaLoki: { labels: { team: "payments" } } });
loggify.console("Only in the terminal", "info", { grafanaLoki: { doNotPush: true } });
await loggify.close();
loki.stop(true);

const gray = "\\x1b[90m", cyan = "\\x1b[36m", reset = "\\x1b[0m";
console.log(\`\\n\${gray}── received by Grafana Loki (POST /loki/api/v1/push) ──\${reset}\`);
for (const { stream, values } of received) {
  const labels = Object.entries(stream).map(([key, value]) => \`\${cyan}\${key}\${reset}=\"\${value}\"\`).join(", ");
  for (const [, line] of values) console.log(\`{\${labels}}\\n  \${gray}\${line}\${reset}\`);
}`,

    exampleStyleTemplates: `
const loggify = new Loggify({
  initSilent: true,
  logMemoryUsage: false,
  styles: {
    file: "[emoji:file] [ansi:bold][ansi:white][ansi:underline]",
    id: "[ansi:cyan][ansi:italic]",
  },
});
loggify.defineStyle("alert", "[emoji:warn] [ansi:yellow][ansi:bold]");
loggify.console("Imported [style:file]customers.csv[/style] for tenant [style:id]4711[/style]", "success");
loggify.console("[style:alert]Quota at 92% – order [style:id]A-1001[/style] still processing[/style]", "warn");`,

    exampleBannerContext: `
const loggify = new Loggify({ initSilent: true, logMemoryUsage: false });
const id = loggify.generateContextId();
loggify.console("Nightly import started", "init", { context: { id, title: "Nightly import" } });
loggify.banner({ title: "Phase 1: Customers", description: "1,204 records from customers.csv" }, { context: { id }, frame: { color: "cyan" } });
loggify.console("Customers imported", "success", { context: { id } });
loggify.banner("Phase 2: Orders", { context: { id }, frame: { color: "cyan" } });
loggify.console("Orders imported", "success", { context: { id } });
loggify.flush(id);`,

    caseCallerInformation: `
const loggify = new Loggify({ initSilent: true, logCallerInformation: true, logMemoryUsage: false });

function log(message: string) {
  loggify.console(message, "info", { callerInformation: { overwriteCallerStackLevel: 4 } });
}

function importCustomers() {
  loggify.console("Called directly inside a function", "create");
  log("Called through a wrapper (overwriteCallerStackLevel: 4)");
  loggify.console("Function information hidden", "info", { callerInformation: { hideFunctionInfo: true } });
}
importCustomers();`,
};

/** Browser scenarios: code of app.js in the page (`Loggify` is imported from the browser build) */
const browserScenarios: Record<string, string> = {
    browserLogTypes: `
const loggify = new Loggify({ initSilent: true, logMemoryUsage: false });
loggify.console("Checkout loaded", "success");
loggify.console("3 items in the cart", "info");
loggify.console("Cart state restored from localStorage", "debug");
loggify.console("Payment provider slow (2.4 s)", "warn");
loggify.console("Payment failed: card declined", "error");
const badges = new Loggify({ initSilent: true, logMemoryUsage: false, logTypeBadge: "full" });
badges.console('Same types with logTypeBadge: "full"', "success");
badges.console("Shipping costs calculated", "info");
badges.console("Coupon expired", "warn");`,

    browserStyles: `
const loggify = new Loggify({
  initSilent: true,
  logCallerInformation: true,
  styles: { product: "[emoji:star] [ansi:bold][ansi:cyan]", price: "[ansi:green][ansi:bold]" },
});
function addToCart() {
  loggify.console("Added [style:product]Riding boots[/style] for [style:price]129.90 €[/style]", "add");
}
addToCart();
loggify.console("[ansi:underline]Colors[ansi:reset], [ansi:italic]styles[ansi:reset] and [ansi:red][ansi:inverse] badges [ansi:reset] as in the terminal [emoji:heartGreen]", "rocket");
loggify.console("Order", "info", { badge: { label: "A-1001", color: "orange", inverse: true } });`,

    browserObject: `
const loggify = new Loggify({ initSilent: true, logMemoryUsage: false });
loggify.console("API response", "download", {}, {
  id: 42,
  name: "Loggify",
  active: true,
  tags: ["bun", "browser", "zero-dependency"],
  owner: { name: "Paul", since: 2025 },
});`,

    browserContext: `
const loggify = new Loggify({ initSilent: true, logMemoryUsage: false });
const id = loggify.generateContextId();
loggify.console("Checkout started", "init", { context: { id, title: "Checkout", start: performance.now() - 412.7 } });
loggify.banner({ title: "Payment", description: "Card ending 4242" }, { context: { id }, frame: { color: "cyan" } });
loggify.console("Payment provider slow (2.4 s)", "warn", { context: { id } });
loggify.console("Order created", "success", { context: { id } }, { orderId: 4711, total: 129.9 });
loggify.flush(id);

const discarded = loggify.generateContextId();
loggify.console("Not shown: discarded on success", "info", { context: { id: discarded } });
loggify.flush(discarded, { discardContextLog: true });`,

    browserBanner: `
const loggify = new Loggify({ initSilent: true });
loggify.banner(
  { title: "[ansi:bold]Shop client ready[ansi:reset]", description: "[ansi:cyan]Build[ansi:reset] 2026.12.21 · [ansi:cyan]Locale[ansi:reset] de-DE · [ansi:cyan]API[ansi:reset] https://api.example.com" },
  { frame: { color: "green" } }
);`,
};

/** Terminal theme */
const theme = {
    background: '#1e1f29',
    foreground: '#e6e6e6',
    colors: ['#3b3d4a', '#ff5c57', '#5af78e', '#f3f99d', '#57c7ff', '#ff6ac1', '#9aedfe', '#e6e6e6',
        '#7a7c8c', '#ff7b72', '#7ee787', '#ffe58f', '#79c0ff', '#ff9bd2', '#b3f0ff', '#ffffff'],
};

/** xterm 256 color palette entry */
function color256(n: number): string {
    if (n < 16) return theme.colors[n]!;
    if (n < 232) {
        const v = [0, 95, 135, 175, 215, 255];
        const i = n - 16;
        return `rgb(${v[Math.floor(i / 36)]},${v[Math.floor(i / 6) % 6]},${v[i % 6]})`;
    }
    const gray = 8 + (n - 232) * 10;
    return `rgb(${gray},${gray},${gray})`;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Cell width as common terminals (e.g. VS Code) render it: text-style symbols made emoji by VS16 (ℹ️, ⚠️) take one
 * cell; emoji/emojis.ts pads them with a space for that reason.
 */
function isWide(segment: string): boolean {
    if (Bun.stringWidth(segment) !== 2) return false;
    return !(segment.includes('\uFE0F') && !/^\p{Emoji_Presentation}/u.test(segment));
}

/** Converts ANSI (SGR) output into HTML; characters with a width of two get exactly two cells */
function ansiToHtml(ansi: string): string {
    const state = { fg: '', bg: '', bold: false, dim: false, italic: false, underline: false, inverse: false, hidden: false, strike: false };
    const reset = () => Object.assign(state, { fg: '', bg: '', bold: false, dim: false, italic: false, underline: false, inverse: false, hidden: false, strike: false });
    let html = '';

    const style = () => {
        const fg = state.inverse ? state.bg || theme.background : state.fg || theme.foreground;
        const bg = state.inverse ? state.fg || theme.foreground : state.bg;
        const css = [`color:${fg}`];
        if (bg) css.push(`background:${bg}`);
        if (state.bold) css.push('font-weight:700');
        if (state.dim) css.push('opacity:.6');
        if (state.italic) css.push('font-style:italic');
        const lines = [state.underline && 'underline', state.strike && 'line-through'].filter(Boolean).join(' ');
        if (lines) css.push(`text-decoration:${lines}`);
        if (state.hidden) css.push('visibility:hidden');
        return css.join(';');
    };

    for (const part of ansi.split(/(\x1b\[[\d;]*m)/)) {
        const sgr = /^\x1b\[([\d;]*)m$/.exec(part);
        if (sgr) {
            const codes = (sgr[1] || '0').split(';').map(Number);
            for (let i = 0; i < codes.length; i++) {
                const code = codes[i]!;
                if (code === 0) reset();
                else if (code === 1) state.bold = true;
                else if (code === 2) state.dim = true;
                else if (code === 3) state.italic = true;
                else if (code === 4) state.underline = true;
                else if (code === 7) state.inverse = true;
                else if (code === 8) state.hidden = true;
                else if (code === 9) state.strike = true;
                else if (code === 22) state.bold = state.dim = false;
                else if (code === 23) state.italic = false;
                else if (code === 24) state.underline = false;
                else if (code === 27) state.inverse = false;
                else if (code === 28) state.hidden = false;
                else if (code === 29) state.strike = false;
                else if (code >= 30 && code <= 37) state.fg = theme.colors[code - 30]!;
                else if (code >= 90 && code <= 97) state.fg = theme.colors[code - 82]!;
                else if (code === 39) state.fg = '';
                else if (code >= 40 && code <= 47) state.bg = theme.colors[code - 40]!;
                else if (code >= 100 && code <= 107) state.bg = theme.colors[code - 92]!;
                else if (code === 49) state.bg = '';
                else if ((code === 38 || code === 48) && codes[i + 1] === 5) {
                    const value = color256(codes[i + 2] ?? 0);
                    if (code === 38) state.fg = value;
                    else state.bg = value;
                    i += 2;
                }
            }
            continue;
        }
        if (!part) continue;
        let text = '';
        for (const { segment } of segmenter.segment(part)) {
            if (segment === '\n') text += '\n';
            else if (isWide(segment)) text += `<span class="w2">${escapeHtml(segment)}</span>`;
            else if (Bun.stringWidth(segment) === 2) text += `<span class="w1">${escapeHtml(segment)}</span>`;
            else text += escapeHtml(segment);
        }
        html += `<span style="${style()}">${text}</span>`;
    }
    return html;
}

/** Every screenshot uses the same terminal width, so all images share one size and font scale in the README */
const COLUMNS = 116;
const CELL_WIDTH = 8.43;
const LINE_HEIGHT = 20;
const PADDING = 20;
const TITLE_BAR = 32;

function page(html: string, columns: number, lines: number): { html: string; width: number; height: number } {
    if (columns > COLUMNS) throw new Error(`Output is ${columns} columns wide, the terminal has ${COLUMNS}`);
    const width = Math.ceil(COLUMNS * CELL_WIDTH + PADDING * 2);
    const height = Math.ceil(lines * LINE_HEIGHT + PADDING * 2 + TITLE_BAR);
    return {
        width,
        height,
        html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent}
.window{width:${width}px;height:${height}px;box-sizing:border-box;background:${theme.background};border-radius:10px;overflow:hidden}
.bar{height:${TITLE_BAR}px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#2a2c38}
.bar i{width:12px;height:12px;border-radius:50%;display:block}
pre{margin:0;padding:${PADDING}px;font:14px/${LINE_HEIGHT}px Menlo,"SF Mono",Consolas,monospace;color:${theme.foreground};white-space:pre}
.w2{display:inline-block;width:2ch;text-align:center}
.w1{display:inline-block;width:1ch;white-space:nowrap}
</style></head><body><div class="window"><div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div><pre>${html}</pre></div></body></html>`,
    };
}

function chromePath(): string {
    const candidates = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', Bun.which('google-chrome'), Bun.which('chromium')];
    const found = candidates.find((path): path is string => Boolean(path) && existsSync(path!));
    if (!found) throw new Error('Chrome not found: set CHROME_PATH');
    return found;
}

async function render(name: string, code: string, workDir: string, chrome: string): Promise<void> {
    const app = join(workDir, 'app.ts');
    // Simulates a terminal of COLUMNS width (banners use the terminal width)
    writeFileSync(app, `import Loggify from ${JSON.stringify(entry)};\nObject.defineProperty(process.stdout, "columns", { value: ${COLUMNS} });\n${code.trimStart()}\n`);

    const child = Bun.spawn([process.execPath, app], { cwd: workDir, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: undefined } });
    const [output, errors, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (exitCode !== 0) throw new Error(`${name}: scenario failed\n${errors}`);

    const text = output.replace(/\n+$/, '');
    const lines = text.split('\n');
    const columns = Math.max(...lines.map((line) => Bun.stringWidth(line)));
    const { html, width, height } = page(ansiToHtml(text), columns, lines.length);

    const htmlFile = join(workDir, `${name}.html`);
    writeFileSync(htmlFile, html);
    const target = join(outputDir, `${name}.png`);
    const chromeRun = Bun.spawn([chrome, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
        '--default-background-color=00000000', `--window-size=${width},${height}`, `--screenshot=${target}`, `file://${htmlFile}`], { stdout: 'ignore', stderr: 'pipe' });
    if (await chromeRun.exited !== 0) throw new Error(`${name}: Chrome failed\n${await new Response(chromeRun.stderr).text()}`);
    console.log(`documentation/${name}.png  ${lines.length} lines`);
}

/** Page of a browser scenario: records the console calls, runs app.js and draws the calls as a console panel */
function browserPage(width: number): string {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent}
.window{width:${width}px;box-sizing:border-box;background:#282828;border-radius:10px;overflow:hidden;font:12px system-ui,-apple-system,"Segoe UI",sans-serif;color:#e3e3e3}
.bar{height:${TITLE_BAR}px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#3c3c3c}
.bar i{width:12px;height:12px;border-radius:50%;display:block}
.bar span{margin-left:14px;color:#c7c7c7}
.tabs{display:flex;gap:18px;padding:0 12px;height:28px;align-items:center;border-bottom:1px solid #4a4a4a;color:#c7c7c7}
.tabs b{color:#e3e3e3;font-weight:400;border-bottom:2px solid #7cacf8;padding:6px 0 5px}
.filter{display:flex;gap:10px;padding:0 12px;height:26px;align-items:center;border-bottom:1px solid #4a4a4a;color:#9aa0a6}
.filter u{text-decoration:none;flex:1;background:#202124;border-radius:3px;padding:2px 8px;color:#80868b}
.row{display:flex;gap:6px;padding:3px 12px 3px 8px;border-bottom:1px solid #3a3a3a;font:13px/18px Menlo,"SF Mono",Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.row .icon{width:14px;flex:none;text-align:center}
.row.warn{background:#413c26;color:#ffd88c;border-color:#665500}
.row.error{background:#4e3534;color:#f9dedc;border-color:#8c1d18}
.row.debug .icon::before{content:""}
.row.warn .icon::before{content:"⚠";color:#ffc94d}
.row.error .icon::before{content:"✖";color:#f28b82}
.obj{display:inline-block;vertical-align:top}
.k{color:#c58af9}.s{color:#f28b54}.n{color:#9980ff}.b{color:#9980ff}.p{color:#e3e3e3}
.prompt{padding:3px 12px 6px 28px;color:#7cacf8;font:13px/18px Menlo,monospace}
</style></head><body><div class="window" id="window"><div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span>DevTools – localhost:5173</span></div>
<div class="tabs"><span>Elements</span><b>Console</b><span>Sources</span><span>Network</span><span>Application</span></div>
<div class="filter"><span>⊘</span><span>top ▾</span><u>Filter</u><span>All levels ▾</span></div>
<div id="console"></div><div class="prompt">›</div></div>
<script>
const rows = [];
for (const method of ['log', 'debug', 'info', 'warn', 'error']) console[method] = (...args) => rows.push({ method, args });

const esc = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function preview(value) {
    if (typeof value === 'string') return '<span class="s">"' + esc(value) + '"</span>';
    if (typeof value === 'number' || typeof value === 'boolean') return '<span class="n">' + value + '</span>';
    if (Array.isArray(value)) return '<span class="p">Array(' + value.length + ')</span>';
    if (value && typeof value === 'object') return '<span class="p">{…}</span>';
    return '<span class="p">' + esc(String(value)) + '</span>';
}
function inline(value) {
    if (Array.isArray(value)) return '(' + value.length + ') [' + value.map(preview).join(', ') + ']';
    return '{' + Object.entries(value).map(([key, item]) => '<span class="k">' + esc(key) + '</span>: ' + preview(item)).join(', ') + '}';
}
/** An object as DevTools shows it after expanding it once */
function objectHtml(value) {
    const lines = Object.entries(value).map(([key, item]) => '  <span class="k">' + esc(key) + '</span>: ' + (item && typeof item === 'object' ? '▶ ' + inline(item) : preview(item)));
    return '<span class="obj">▼ ' + inline(value) + '\\n' + lines.join('\\n') + '</span>';
}
function render() {
    const target = document.getElementById('console');
    for (const { method, args } of rows) {
        let html = '', css = '', index = 1;
        const format = String(args[0]);
        for (let i = 0; i < format.length; i++) {
            if (format[i] === '%' && 'cso'.includes(format[i + 1])) {
                const specifier = format[++i];
                const value = args[index++];
                if (specifier === 'c') css = value;
                else if (specifier === 's') { const span = document.createElement('span'); span.style.cssText = css; span.textContent = value; html += span.outerHTML; }
                else html += objectHtml(value);
            }
            else html += esc(format[i]);
        }
        target.insertAdjacentHTML('beforeend', '<div class="row ' + method + '"><span class="icon"></span><div>' + html + '</div></div>');
    }
    document.body.dataset.height = String(Math.ceil(document.getElementById('window').getBoundingClientRect().height));
}
import('/app.js').then(render, (error) => { document.body.dataset.error = String(error); });
</script></body></html>`;
}

async function renderBrowser(name: string, code: string, workDir: string, chrome: string): Promise<void> {
    if (!existsSync(browserBundle)) throw new Error('dist/browser.js missing: run `bun run build` first');
    const width = Math.ceil(COLUMNS * CELL_WIDTH + PADDING * 2);
    const app = `import Loggify from '/browser.js';\n${code.trimStart()}\n`;
    const server = Bun.serve({
        port: 0,
        fetch(request) {
            const { pathname } = new URL(request.url);
            if (pathname === '/browser.js') return new Response(Bun.file(browserBundle), { headers: { 'Content-Type': 'text/javascript' } });
            if (pathname === '/app.js') return new Response(app, { headers: { 'Content-Type': 'text/javascript' } });
            return new Response(browserPage(width), { headers: { 'Content-Type': 'text/html' } });
        },
    });
    try {
        const url = `http://127.0.0.1:${server.port}/`;
        const flags = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=3000'];
        // First run: height of the panel
        const measure = Bun.spawn([chrome, ...flags, `--window-size=${width},2000`, '--dump-dom', url], { stdout: 'pipe', stderr: 'ignore' });
        const dom = await new Response(measure.stdout).text();
        await measure.exited;
        const failed = /data-error="([^"]*)"/.exec(dom);
        if (failed) throw new Error(`${name}: scenario failed: ${failed[1]}`);
        const height = Number(/data-height="(\d+)"/.exec(dom)?.[1]);
        if (!height) throw new Error(`${name}: page did not render`);

        const target = join(outputDir, `${name}.png`);
        const shot = Bun.spawn([chrome, ...flags, '--force-device-scale-factor=2', '--default-background-color=00000000', `--window-size=${width},${height}`, `--screenshot=${target}`, url], { stdout: 'ignore', stderr: 'pipe' });
        if (await shot.exited !== 0) throw new Error(`${name}: Chrome failed\n${await new Response(shot.stderr).text()}`);
        console.log(`documentation/${name}.png  browser`);
    } finally {
        server.stop(true);
    }
}

const allScenarios = { ...scenarios, ...browserScenarios };
const selected = process.argv.slice(2);
const names = selected.length > 0 ? selected : Object.keys(allScenarios);
const unknown = names.filter((name) => !(name in allScenarios));
if (unknown.length > 0) throw new Error(`Unknown scenario(s): ${unknown.join(', ')}`);

const workDir = mkdtempSync(join(tmpdir(), 'loggify-screenshots-'));
try {
    const chrome = chromePath();
    for (const name of names) {
        if (name in browserScenarios) await renderBrowser(name, browserScenarios[name]!, workDir, chrome);
        else await render(name, scenarios[name]!, workDir, chrome);
    }
} finally {
    rmSync(workDir, { recursive: true, force: true });
}
