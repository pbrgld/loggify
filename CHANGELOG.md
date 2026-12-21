# 📄 Changelog

All notable changes to this project will be documented in this file.

---

## [1.0.0-rc.2] – 2026-12-21

Second release candidate: faster defaults (faster than `console.log()` on Bun and Node.js), style templates and banners inside contexts. Published to npm with the dist-tag `next`.

### ✨ Added

- Style templates: define a combination of icons and styles once (`styles` constructor option or `defineStyle()`) and use it with `[style:name]text[/style]`; nested styles (up to 16 levels) restore the outer styling
- Emojis `file` (📄) and `folder` (📁)
- Banners inside contexts: `banner(content, { context: { id } })` buffers the banner with the context and renders it inside the context frame on flush

### ⚠️ Breaking

- `logCallerInformation` is now `false` by default: the caller information needs a stack trace per log line and was the largest cost of a log line. Enable it with `logCallerInformation: true` or per log line with `callerInformation: { forceCallerInformation: true }`

### ⚡ Performance

- Memory usage is read at most every 100 ms instead of for every log line (Bun about 0.8 µs, Node.js about 1.2 µs less per line)
- Caller information: parsed call sites are cached; Node.js reads the frame through the CallSite API instead of formatting the stack (unless source maps or a custom `Error.prepareStackTrace` are active)

### 🔒 Security

- Function and file names in the caller information are sanitized: a computed function name with escape sequences was written raw to the terminal

### 🐛 Fixed

- A custom `Error.prepareStackTrace` that does not return a string no longer drops the log line ("Caller unknown!" instead of an internal error)
- `Error.prepareStackTrace` and `Error.stackTraceLimit` are always restored, even if capturing the stack throws

---

## [1.0.0-rc.1] – 2026-12-21

Release candidate for 1.0.0: the public API is frozen. Published to npm with the dist-tag `next` (`npm install @pbrgld/loggify@next`).

### ⚠️ Breaking

