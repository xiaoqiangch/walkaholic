/* 步迷 Walkaholic · Service Worker
 * 目标：装到 iPhone 主屏后，即使在户外没网（或 Mac 关了服务）也能打开继续走。
 * 策略：
 *   - 跳过 API、管理后台与平台内部路径（绝不拦截 /api/*、/admin/*、/__aistudio*、/_aistudio*）
 *   - 应用外壳（html/css/js/manifest/图标）：install 时预缓存，stale-while-revalidate
 *   - 绝不缓存代理热身页或错误 HTML（防止 502 warmup 页污染缓存）
 *   - 跨域请求一律不碰
 */
const VERSION = "walkaholic-v61-safe";
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./data.js",
  "./providers.js",
  "./territory.js",
  "./fief.js",
  "./exif.js",
  "./geo.js",
  "./watch.html",
  "./manifest.webmanifest",
  "./icons/app-180.png",
  "./icons/app-192.png",
  "./icons/app-512.png"
];

function shouldBypassPath(pathname) {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/__aistudio") ||
    pathname.startsWith("/_aistudio") ||
    pathname === "/warmup.html" ||
    pathname === "/forbidden.html"
  );
}

function isCacheableResponse(requestUrl, response, isNavigate) {
  if (!response || !response.ok || response.status !== 200) return false;
  if (response.type && response.type !== "basic") return false;

  const pragma = (response.headers.get("pragma") || "").toLowerCase();
  const cacheControl = (response.headers.get("cache-control") || "").toLowerCase();
  if (
    response.headers.get("x-walkaholic-app") !== "1" &&
    pragma === "no-cache" &&
    cacheControl.includes("must-revalidate")
  ) {
    return false;
  }

  if (!isNavigate) {
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const pathname = new URL(requestUrl, self.location.origin).pathname.toLowerCase();
    const expectsNonHtml = /\.(js|mjs|css|json|webmanifest|png|jpg|jpeg|webp|svg|ico|woff2?)$/.test(pathname);
    if (expectsNonHtml && contentType.includes("text/html")) {
      return false;
    }
  }
  return true;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => Promise.all(SHELL.map((url) =>
        fetch(new Request(url, { cache: "reload" }))
          .then((res) => (isCacheableResponse(url, res, url === "./" || url.endsWith(".html")) ? cache.put(url, res) : undefined))
          .catch(() => undefined)
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (shouldBypassPath(url.pathname)) return;

  // 页面导航：网络优先，离线回落 index.html
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(request.url, response, true)) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match("./index.html")))
    );
    return;
  }

  // 静态资源：缓存优先 + 后台更新
  event.respondWith(
    caches.match(request).then((hit) => {
      const network = fetch(request)
        .then((response) => {
          if (isCacheableResponse(request.url, response, false)) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
