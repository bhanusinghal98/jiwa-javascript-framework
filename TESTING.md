# Testing Jiwa

Run `npm ci` and then `npm test`. The same tests run with `npm run check`.
To run individual files with Node, run `npm run test:fixtures` once after installing dependencies.

## Reference files

The published timing, scoring, cost, demo, design and language examples use
[the original MIT-licensed snapshot](https://github.com/saadkamal/opensky/tree/8ffbe2c883efc585fba64ecfbaec617b4bfb1991).
Jiwa checks its own command parser, provider defaults, design tokens, stylesheet
counts, README links and animated demo separately from the archived documents.

The test setup uses Git and tar. It reads the pinned commit from a local Git
checkout at `../opensky-review` or the directory specified by
`JIWA_REFERENCE_ROOT`. With neither available it fetches that revision into
a temporary bare repository on the first run. For offline tests, point the
variable at a checkout containing the pinned commit. Files are cached under
`node_modules/.cache` with the upstream license. They are excluded from the
desktop distribution. Reinstalling dependencies clears the cache.

## Windows integration tests

Run each check separately on a Windows desktop with Chrome installed. Leave
the pointer and keyboard idle while the check owns a temporary window.
The tests stop if another application takes over the target.

```powershell
node scripts/start.js scripts/check-gemini-pause.js
node scripts/start.js scripts/check-command-chain.js
node scripts/start.js scripts/check-gemini-pause.js --actions
node scripts/start.js scripts/check-gemini-pause.js --tabs
node scripts/start.js scripts/check-gemini-pause.js --snap
node scripts/start.js scripts/check-gemini-pause.js --editor
node scripts/start.js scripts/check-window-tasks.js
node scripts/start.js scripts/check-update-ui.js
node scripts/start.js scripts/check-chatgpt-mic.js
node scripts/start.js scripts/check-analytics.js
node scripts/start.js scripts/check-layout.js
node scripts/start.js scripts/check-tasks.js
node scripts/start.js scripts/check-window-lifecycle.js --bar-test
```

The editor test requires VS Code to be installed and closed. Chrome runs
with an isolated profile. The browser test reads the selected tab title
after the page records a real click and a positive scroll offset.
The command sequence test uses two local Electron windows in place of
Notepad and Chrome. Analytics and email checks use local test data.

## Optional live voice tests

`node scripts/start.js scripts/check-live-voice.js --use-jiwa-connection`
uses the configured Gemini connection and consumes API quota. Add `--hinglish`
for the second set of phrases. These checks use synthetic speech and a
test image. They record the requested actions without executing them.
