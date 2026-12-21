# @pbrgld/Loggify

![Status](https://img.shields.io/badge/status-release%20candidate-orange?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=flat-square&logo=typescript)
![license](https://img.shields.io/npm/l/@pbrgld/loggify?style=flat-square)
![Bun.js](https://img.shields.io/badge/Bun.js-✓-black?style=flat-square&logo=bun)
![Node >=22](https://img.shields.io/badge/node-%3E=22.0.0-green?logo=node.js&style=flat-square)
[![CI](https://github.com/pbrgld/loggify/actions/workflows/ci.yml/badge.svg)](https://github.com/pbrgld/loggify/actions/workflows/ci.yml)
[![npm next](https://img.shields.io/npm/v/@pbrgld/loggify/next?style=flat-square&label=npm%40next)](https://www.npmjs.com/package/@pbrgld/loggify/v/next)
[![npm latest](https://img.shields.io/npm/v/@pbrgld/loggify/latest?style=flat-square&label=npm%40latest)](https://www.npmjs.com/package/@pbrgld/loggify)
![npm downloads](https://img.shields.io/npm/dt/@pbrgld/loggify?style=flat-square)
![Made with love](https://img.shields.io/badge/made%20with-%E2%9D%A4-red?style=flat-square)
[![Built with Claude Code](https://img.shields.io/badge/built%20with-Claude%20Code-D97757?style=flat-square&logo=claude&logoColor=white)](https://claude.com/claude-code)

> 🚀 **Project Status: Release Candidate**
>
> Loggify has been in production use across several projects for more than a year. Right on time for the end of 2026, Loggify moves to release candidate status – and in January, **v1.0.0** launches as the stable, production-ready release.
>
> 🧪 Try the release candidate: `bun add @pbrgld/loggify@next` (or `npm install @pbrgld/loggify@next`)
>
> 🙌 Your feedback, bug reports, and contributions are highly appreciated!
>
> ---

![Loggify Logo](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/loggify.png)

Loggify is a fast, zero-dependency logging library built for modern JavaScript and TypeScript runtimes – especially fun with Bun.js!

Designed for developers who want more expressive and structured logs without sacrificing performance, loggify brings a fresh logging experience using styled output, emoji-enhanced messages, and flushable contextual logs that keep related information together.

## 🚀 Features

- ⚡ **Zero dependencies** – lightweight and fast by design
- 🧵 **Context-aware logging** – group related logs and flush them together
- 🖨️ **Uses stdout instead of console.log** (Bun, Node.js) – for faster, cleaner output
- 🎨 **Styled text output** – control colors, formatting, and visibility
- 🕵️ **Caller info support** – trace logs back to where they were triggered
- 🕒 **Customizable timestamps** – add or remove as needed
- 😎 **Emoji-based or text-based tags** – switch as you like
- 🔌 **Native Grafana Loki Support** - go beyond console logging and push your logs to GrafanaLoki
- 🌐 **Browser support** – the same API logs to the browser console (styles, native objects, contexts, banners); bundlers such as Vite/SvelteKit pick the browser build automatically. See [Browser support](#-browser-support-sveltekit-vite-).
- 🔧 **Built natively for Bun (>= 1.5)** – uses Bun's native APIs (`Bun.inspect`, `Bun.stringWidth`, `Bun.stripANSI`, `Bun.randomUUIDv7`). On Node.js (>= 22) Loggify detects the runtime and activates a compatibility mode with Node.js fallbacks – same API, same output.

## ⚙️ Installation

You can install **Loggify** using either `bun` or `npm`:

### Using bun

```bash
bun add @pbrgld/loggify
```

### Using `npm` for node.js

```bash
npm install @pbrgld/loggify
```

> 📦 **Package format:** ES module with TypeScript declarations, zero dependencies. Use `import` – `require()` works on Bun and on Node.js ≥ 22.12. Server and browser builds are selected through the `exports` conditions of `package.json`, see [Browser support](#-browser-support-sveltekit-vite-).

## 🧩 Use in Your Code

**Loggify** works seamlessly with both **TypeScript** and **JavaScript** projects.

### TypeScript Example

```ts
import Loggify from "@pbrgld/loggify";

const loggify: Loggify = new Loggify();

loggify.console("Hello world");
```

### Simple console log

In the most simplest way, use the console method and provide a string as message to be sent to the console. As second parameter you can define a log type e.g. "okay", "success", "warn", "error" or the identifier for an emoji:

```ts
loggify.console("Hello world", "rocket");
```

![Output: simple console log](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseSimpleLog.png)

> 🧠 **Note:** Constructor Defaults & Auto-Configuration
>
> If the constructor is called without any arguments, a comprehensive default initialization is applied.
> This ensures that Loggify is fully functional out of the box, using sensible defaults for context management, output styling, and performance-optimized logging behavior.
> The defaults settings are:
>
> - Show log type as emoji
> - Log timestamp as time only
> - Show app's current memory consumption: Heap used, Heap total and total memory allocation in memory (rss), refreshed at most every 100 ms
> - Followed by the message provided
>
> Caller information (file, line and function the log was triggered from) is **off by default**: it needs a stack trace for every log line, which costs more than the rest of the line. Enable it when you need the extra detail for analysis – see [Caller information handling](#caller-information-handling).

### Constructor Parameters

You can configure Loggify by passing an options object to the constructor.
This allows you to customize the logger’s behavior to fit your project’s structure, output preferences, and runtime environment.

The available parameters are well-typed and fully documented through TypeScript definitions – so you can rely on auto-completion and inline hints in modern editors to explore all configuration options.

Simply pass the options you need – and omit the rest. Loggify applies sensible defaults for any parameters you leave out.

```ts
const loggify: Loggify = new Loggify({
  logCallerInformation: true,
  logMemoryUsage: false,
  logTimestamp: {
    enabled: true,
    mode: "dateTime",
  },
});
```

![Output: caller information enabled and memory usage removed via constructor](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/constructorNoMemCaller.png)

> 👆 **Hint:** This is an example, how to set the parameters in the constructor to enable caller information, remove the memory usage and log the timestamp in date-time mode.

#### 🔕 Init class in silent mode

By default, Loggify prints informative initialization details when a new instance is created. This includes:

- The logger’s internal setup status
- The name of the class
- The currently installed version of Loggify

This startup log provides transparency about the logging environment and is especially useful during development or debugging.

However, if you prefer a completely silent initialization, you can disable this behavior using the initSilent parameter:

```ts
const loggify: Loggify = new Loggify({ initSilent: true });
```

![Output: hide init information](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/constructorInitSilent.png)

### Text coloring and styling and using emojis

**Loggify** supports inline styling and emoji enhancements directly within your message strings, using a simple and expressive tag syntax inspired by HTML.

To apply styling or emojis, use square brackets followed by a type (ansi or emoji) and a colon-separated value.

#### Syntax

- [ansi:<style|color>] — Apply text styles or colors

  e.g., red, yellow, green, italic, underline, inverse

- [emoji:<name>] — Inject emoji symbols by keyword

  e.g., check, rocket, warning, bug

- [ansi:reset] — Resets the style to default (required to stop inherited formatting)

#### Example

```ts
loggify.console(
  "Hello [ansi:underline]world[ansi:reset]! This will be [ansi:red]red[ansi:reset] and [ansi:blue][ansi:inverse]blue[ansi:reset] text and showing an emoji [emoji:success]  ",
  "rocket"
);
```

![Output: Color, style and emoji logging](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseColorStyleEmoji.png)

This feature gives you powerful control over the visual appearance of your logs — without needing external dependencies or manual ANSI codes.

#### Style templates

Using the same combination of icon and styles again and again – e.g. for file names, IDs or warnings? Define it once as a style template and use it with a single tag: `[style:name]text[/style]`. Less code, less time, and every file name or ID always looks exactly the same.

```ts
// In the constructor …
const loggify = new Loggify({
  styles: {
    file: "[emoji:file] [ansi:bold][ansi:white][ansi:underline]",
    id: "[ansi:cyan][ansi:italic]",
  },
});

// … or at any time later (replaces a style with the same name)
loggify.defineStyle("alert", "[emoji:warn] [ansi:yellow][ansi:bold]");

loggify.console("Imported [style:file]customers.csv[/style] for tenant [style:id]4711[/style]", "success");
loggify.console("[style:alert]Quota at 92% – order [style:id]A-1001[/style] still processing[/style]", "warn");
```

![Output: style templates](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleStyleTemplates.png)

- A template is markup like in any message: `[ansi:...]` styles and `[emoji:...]` icons. Names may contain letters, digits, `_` and `-`.
- `[/style]` ends the innermost style. Nested styles are supported (up to 16 levels): after `[/style]` the styling of the outer style continues (its emojis are not repeated).
- Style templates work in messages, context titles, custom badges and banners. Unknown styles stay visible as text, so a typo is easy to spot.

### Log type badge

For best log experience, based on the system you app will be running, choose from 5 modes that allow you how to handle log type information:

1. off = no information/indicator at all is printed
2. tiny = first char of the log line, before timestamp is printed, shows a color indicator
3. mini = same as tiny, but instead of only 1 char the first three spaces are indicating the log type
4. full = is using the space of 10 characters to print color as well as log type as a text
5. emoji = use the space of only the first char in most efficient way, by printing an emoji. Remark: this might not be working on all systems you are using **Loggify**

![Output: Color, style and emoji logging](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleLogTypeBadge.png)

#### Custom log type badge

You want to use your own custom log type badge? No problem! Simply build the string for the log type option using the following syntax:

1. start with custom
2. use the ANSI color & styling mothod e.g. [ansi:orange]
3. give your log type badge a name
4. concatenate all three information with a =

```ts
loggify.console(
  `Use custom log badge types`,
  "custom=[ansi:orange][ansi:inverse]=myTag"
);
```

![Output: Custom log type badge](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleLogTypeBadgeCustom.png)

### Object Logging Made Clear and Informative

**Loggify** supports clean and structured logging of complex objects right out of the box.
Just pass any object to the logger, and **Loggify** will take care of the rest:

- ✅ Outputs in a readable and color-coded format, with type-specific highlighting
- 🧠 Automatically determines the buffer size and character length of the object
- 🧩 Supports deeply nested structures and mixed data types
- 🎯 Designed to preserve clarity, even in large or dynamic logs

This makes it easier to inspect the state of your application without losing track of key information – especially in asynchronous or data-heavy environments.

```ts
loggify.console("Hello world", "rocket", {}, object);
```

![Output: object logging](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseObject.png)

### Log example for time measuring

**Loggify** supports built-in performance metrics logging by passing a metrics object through the logger options.

You can provide:

- A start and end timestamp (e.g. from performance.now())
- Or a direct duration in milliseconds
- (Optionally) set the log type to 'metrics' to emphasize performance-related output

When metrics are provided, **Loggify** will automatically calculate and append the duration to the log message.
Even better: durations are automatically converted into human-readable formats like seconds, minutes, or hours — depending on the threshold — so they’re much easier to interpret at a glance.

```ts
// Start performance timer
const performanceTimerStart: number = performance.now();
// < Your code goes here
// End performance timer
const performanceTimerEnd: number = performance.now();
loggify.console("Hello world", "metrics", {
  metrics: {
    start: performanceTimerStart,
    end: performanceTimerEnd,
  },
});
```

This makes it simple to track the performance of asynchronous operations and benchmark critical sections of your application — without manual formatting or external tools.

![Output: metrics](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseMetrics.png)

> 🧠 **Advanced notice:** You can either pass the performance counter _start_ and end _metrics_ via the metrics object or alternatively you can pass milliseconds to the _duration_ parameter if you only have a result value.

### 🎚️ Set Log Level (Dynamically)

**Loggify** allows you to control the verbosity of your log output through log levels — either during _initialization_ or at _any time during runtime_.

When creating a new instance of the class, you can pass a logLevel parameter into the constructor. Supported levels are:

- "off" – disables all output
- "minimal" – logs only critical or essential events
- "full" – logs everything with full detail and styling

You can also update the log level at any point later using:

```ts
loggify.setLogLevel("minimal");
```

![Method: set log level](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseSetLogLevel.png)

### Assigning log messages to a log level

As mentioned in th section set log level, there are three log levels you can assign your log messages to. This you should do to dynamically and easy reduce logging in example prodution environment.

Assigning a log message to a log level is very simple and straight forward. In the Console Options is a parameter logLevel, just provide either one of the values:

- **off** - message will always be logged
- **minimal** - message will not be logged when log level is set to off
- **full** - message will only be logged whenlog level is set to full

```ts
// Set log level
loggify.setLogLevel("minimal");

// Define which log level the information should be assigned to
loggify.console("Off", "circleRed", { logLevel: "off" });
loggify.console("Minimal", "circleOrange", { logLevel: "minimal" });
loggify.console("Full", "circleBlue", { logLevel: "full" });
```

![Output: context based logging](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/assignedLogLevels.png)

> ⚠️ **Note:** When not explicitly setting a log level within the console options, the level follows the log type: `error` is assigned to **off** (always logged), `warn`/`warning` to **minimal**, every other type to **full**. So with `logLevel: "minimal"` in production you still see all warnings and errors.

### Context logging example

**Loggify** supports context-based logging, a powerful mechanism that lets you group related log messages under a shared execution context — and output them all at once, in a clean, structured block.

This is especially helpful for asynchronous workflows or parallel processes, where traditional logging often becomes fragmented and hard to follow.

#### 🔧 How It Works

1. Generate a unique contextId using the built-in **Loggify.generateContextId()** method.
2. Pass this contextId to each log call associated with the same logical process.
3. Instead of immediately printing, Loggify will collect all related logs in-memory using a performant internal HashMap.
4. Once the operation completes, call **Loggify.flush(contextId)** to output the entire log block to the console.

#### 🚀 Key Benefits

- 🧠 Consolidated Logs: All logs related to a context are grouped and printed together — no more scattered entries across hundreds of lines.
- 🕒 Optional Duration Tracking: Loggify measures and includes the total execution time for each context block.
- ⚡ High Performance: Logging operations are non-blocking and memory-efficient.
- ♾️ Fully Concurrent: You can manage an unlimited number of parallel logging contexts without interference.

📌 Example

```ts
// Define a unique contextID
const uniqueContextId: string = loggify.generateContextId();

// Initialize the context by passing contextID and optionally title as well as performance start
loggify.console("Demo function start", "init", {
  context: {
    id: uniqueContextId,
    title: "Demo function for documentation",
    start: performance.now(),
  },
});

// Append context based logging by adding the contextID in each log statement
loggify.console("Some logging inside the demo function", undefined, {
  context: { id: uniqueContextId },
});

// Finish by either error or success, adding contextID of course as well as performance end timer if you wish
loggify.console("Demo function end", "finished", {
  context: { id: uniqueContextId, end: performance.now() },
});

// Finally use the flush method and provide the contextID to send everything to console
loggify.flush(uniqueContextId);
```

![Output: context based logging](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseContext.png)

🚫 Discard context logging

> When using the flush method, you can pass the option "discardContextLog" which is a boolean. Set to _TRUE_ to not render what has been logged to the console. When is this handy to be uesed? -> When you initializes and start a function, you can start the contextual logging into memory and when your funtion exits with a logical error or inside the catch or finally block, you can use flush to log the issue to the console, while on the other hand when the function exists successfully, you may not want to render the contextual logging results, so on success, you'll flush the data from the memory and not rendering to console.

```ts
loggify.flush(contextId, { discardContextLog: true });
```

### Grafana Loki integration

**Loggify** comes with an integration to [Grafana Loki ↗](https://grafana.com/oss/loki/). Both, Grafana Loki and Loggify make it up to a perfect match. While **Loggify** shows you nicely and colourful logging information in your terminal of your application while things happen, Grafana Loki allows you to browse through the logs in a very nice way and query over the data you've logged, using **Loggify**.

![Example: log lines in the terminal and the push requests Grafana Loki receives](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleGrafanaLoki.png)

```ts
const loggify: Loggify = new Loggify({
  logTypeBadge: "tiny",
  logMemoryUsage: false,
  logCallerInformation: false,
  grafanaLoki: {
    hostname: "urlTo.grafanaLoki.server",
    port: 3100,
    isSecure: true,
    auth: {
      type: "basic",
      user: "username",
      pass: "securePassword",
    },
    labels: {
      app: "nameOfYouApp",
      env: "PROD",
      host: "this",
      job: "logger",
      level: "info",
    },
  },
});
```

In order to enable the GrafanaLoki integration, simply pass some data in the constructor of the **Loggify** class, such as:

- hostname (alternatively can also be IP address)
- port (default: 3100)
- isSecure (default: the scheme given in hostname, otherwise **HTTPS**; set `false` explicitly for plain HTTP – Loggify warns when credentials would be sent unencrypted)
- path (optional path prefix, e.g. behind a reverse proxy)
- timeoutMs (request timeout, default: 5000)
- maxLineBytes (longer lines are shortened and stay valid JSON, default: 262144 = Loki's default limit)
- batch (`size` default 500 lines per request, `maxBytes` default 1 MiB per request, `intervalMs` default 1000, `maxQueue` default 10000)
- auth
  - type (can be none, basic or bearer)
  - user (used for basic auth)
  - pass (used for basic auth)
  - bearerToken (when using bearer token)
- labels (optional object that allows you to define labels globally)

> 🧠 **Note:** About labels
>
> First of all the common recommendation for GrafanaLoki is not to use more than 5 labels in total, if possible. Second, the labels you define globally for GrafanaLoki within the constructor, you can overwrite any time on console level.

> ⚠️ **Important:** Do not push to GrafanaLoki
>
> There is some information that you wish not to push to GrafanaLoki and it should only be part of the local logging in the terminal? No problem, simply add `grafanaLoki: { doNotPush: true }` to the `LogConsoleOptions`.

Just to make the information sort of complete, to `grafanaLoki` object on console method within `LogConsoleOptions`, you can of course overwrite the level by using `levelOverwrite` and add additional labels on the detailed level or overwrite globally defined labels by using the `labels` object.

> ⚡ **Batching & retry:** Log lines are not sent one by one. They are queued and pushed in batches (one HTTP request per batch, one request at a time, with timeout). Network errors, timeouts, 429 and 5xx are retried with exponential backoff (1 s up to 30 s), so Loki may start after your application or restart while it runs. The connection test at startup is informational only. Label names are normalized to valid Loki names; a line without labels gets `service_name="loggify"`. Queued lines are sent automatically when the process ends on its own. `loggify.grafanaLokiStatus` shows the connection state, queued and dropped lines.

> 🛑 **Shutdown:** On `process.exit()` or a signal (SIGTERM in Docker/Kubernetes) call `await loggify.close()` first. It renders open contexts, writes pending output and sends all queued Loki lines:
>
> ```ts
> process.on("SIGTERM", async () => {
>   await loggify.close();
>   process.exit(0);
> });
> ```

> 🏷️ **Context ID:** The context ID is written into the JSON log line (`contextId`), not as a label: unique IDs as labels would create one stream per context and overload Loki. Query it with `{app="myApp"} | json | contextId="..."`.

### Caller information handling

When working with bigger projects or guest working in bogger projects that you are not familar with, especially when there is a lot of asynchronus code, the caller information becomes quite handy, because it shows you from which file and line in code the output has been initiated from - also the function name helps to clearly identify its origin.

Caller information is **off by default**, because it trades performance for detail: every log line needs a stack trace, which costs about as much as a whole `console.log()` (on Bun ~0.7 µs, on Node.js ~1.3 µs per line). Enable it where the detail helps your analysis – for the whole instance or for single log lines:

```ts
// For every log line of this instance
const loggify = new Loggify({ logCallerInformation: true });

// Only for this log line
loggify.console("Unexpected state", "warn", {
  callerInformation: { forceCallerInformation: true },
});
```

#### Overwrite caller stack level

Depending on your setup, it may be required that you on log detail level overwrite the parent or default caller stack level. For instance you initiate the loggify instance in a top code file and export the instance to use it in child files, you may want to use anoter call stack level to extract the informatation from where the loggify.console() method has been invoked. With the overwriteCallerStackLevel you can influence the information individually for each individual call of loggify.console().

The level counts the stack frames: `1` = Loggify's caller lookup, `2` = `console()`, `3` = the code that called `console()` (default). When you call Loggify through your own wrapper function, add one level per wrapper:

```ts
function log(message: string) {
  loggify.console(message, "info", {
    callerInformation: { overwriteCallerStackLevel: 4 },
  });
}
```

> 🧠 **Note:** Bun (JavaScriptCore) removes wrapper frames of calls in tail position (`return loggify.console(...)` or an arrow function with expression body). Use a block body in wrappers to keep the frame.

![Output: Caller Information](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/caseCallerInformation.png)

> 🧠 **Note:** Hide function
>
> Don't want to print the function? - When ever within the callstack a function is identified, by default the information is printed on in the log as part of the caller information. If for what reason ever you do not want to print this information, use `hideFunctionInfo: true` to hide it.

### Banner logging

Highlight important moments – deployments, phase changes, alerts, CI/CD steps – with a framed banner over the full terminal width. Title and description support `[ansi:...]` styling and `[emoji:...]` icons; the frame color is configurable.

```ts
loggify.banner("[emoji:rocket] Deployment started", { frame: { color: "green" } });
```

![Output: simple banner](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleBanner.png)

Add a description for more details. Long text is wrapped at the terminal width by visible width (emojis and ANSI codes are measured correctly), styles continue on the next line and never leak into the frame, tabs indent by four spaces:

```ts
loggify.banner(
  {
    title: "[emoji:circleRed] [ansi:yellow]Maintenance mode[ansi:reset] [emoji:circleRed]",
    description: `[ansi:bold]Import job paused[ansi:reset] while the database migration is running.
\t1. [ansi:cyan]Customers[ansi:reset] [emoji:okay]
\t2. [ansi:cyan]Orders[ansi:reset] [emoji:circleYellow] in progress
\t3. [ansi:cyan]Invoices[ansi:reset] [emoji:circleBlack] waiting
Long descriptions are wrapped at the terminal width, styles continue on the next line and never leak into the frame.`,
  },
  { frame: { color: "red" } }
);
```

![Output: banner with description](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleBannerDescription.png)

#### Banners inside a context

Pass a context to `banner()` – with the same options as for `console()` – and the banner becomes part of the context block: it is buffered with the other log lines of the context and rendered at its position inside the context frame when the context is flushed. Ideal as a section header for the phases of a job:

```ts
const id = loggify.generateContextId();
loggify.console("Nightly import started", "init", { context: { id, title: "Nightly import" } });
loggify.banner({ title: "Phase 1: Customers", description: "1,204 records from customers.csv" }, { context: { id }, frame: { color: "cyan" } });
loggify.console("Customers imported", "success", { context: { id } });
loggify.banner("Phase 2: Orders", { context: { id }, frame: { color: "cyan" } });
loggify.console("Orders imported", "success", { context: { id } });
loggify.flush(id);
```

![Output: banners inside a context](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/exampleBannerContext.png)

> 🧠 **Note:** Emojis with a variation selector (e.g. ⚠️, ⏱️) are rendered one or two cells wide depending on the terminal. Loggify measures them with two cells, like modern terminals; in terminals that draw them narrower the right frame border can shift by one cell.

### 🌐 Browser support (SvelteKit, Vite, …)

Loggify runs in the browser with the same API: what you log on the server appears in the terminal, what you log on the client appears in the browser console – styled, with native objects and with the console method of its log type. You do not need a plugin and no `if (browser)`: the package ships two builds and your bundler selects the right one.

| Where the code runs | Build | Output |
|---|---|---|
| Bun, Node.js, SvelteKit server (`+page.server.ts`, `hooks.server.ts`, SSR) | `dist/index.js` (`default` condition) | terminal (stdout) |
| Browser bundle of Vite/SvelteKit, webpack, esbuild, Rollup, Parcel | `dist/browser.js` (`browser` condition) | browser console (DevTools) |
| Browser without bundler (import map, CDN) | `@pbrgld/loggify/browser` | browser console (DevTools) |

#### SvelteKit example

Written for SvelteKit 3 and Svelte 5 (runes). One logger for both sides, e.g. in `src/lib/logger.ts`:

```ts
import Loggify from "@pbrgld/loggify";
import { browser, dev } from "$app/env"; // SvelteKit 2: "$app/environment"

export const loggify = new Loggify({
  initSilent: true,
  // the browser console is visible to every visitor: keep it quiet in production
  logLevel: browser && !dev ? "minimal" : "full",
});
```

```ts
// src/routes/+page.server.ts – runs on the server: terminal
import { loggify } from "#lib/logger.js"; // SvelteKit 2: "$lib/logger"

export function load() {
  loggify.console("Page data loaded", "success", {}, { route: "/" });
}
```

```ts
// src/hooks.server.ts – one context per request: terminal
import type { Handle } from "@sveltejs/kit/hooks"; // SvelteKit 2: "@sveltejs/kit"
import { loggify } from "#lib/logger.js";

export const handle: Handle = async ({ event, resolve }) => {
  const context = { id: loggify.generateContextId(), title: `${event.request.method} ${event.url.pathname}` };
  loggify.console("Request received", "info", { context });
  const response = await resolve(event);
  loggify.console(`Status ${response.status}`, "success", { context });
  loggify.flush(context.id);
  return response;
};
```

```svelte
<!-- src/routes/+page.svelte – runs in the browser: DevTools console -->
<script lang="ts">
  import { onMount } from "svelte";
  import { loggify } from "#lib/logger.js";

  let cart = $state({ items: 2, total: 49.9 });

  onMount(() => loggify.console("Client mounted", "info", {}, { route: "/" }));
  $effect(() => {
    loggify.console(`Cart total ${cart.total}`, "debug", {}, $state.snapshot(cart));
  });
</script>
```

During server-side rendering the module runs on the server (terminal), after hydration in the browser (console). `loggify.runtime` tells you where: `"bun"`, `"node"` or `"browser"`. In `vite dev` this works the same way; Vite also mirrors `console.warn`/`console.error` of the browser to the terminal.

> 💡 **Objects are live references:** the browser console shows an object when you expand it, with its current, not its logged value – this applies to every object, a `$state` object additionally appears as `Proxy(Object)`. Pass `$state.snapshot(value)` (or `structuredClone(value)` for plain objects) to log the value of that moment.

Without a bundler:

```html
<script type="module">
  import Loggify from "https://esm.sh/@pbrgld/loggify/browser";
  const loggify = new Loggify({ initSilent: true });
  loggify.console("Hello from the browser", "rocket");
</script>
```

#### What it looks like

The log type selects the console method – `error` → `console.error`, `warn`/`warning` → `console.warn`, `info` → `console.info`, `debug` → `console.debug`, everything else → `console.log` – so the level filter of DevTools works. Badges, timestamps and colors look like in the terminal:

![Browser: log types and badges](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/browserLogTypes.png)

Colors, styles, style templates, badges and caller information (file, line and function of the calling module):

![Browser: styles and caller information](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/browserStyles.png)

Objects are passed to the console as they are, so DevTools shows them expandable (shown expanded):

![Browser: native objects](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/browserObject.png)

A context is written as **one** console entry, with the most severe method of its lines (here `warn`, because the context contains a warning) – banners included. A discarded context writes nothing:

![Browser: context with banner](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/browserContext.png)

Banners are 80 characters wide in the console:

![Browser: banner](https://raw.githubusercontent.com/pbrgld/loggify/main/documentation/browserBanner.png)

#### Differences to the terminal

| Feature | Browser |
|---|---|
| Colors and styles | CSS (`%c`), colors chosen for the light and the dark DevTools theme; `colors: false` writes plain text |
| Objects | native and expandable; the size line is written as in the terminal (`logObjectSize`) |
| Memory usage | JavaScript heap of the page in Chromium browsers (`performance.memory`), nothing in Firefox and Safari |
| Banner width | 80 characters (the console has no columns); emojis can shift the right border, as their width depends on the font |
| Caller information | works – tested in Chrome, stack format of Firefox and Safari supported; shows the served file (in production builds the bundled chunk), so keep it off in production |
| Output | written immediately with one console call per line or context (`syncOutput` has no effect) |
| Grafana Loki | **not supported**: the credentials would be visible to every visitor. Send client logs through an endpoint of your own server |

> 🔐 **Security in the browser:** logged text is never used as format string – it is always passed as a `%s` value, so `%c`, `%s` or `%o` inside a message can neither style nor hide output. CSS is only built from Loggify's fixed palette, never from logged text, so a message cannot load an URL through CSS (`background:url(…)`). Remember that every visitor can open the console: do not log tokens or personal data, and use `logLevel: "minimal"` (or `"off"`) in production.

> 💡 **Tip:** DevTools shows the file and line of the `console` call on the right side of every entry. Vite adds dependencies to the DevTools ignore list in development, so the link points to your code; otherwise add `@pbrgld/loggify` to *Settings → Ignore list*.

### Output, limits and security

- **Output:** log lines of one tick (max. 64 KB) are written with one synchronous write at the end of the tick. Nothing is lost on `process.exit()`, a slow reader slows the logger down instead of filling the memory, and a closed reader (`app | head`, EPIPE) never crashes the application. If you mix Loggify with `console.log()` and need the exact order, use `new Loggify({ syncOutput: true })`.
- **Colors:** automatic – ANSI colors only when stdout is a terminal; `NO_COLOR` disables them, `FORCE_COLOR` forces them, `colors: true | false` overrides. Log files and container logs stay free of escape codes.
- **Context limits:** `contextLimits: { maxContexts: 1000, maxLogsPerContext: 10000, maxCharsPerContext: 1048576 }` (defaults) protect the memory when contexts are never flushed. The oldest context is flushed automatically; lines above the limit are counted and reported at flush. Loki lines of a context are sent when the context is flushed and dropped when it is discarded.
- **Objects:** rendered up to `objectDepth` levels (default: 10), arrays up to 100 items. Getters are never executed; circular references, `BigInt`, errors and `toJSON()` are handled. `logObjectSize: false` hides the size line and saves one serialization. Loggify never throws.
- **Terminal injection:** control characters in messages, badge labels and context titles are neutralized (only color/style codes are kept). Line breaks inside a message are indented, so they cannot forge a new log line.
- **Browser console:** see [Browser support](#-browser-support-sveltekit-vite-) – no format string injection, CSS only from a fixed palette, Grafana Loki disabled.

### Development

```bash
bun run typecheck   # TypeScript 7
bun run build       # dist/ for Bun and Node.js, plus dist/browser.js for browsers
bun test            # unit and end-to-end tests (incl. headless Chrome when installed)
bun run test:e2e    # builds dist/ and runs the end-to-end tests on Bun, Node.js and the browser build
bun run screenshots # regenerates the README screenshots in documentation/ (needs Google Chrome or CHROME_PATH)
```

**Release:** bump `version` in `package.json`, date the section in `CHANGELOG.md` and merge the release PR into `main`. CI runs all tests and, when they pass and the version is not on npm yet, publishes the package with provenance, creates the tag `vX.Y.Z` and the GitHub release. Prereleases (`X.Y.Z-rc.N`) are published with the dist-tag `next` and marked as pre-release.

## 🧭 Project Philosophy & Community Focus

This is the **first package** I’m sharing with the community – and it’s something I deeply care about.
With **Loggify**, my goal is to create a logging tool that helps developers stay focused, informed, and productive – especially when working on complex projects with asynchronous processes and nested dependencies.

Logging is not just a technical feature – it’s a **developer’s compass** in growing codebases.
When things get messy, good logs can mean the difference between clarity and chaos.

That’s why **Loggify** focuses on:

- ✅ **Simplicity** – clear API, no unnecessary complexity
- 🚀 **Performance** – using stdout, no dependencies
- 💡 **Developer Experience** – styled, structured, and readable logs
- 🔁 **General-purpose use cases** – helpful in any project context
- 🤝 **Community-driven development** – your input matters!

If **Loggify** helps you solve a problem, I’d love to hear about it – and I’m happy to support others in turning their ideas into reality. Let’s build something useful together.

### ⚡ Performance

With its defaults, Loggify is faster than a plain `console.log()` – while printing more (timestamp, badge, memory usage). Output is collected and written in 64 KB blocks instead of one write per line; the memory usage is read at most every 100 ms.

2,000,000 log lines, stdout redirected to `/dev/null`, whole process incl. startup, median of 3 runs (Apple M5 Pro, Bun 1.5.0, Node.js 26.2.0):

| Runtime | Variant | Time | Lines/s | CPU time | Max RSS |
|---|---|---:|---:|---:|---:|
| Bun | `console.log()` | 1.42 s | 1.41 M | 1.43 s | 47 MB |
| Bun | **Loggify defaults** | **0.97 s** | **2.07 M** | 1.07 s | 76 MB |
| Bun | Loggify + caller information | 2.95 s | 0.68 M | 3.14 s | 83 MB |
| Bun | Loggify bare | 0.21 s | 9.32 M | 0.24 s | 59 MB |
| Node.js | `console.log()` | 1.95 s | 1.03 M | 1.96 s | 101 MB |
| Node.js | **Loggify defaults** | **1.60 s** | **1.25 M** | 1.63 s | 138 MB |
| Node.js | Loggify + caller information | 5.77 s | 0.35 M | 5.83 s | 160 MB |
| Node.js | Loggify bare | 0.30 s | 6.76 M | 0.31 s | 98 MB |

- **defaults:** timestamp, emoji badge, memory usage
- **+ caller information:** defaults with `logCallerInformation: true` – a stack trace per log line; worth it while analysing, expensive at high volume
- **bare:** no timestamp, no memory usage, no badge

Memory stays flat: it does not grow with the number of lines. Reproduce with `bun run benchmark [lines ...]`.

### 🗺️ Roadmap – What’s Next for Loggify

Loggify is heading for its first stable release. The following features are already part of Loggify, and more are planned to make it even more powerful and flexible for all kinds of environments and use cases.

#### ✅ Implemented Features

- **📊 Native Grafana Loki Support (Zero-Dependency)**

  ![Implemented](https://img.shields.io/badge/status-implemented-brightgreen?style=flat-square)

  Loggify streams structured logs to a local or remote Grafana Loki instance via Loki’s REST push API (`/loki/api/v1/push`) – using native `fetch`, without any external dependency.

  - Batching (by lines and bytes), one request at a time, request timeout
  - Retry with exponential backoff for network errors, timeouts, 429 and 5xx – Loki may start after your application
  - Label validation, line size limits that keep the JSON valid, `logTypeMapping` and `levelOverwrite`
  - HTTPS by default, basic and bearer authentication, warning for credentials over HTTP
  - `close()` for graceful shutdown, `grafanaLokiStatus` for queued and dropped lines

  Works with your Loki + Promtail or Alloy + Grafana stack. See [Grafana Loki integration](#grafana-loki-integration).

- **🏷️ Banner Logging**

  ![Implemented](https://img.shields.io/badge/status-implemented-brightgreen?style=flat-square)

  Highlight important log entries in a visually distinct block: signal critical events, section headers, state transitions, start/end markers, alerts or build steps in CI/CD.

  - A title message and an optional description (subtext)
  - Color styling with ANSI codes for the frame and the text
  - Symbolic decorations with emojis (like 🚀🔴✅)
  - Wrapping at the terminal width with correct measuring of emojis and styles
  - Banners inside context logging: buffered with the context and rendered inside its frame when it is flushed

  See [Banner logging](#banner-logging).

- **🎨 Custom Style Templates (Tag-Based)**

  ![Implemented](https://img.shields.io/badge/status-implemented-brightgreen?style=flat-square)

  Instead of repeating icons and styles like `[ansi:bold][ansi:underline]` every time, define a template once and use **semantic tags** like `[style:file]` or `[style:alert]` – nested styles included. See [Style templates](#style-templates).

- **🌐 Browser Support**

  ![Implemented](https://img.shields.io/badge/status-implemented-brightgreen?style=flat-square)

  The same API logs to the browser console: styles as CSS, native objects, DevTools level filter, contexts and banners. Bundlers (Vite/SvelteKit, webpack, esbuild, Rollup) pick the browser build automatically. See [Browser support](#-browser-support-sveltekit-vite-).

#### 🧭 Planned Features

- **🛰️ Native AWS CloudWatch Integration**  
  Zero-dependency log forwarding by directly interacting with the AWS CloudWatch Logs API – high performance and full control while staying aligned with Loggify’s lightweight architecture.

## 🧰 Helpers

Some helpers are exported as functions:

```ts
import Loggify, { formatDuration, safeStringify, stringWidth, stripAnsi } from "@pbrgld/loggify";
```

> ⚠️ **Upgrading from 0.x:** 1.0 removed the option names `loglevel` (now `logLevel`) and `defaultCallerCallStackLevel` (now `callerStackLevel`), the helper methods of the class (use the named exports above) and the `GrafanaLoki` fields `connection` and `serverInfo` (use `loggify.grafanaLokiStatus`). See the [Changelog](https://github.com/pbrgld/loggify/blob/main/CHANGELOG.md).

## 📄 Changelog

You can find all notable changes in the [Changelog](https://raw.githubusercontent.com/pbrgld/loggify/main/CHANGELOG.md).

## 💬 Join the Community

Have questions about Loggify, want to report an issue, or just exchange ideas with other developers?  
Join our official [Discord server](https://discord.gg/tfTVbETMB9) to connect, discuss features, and stay up to date with the latest developments.

[![Join Discord](https://img.shields.io/discord/1399816272958459984?label=Join%20us%20on%20Discord&logo=discord&color=7289DA&logoColor=white)](https://discord.gg/tfTVbETMB9)

## 📝 License

This project is licensed under the MIT License – see the [LICENSE](./LICENSE) file for details.  
© 2025 Paul Bergold
