const { randomUUID } = require("node:crypto");
const id = "G-HTC2XB1M3Q";
const origin = "https://jiwa.invalid/";
const tag = "https://www.googletagmanager.com/gtag/js?id=" + id;
const events = new Set([
  "desktop_open",
  "desktop_close",
  "first_opt_in",
  "voice_started",
  "command_started",
  "update_downloaded",
  "update_installed",
  "active_minute",
]);
const providers = new Set([
  "gemini",
  "api",
  "openai",
  "chatgpt",
  "google",
  "routerlive",
  "local",
  "custom",
  "openrouter",
  "deepseek",
  "codex",
  "vercel",
]);
function payload(name, platform, version, provider) {
  if (!events.has(name)) return;
  const params = {
    desktop_os: platform === "darwin" ? "macOS" : "Windows",
    desktop_version: version,
  };
  if (name === "voice_started" || name === "command_started")
    params.provider_group = providers.has(provider) ? provider : "other";
  if (name === "active_minute") params.active_seconds = 60;
  return params;
}
function allowed(url) {
  const u = new URL(url);
  return (
    u.protocol === "https:" &&
    !u.port &&
    /^(?:www|region1)\.google-analytics\.com$/.test(u.hostname) &&
    u.pathname === "/g/collect" &&
    u.searchParams.get("tid") === id
  );
}

// The tag's entire document is static. No preload, app DOM, filesystem or user text.
function page() {
  return new Response(
    '<!doctype html><title>Jiwa Desktop</title><script async src="' +
      tag +
      '"></script>',
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; script-src https://www.googletagmanager.com; connect-src https://www.google-analytics.com https://region1.google-analytics.com; img-src https://www.google-analytics.com https://region1.google-analytics.com; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
function createTransport(key, intercept) {
  const { session, BrowserWindow } = require("electron");
  const ses = session.fromPartition(
    (intercept ? "test-" : "persist:jiwa-metrics-") + key,
    { cache: false },
  );
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
  ses.protocol.handle("https", async (request) => {
    try {
      if (request.url === origin) return page();
      if (request.url !== tag && !allowed(request.url))
        return new Response(null, { status: 403 });
      const options = {
        bypassCustomProtocolHandlers: true,
        redirect: "error",
        credentials: "omit",
        method: request.method,
        signal: AbortSignal.timeout(12000),
      };
      if (request.method === "POST") {
        options.body = await request.arrayBuffer();
        options.headers = {
          "Content-Type": request.headers.get("Content-Type") || "text/plain",
        };
      }
      if (intercept && request.url !== tag)
        return intercept(new Request(request.url, options));
      return await ses.fetch(request.url, options);
    } catch {
      return new Response(null, { status: 503 });
    }
  });
  const win = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
      backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e) => e.preventDefault());
  let lastAttempt = 0,
    ready;
  function initialize() {
    lastAttempt = Date.now();
    return win
      .loadURL(origin)
      .then(() =>
        wc.executeJavaScript(`
    if (!window.google_tag_manager) throw Error('Google tag unavailable');
    window.dataLayer = window.dataLayer || [];
    window.gtag = function(){ dataLayer.push(arguments); };
    gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
    gtag('js',new Date());
    gtag('config','${id}',{cookie_domain:'none',send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false});
    true;
  `),
      )
      .catch(() => false);
  }
  return {
    async send(name, params) {
      ready ??= initialize();
      if (
        !(await ready) &&
        !win.isDestroyed() &&
        Date.now() - lastAttempt >= 60000
      )
        ready = initialize();
      if ((await ready) && !win.isDestroyed())
        await wc.executeJavaScript(
          "window.gtag('event'," +
            JSON.stringify(name) +
            "," +
            JSON.stringify(params) +
            ");true;",
        );
    },
    close(clear) {
      if (!win.isDestroyed()) win.destroy();
      ses.protocol.unhandle("https");
      if (clear) return ses.clearStorageData();
    },
  };
}

function analytics({
  version,
  platform,
  save,
  active,
  open = createTransport,
}) {
  let transport, timer;
  const send = (name, provider) => {
    if (!transport) return;
    const params = payload(name, platform, version, provider);
    if (params) transport.send(name, params).catch(() => {});
  };
  function start(saved) {
    if (
      transport ||
      !["win32", "darwin"].includes(platform) ||
      !/^[a-f0-9-]{36}$/.test(saved?.key)
    )
      return;
    transport = open(saved.key);
    send("desktop_open");
    if (saved.version !== version) {
      send("update_installed");
      save({ ...saved, version });
    }
    timer = setInterval(() => {
      if (active()) send("active_minute");
    }, 60000);
    timer.unref();
  }
  function toggle(enabled) {
    if (enabled === true && !transport) {
      const next = { key: randomUUID(), version };
      save(next);
      start(next);
      send("first_opt_in");
    } else if (enabled === false) {
      clearInterval(timer);
      const old = transport;
      transport = null;
      save(null);
      return old?.close(true);
    }
  }
  return {
    start,
    toggle,
    send,
    get enabled() {
      return !!transport;
    },
    end() {
      clearInterval(timer);
      send("desktop_close");
    },
  };
}
module.exports = { analytics, createTransport, allowed, payload };