- Removed the options `loglevel` (use `logLevel`) and `defaultCallerCallStackLevel` (use `callerStackLevel`)
- Removed the class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify` and `grafanaLokiAuthorizationHeader`. Use the named exports `stripAnsi`, `stringWidth`, `formatDuration` and `safeStringify`; the others were internal
- Removed the `GrafanaLoki` fields `connection` and `serverInfo` (use `loggify.grafanaLokiStatus`) and `context.logs`

### 🔧 Changed

- CI publishes prereleases with the npm dist-tag `next` and marks them as pre-release on GitHub

### 🔒 Security

- Getters of logged objects were still executed by the JSON serialization (object size line and Grafana Loki); they are now serialized as `"[Getter]"`

## [0.6.0] – 2026-12-20

### ⚠️ Breaking

- Requires Bun >= 1.5.0 or Node.js >= 22 (Node.js 20 is end of life)
- Without an explicit `logLevel` on the line, the level follows the log type: `error` is always logged, `warn`/`warning` from `minimal`, everything else at `full` (before: always `full`)
- `currentLogLevel` returns `LogLevel`; `console()` takes `unknown` for message and object; GrafanaLoki label values are `string | number | boolean`
- GrafanaLoki: without `isSecure` and without a scheme in the hostname, HTTPS is used (was HTTP). Set `isSecure: false` for plain HTTP
- GrafanaLoki: the context ID is no longer a label, it is part of the JSON log line (`contextId`)
- `overwriteCallerStackLevel: 0` is no longer replaced by the default level
- `generateContextId()` returns a UUID (v7 on Bun, v4 on Node.js)
- Output is collected per tick (max. 64 KB) and written synchronously; use `syncOutput: true` to write every line immediately
- Colors are detected automatically: no ANSI codes when stdout is not a terminal or `NO_COLOR` is set (`colors` option overrides)
- GrafanaLoki: the connection test no longer disables pushing; failed pushes are retried. Lines of a context are sent when the context is flushed (not sent when discarded)
- Objects are rendered by the runtime's native inspector (`Bun.inspect` / `util.inspect`) with a maximum depth of 10 (`objectDepth`)

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Runtime detection: native Bun APIs, Node.js compatibility mode as fallback (shown in the init log, `loggify.runtime`)
- GrafanaLoki batching with bounded queue, request timeout and automatic flush before exit; `grafanaLokiFlush()` and `grafanaLokiStatus`
- GrafanaLoki `levelOverwrite` and console-level `labels` are applied
- `close()` for graceful shutdown (open contexts, pending output, GrafanaLoki queue)
- GrafanaLoki retry with exponential backoff for network errors, timeouts, 429 and 5xx; label name normalization; default label for streams without labels; `maxLineBytes` and `batch.maxBytes`; warning when the queue is full
- Context limits (`contextLimits` incl. `maxCharsPerContext`), `syncOutput`, `objectDepth`, `logObjectSize`, `colors`, `stringWidth()`
- Unit and end-to-end tests with `bun test` (Bun and Node.js)

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Logging a circular object with GrafanaLoki enabled crashed the process (unhandled rejection)
- Logging an object with `BigInt` threw an exception
- A failed GrafanaLoki connection could be reported as connected
- Negative context duration for contexts with a single log line; `context.start` and `context.end` are now used
- `getObjectSize` reported sizes below 1 KB as KB
- Full badge rendered `custom=TRIGGER` as `TRIGGERundefined`
- Objects in a context ignored the stored context mode
- Option objects passed to `console()` and `grafanaLokiInit()` were modified
- Banner: wrapping by visible width per grapheme (emojis incl. ❤️, 1️⃣, 👨‍👩‍👧, flags, ANSI codes), styles continue on the next line and never leak into the frame, tabs no longer reset styles, no endless loop on very narrow terminals; Node.js width calculation matches Bun
- Output lost on `process.exit()` when stdout is a pipe with a slow reader
- A closed stdout (EPIPE, e.g. `app | head`) crashed the application
- GrafanaLoki: one invalid label name, a stream without labels or an oversized line made the whole batch fail; `toJSON()` returning undefined produced invalid JSON; response bodies were not released; re-initializing left the old client running; box drawing characters were removed from user messages
- An unclosed style leaked into later output; continuation lines were indented inside an active style
- Context titles with line breaks could forge log lines
- `logInit()` called by the user showed "Caller unknown"
- `safeStringify` could return the source code of a function

### 🔒 Security

- Terminal control sequences (cursor, screen, title, hyperlinks, bidi overrides) are neutralized; line breaks cannot forge log lines
- Warning when GrafanaLoki credentials are sent over HTTP
- Memory limits for contexts (lines and characters), rendered objects and the GrafanaLoki queue; bounded output buffer with backpressure
- Bidi overrides in object values are removed
- Collision-safe context IDs
- Getters of logged objects are no longer executed; no quadratic regex on object output

### ⚡ Performance

- About 6× faster with default options (16.6 µs → 2.6 µs per line on Bun); with `logCallerInformation: false, logMemoryUsage: false` 0.46 µs per line, 1.6× faster than `console.log`
- Timestamp formatting cached per second (was `toLocaleTimeString()` on every line)
- Precomputed badges, direct emoji lookup, numeric log levels, limited stack capture
- One write per tick instead of one per line; one write per context flush; GrafanaLoki batches limited by lines and bytes
- GrafanaLoki: one request per batch instead of one per log line

## [0.5.6] – 2026-05-15

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- You can now get the current log level that your instnace of loggify is set to

## [0.5.5] – 2026-05-06

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Fixed an issue where getSizeObject when sending an object to console caused an unhandeled exception on circular objects

## [0.5.4] – 2026-05-01

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Enhanced callerInformation options on console method to hide information for specific log line or force it when globally enabled or disabled
- Added new feature on console method to render a badge that comes in quite handy if you want to show combind logging of services or namespaces in one console. Define label and set color and inverse to immitate badge look-like

## [0.5.3] – 2025-09-03

### 🧼 Improved

- Added styling for logging when message values is boolean

---

## [0.5.2] – 2025-09-03

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Added logType mapping when initializing Loggify letting you use logType emojis on console level and overwriting with what ever value in GrafanaLoki log level

### 🧼 Improved

- Added styling for logging when message values are undefined, null or number

---

## [0.5.1] – 2025-08-15

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Banner did not use a default color and caused an ansi replace issue, when no frame color was set

---

## [0.5.0] – 2025-08-01

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Loggify banner method allows to render a banner - a frame containing a title and description

---

## [0.4.1] – 2025-07-31

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Emoji 🙂 "smiley"

### 🧼 Improved

- Space between emoji for log type metrics and the timestamp information

---

## [0.4.0] – 2025-07-29

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- When using the caller information you can now disable the function information

### ⚠️ Breaking

- ![breaking](https://img.shields.io/badge/change-breaking-red)  
  The caller level possibilities have been extended and thus the options have been rebuild as an object inside the console options

---

## [0.3.3] – 2025-07-28

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Emoji ✨ "create"
- Emoji ➕ "add"
- Emoji ➖ "remove"
- Emoji 🐞 "debug"

### 🧼 Improved

- Optimized the color schema for log types showing the same colors for tiny, mini and full
- Optimized file structure by using asset files

---

## [0.2.4] – 2025-07-24

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- Emoji 🔺 "upload"
- Emoji 🔻 "download"
- Emoji 🫆 "fingerprint"
- Emoji 🔐 "secure"
- Introduced color and mode to context based logging allowing to switch colors and decide whether to use full frame layout, marking start and end of context only or not visually render any context styles at all

### 🧼 Improved

- Accidently had typescript ^5 in peerDependencies causing some conflicts/warnings when installing Loggify to projects

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Fixed space on some emojis being rendered to close to the next information

---

## [0.2.3] – 2025-07-21

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Error => ReferenceError: \_\_filename is not defined

---

## [0.2.2] – 2025-07-21

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Error => needs an import attribute of type "json" in combination with package.json

---

## [0.2.1] – 2025-07-20

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- GrafanaLoki support for REST API Authorization has been implemented, supporting basic as well as bearer token

---

## [0.2.0] – 2025-07-20

> **Highlights:** Native integration to GrafanaLoki

### ✨ Added

- Named exports `Loggify`, `formatDuration`, `safeStringify`, `stringWidth`, `stripAnsi`
- Options `logLevel` and `callerStackLevel`
- GitHub Actions CI: Bun 1.5.0/latest, Node.js 22/24/26, Linux/macOS, typecheck, build, unit and end-to-end tests with coverage floor, package smoke test

- ![implemented](https://img.shields.io/badge/status-implemented-brightgreen) ![beta](https://img.shields.io/badge/stability-beta-yellow)  
  **Native Grafana Loki Integration** via HTTP Push API – no dependencies required

### 🧼 Improved

- Added indentation to the JSON object to move it more away from the left border
- Introduced "logTypeBadge" with modes: "off", "tiny", "mini", "full"

### 🗑️ Deprecated (removed in 1.0.0)

- Options `loglevel` and `defaultCallerCallStackLevel`
- Class methods `logInit`, `getCallerLocation`, `flattenObject`, `replaceAnsi`, `stripAnsi`, `replaceEmojis`, `padEndAnsiSafe`, `stringWidth`, `getLocalDateString`, `getLocalTimeString`, `formatDuration`, `getObjectSize`, `splitTextByNewLineLength`, `safeStringify`, `grafanaLokiAuthorizationHeader`
- `GrafanaLoki` fields `connection` and `serverInfo`, `context.logs`

### 🐛 Fixed

- Fixed broken frame rendering in context mode when using object

### ⚠️ Breaking

- ![breaking](https://img.shields.io/badge/change-breaking-red)  
  The boolean "typeTagUseEmoji" to control whether an emoji should be shown as log type indicator has been removed in favor of "logTypeBadge"

---
