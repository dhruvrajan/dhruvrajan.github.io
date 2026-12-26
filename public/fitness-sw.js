/* Fitness PWA service worker — shell only, never private API data.
 * Manifest/icons are public; workouts/plans/PRs must not be cached. */
/* eslint-disable no-restricted-globals */
(function () {
  "use strict";

  var CACHE = "fitness-shell-v1";
  var SHELL = [
    "/fitness",
    "/fitness/manifest.webmanifest",
    "/fitness/icons/icon-192.png",
    "/fitness/icons/icon-512.png",
  ];

  function pathnameOf(url) {
    try {
      return new URL(url, self.location.origin).pathname;
    } catch (e) {
      return "";
    }
  }

  function isFitnessApi(pathname) {
    return pathname === "/api/fitness" || pathname.indexOf("/api/fitness/") === 0;
  }

  function isPrivateFitnessPage(pathname) {
    if (pathname === "/fitness" || pathname.indexOf("/fitness/") === 0) {
      if (pathname === "/fitness/manifest.webmanifest") return false;
      if (pathname.indexOf("/fitness/icons/") === 0) return false;
      return true;
    }
    return false;
  }

  function isShellAsset(pathname) {
    if (SHELL.indexOf(pathname) !== -1) return true;
    if (pathname === "/fitness-sw.js") return true;
    if (pathname.indexOf("/fitness/icons/") === 0) return true;
    if (pathname === "/fitness/manifest.webmanifest") return true;
    if (/^\/(?:main|polyfills|styles|chunk)-[^/]+\.(?:js|css)$/i.test(pathname)) return true;
    return false;
  }

  self.addEventListener("install", function (event) {
    event.waitUntil(
      caches
        .open(CACHE)
        .then(function (cache) {
          return cache.addAll(SHELL);
        })
        .then(function () {
          return self.skipWaiting();
        })
        .catch(function () {
          return self.skipWaiting();
        })
    );
  });

  self.addEventListener("activate", function (event) {
    event.waitUntil(
      caches
        .keys()
        .then(function (keys) {
          return Promise.all(
            keys.map(function (key) {
              if (key.indexOf("fitness-shell-") === 0 && key !== CACHE) {
                return caches.delete(key);
              }
              return null;
            })
          );
        })
        .then(function () {
          return self.clients.claim();
        })
    );
  });

  self.addEventListener("fetch", function (event) {
    var req = event.request;
    if (req.method !== "GET") return;

    var pathname = pathnameOf(req.url);
    // Never cache private fitness API responses.
    if (isFitnessApi(pathname)) return;

    // Navigations to fitness pages: network-first, do not store HTML (auth-gated).
    if (req.mode === "navigate" || isPrivateFitnessPage(pathname)) {
      event.respondWith(
        fetch(req).catch(function () {
          return caches.open(CACHE).then(function (cache) {
            return cache.match("/fitness").then(function (cached) {
              return cached || Response.error();
            });
          });
        })
      );
      return;
    }

    if (!isShellAsset(pathname)) return;

    event.respondWith(
      caches.open(CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          var network = fetch(req)
            .then(function (res) {
              if (res && res.ok && res.status === 200) {
                cache.put(req, res.clone());
              }
              return res;
            })
            .catch(function () {
              return cached || Response.error();
            });
          return cached || network;
        });
      })
    );
  });

  self.addEventListener("message", function (event) {
    if (!event.data || event.data.type !== "fitness-logout") return;
    event.waitUntil(
      caches.keys().then(function (keys) {
        return Promise.all(
          keys.map(function (key) {
            if (key.indexOf("fitness-shell-") === 0) return caches.delete(key);
            return null;
          })
        );
      })
    );
  });
})();
