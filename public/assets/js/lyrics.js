(function () {
  "use strict";

  var STORAGE_TEXT_SIZE = "lyrics_text_size_v1";
  var STORAGE_ORIENTATION = "lyrics_songbook_orientation_v1";
  /* Legacy keys that once held extractable key material — scrubbed on load. */
  var LEGACY_STORAGE_KEYS = [
    "lyrics_cache_key_v2",
    "lyrics_cache_remember_v2",
    "lyrics_cache_key",
    "lyrics_cache_remember",
    "lyrics_passphrase",
    "lyrics_key",
  ];
  var DECRYPT_CONCURRENCY = 6;
  var ACCESS_REQUIRED = "ACCESS_REQUIRED";
  var KEY_API_URL = "/lyrics/api/key";

  function baseUrl() {
    var fromDom =
      document.body && document.body.getAttribute("data-lyrics-base");
    if (fromDom) return fromDom.replace(/\/?$/, "/");
    return "/assets/data/lyrics/";
  }

  function saltUrl() {
    return baseUrl() + "salt.json";
  }

  function indexUrl() {
    return baseUrl() + "index.enc.json";
  }

  function songUrl(slug) {
    return baseUrl() + "songs/" + encodeURIComponent(slug) + ".enc.json";
  }

  var state = {
    songs: [],
    salt: null,
    cryptoKey: null,
    songCache: Object.create(null),
    songsMetaBySlug: Object.create(null),
    textSize: "md",
    songbookBusy: false,
  };

  var els = {};
  var globalListenersBound = false;

  function queryEls() {
    els = {
      unlockGate: document.getElementById("unlock-gate"),
      unlockForm: document.getElementById("unlock-form"),
      passphraseInput: document.getElementById("passphrase-input"),
      unlockStatus: document.getElementById("unlock-status"),
      accessGate: document.getElementById("access-gate"),
      accessReloadBtn: document.getElementById("access-reload-btn"),
      browser: document.getElementById("lyrics-browser"),
      searchForm: document.getElementById("search-form"),
      searchInput: document.getElementById("search-input"),
      status: document.getElementById("search-status"),
      songbookProgress: document.getElementById("songbook-progress"),
      results: document.getElementById("search-results"),
      detail: document.getElementById("song-detail"),
      artistList: document.getElementById("artist-browse"),
      lockBtn: document.getElementById("lock-btn"),
      textSizeSm: document.getElementById("text-size-sm"),
      textSizeMd: document.getElementById("text-size-md"),
      textSizeLg: document.getElementById("text-size-lg"),
      printBtn: document.getElementById("print-lyrics-btn"),
      downloadSongbookBtn: document.getElementById("download-songbook-btn"),
    };
  }

  /** One-time scrub of any previously persisted passphrase/key material. */
  function scrubLegacySensitiveStorage() {
    try {
      LEGACY_STORAGE_KEYS.forEach(function (k) {
        localStorage.removeItem(k);
        sessionStorage.removeItem(k);
      });
    } catch (e) {
      /* ignore */
    }
  }

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    var bin = "";
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (var i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Title slug matching the lyrics index rule:
   * strip accents, lowercase, runs of non [a-z0-9] → '-', trim, max 80 chars.
   */
  function titleSlug(title) {
    return String(title || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
  }

  /** Fallback when an index entry has no slug. */
  function slugify(title, artist) {
    var raw = String(title || "") + "-" + String(artist || "");
    return titleSlug(raw);
  }

  function songSlug(song) {
    return song.slug || slugify(song.title, song.artist);
  }

  function setUnlockStatus(message, kind) {
    if (!els.unlockStatus) return;
    els.unlockStatus.textContent = message || "";
    els.unlockStatus.className =
      "lyrics-status" + (kind ? " lyrics-status--" + kind : "");
    els.unlockStatus.hidden = !message;
  }

  function setStatus(message, kind) {
    if (!els.status) return;
    els.status.textContent = message || "";
    els.status.className =
      "lyrics-status" + (kind ? " lyrics-status--" + kind : "");
    els.status.hidden = !message;
  }

  function setSongbookProgress(message, kind) {
    if (!els.songbookProgress) return;
    els.songbookProgress.textContent = message || "";
    els.songbookProgress.className =
      "lyrics-status" + (kind ? " lyrics-status--" + kind : "");
    els.songbookProgress.hidden = !message;
  }

  function showUnlocked(unlocked) {
    if (els.unlockGate) els.unlockGate.hidden = unlocked;
    if (els.browser) els.browser.hidden = !unlocked;
  }

  function accessError() {
    var err = new Error(ACCESS_REQUIRED);
    err.code = ACCESS_REQUIRED;
    return err;
  }

  function isAccessError(err) {
    return !!(err && (err.code === ACCESS_REQUIRED || err.message === ACCESS_REQUIRED));
  }

  /**
   * Fetch JSON for encrypted lyrics/chords (and salt). Detects Cloudflare Access
   * challenges: 401/403, redirects, opaque responses, or HTML instead of JSON.
   */
  async function fetchJson(url) {
    var res;
    try {
      res = await fetch(url, {
        cache: "no-cache",
        credentials: "same-origin",
        redirect: "manual",
      });
    } catch (e) {
      throw new Error("Could not load " + url + " (network error).");
    }

    if (res.type === "opaqueredirect" || res.type === "opaque") {
      throw accessError();
    }
    if (res.status === 401 || res.status === 403) {
      throw accessError();
    }
    if (res.status >= 300 && res.status < 400) {
      throw accessError();
    }
    if (!res.ok) {
      throw new Error("Could not load " + url + " (" + res.status + ").");
    }

    var ct = (res.headers.get("content-type") || "").toLowerCase();
    var text = await res.text();
    if (
      ct.indexOf("text/html") !== -1 ||
      (ct.indexOf("application/json") === -1 && /^\s*</.test(text))
    ) {
      throw accessError();
    }
    try {
      return JSON.parse(text);
    } catch (e) {
      if (/^\s*</.test(text)) throw accessError();
      throw new Error("Could not parse JSON from " + url + ".");
    }
  }

  async function deriveKey(passphrase, salt, iterations) {
    var enc = new TextEncoder();
    var baseKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    // Non-extractable AES key — never export or persist key material.
    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt,
        iterations: iterations,
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
  }

  async function loadSalt() {
    if (state.salt) return state.salt;
    var data = await fetchJson(saltUrl());
    if (
      !data ||
      data.v !== 2 ||
      data.kdf !== "PBKDF2-SHA256" ||
      !data.salt ||
      !data.iterations
    ) {
      throw new Error("Lyrics salt file is missing required fields.");
    }
    state.salt = data;
    return data;
  }

  async function decryptPayload(cryptoKey, envelope) {
    if (!envelope || !envelope.iv || !envelope.ciphertext) {
      throw new Error("Encrypted payload is missing iv or ciphertext.");
    }
    var iv = b64ToBytes(envelope.iv);
    var combined = b64ToBytes(envelope.ciphertext);
    var plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv },
      cryptoKey,
      combined
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  function normalizeArtist(artist) {
    var a = String(artist == null ? "" : artist).trim();
    if (!a || /^unknown$/i.test(a)) return "Other";
    return a;
  }

  function normalizeInstrumentName(name) {
    var s = String(name || "").trim();
    if (!s) return "";
    var lower = s.toLowerCase();
    if (lower === "guitar") return "Guitar";
    // mandolin / OM / octave mandolin all map to Octave mandolin in this repertoire
    if (
      lower === "octave mandolin" ||
      lower === "octave-mandolin" ||
      lower === "mandolin" ||
      lower === "om"
    ) {
      return "Octave mandolin";
    }
    if (lower === "banjo") return "Banjo";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function normalizeInstrumentEntry(inst) {
    if (!inst || typeof inst !== "object") return null;
    var out = { name: normalizeInstrumentName(inst.name) || "Guitar" };
    if (inst.tuning != null && String(inst.tuning).trim() !== "") {
      out.tuning = String(inst.tuning).trim();
    }
    if (inst.capo != null && inst.capo !== "") {
      var capoNum = Number(inst.capo);
      if (!isNaN(capoNum)) out.capo = capoNum;
    }
    if (inst.unverified || inst.tuning_unverified) out.unverified = true;
    if (!out.tuning && out.capo == null) return null;
    return out;
  }

  /** Prefer instruments[]; fall back to flat tuning/capo/tuning_unverified. */
  function instrumentsFromEntry(entry) {
    var list = [];
    if (entry && Array.isArray(entry.instruments)) {
      entry.instruments.forEach(function (inst) {
        var n = normalizeInstrumentEntry(inst);
        if (n) list.push(n);
      });
    }
    if (!list.length && entry) {
      var flat = normalizeInstrumentEntry({
        name: entry.instrument || "Guitar",
        tuning: entry.tuning,
        capo: entry.capo,
        unverified: entry.tuning_unverified || entry.unverified,
      });
      if (flat) list.push(flat);
    }
    return list;
  }

  function orderInstruments(instruments, preferredRaw) {
    var preferred = normalizeInstrumentName(preferredRaw);
    if (!preferred || !instruments.length) return instruments.slice();
    var preferredLower = preferred.toLowerCase();
    var head = [];
    var rest = [];
    instruments.forEach(function (inst) {
      if (String(inst.name).toLowerCase() === preferredLower) head.push(inst);
      else rest.push(inst);
    });
    return head.concat(rest);
  }

  /** Browse-friendly alias over instrumentsFromEntry. */
  function normalizeInstruments(meta) {
    return instrumentsFromEntry(meta);
  }

  function instrumentEntry(meta, instrumentName) {
    var list = normalizeInstruments(meta);
    if (!list.length) return null;
    var want = normalizeInstrumentName(instrumentName);
    if (!want || want === "all" || instrumentName === "all") {
      for (var i = 0; i < list.length; i++) {
        if (list[i].name === "Guitar") return list[i];
      }
      return list[0];
    }
    for (var j = 0; j < list.length; j++) {
      if (list[j].name === want) return list[j];
    }
    return null;
  }

  function loadSongsMeta() {
    state.songsMetaBySlug = Object.create(null);
    state.songsMetaList = [];
    var el = document.getElementById("songs-meta-json");
    if (!el) return;
    var list;
    try {
      list = JSON.parse(el.textContent || "[]");
    } catch (e) {
      return;
    }
    if (!Array.isArray(list)) return;
    list.forEach(function (entry) {
      if (!entry || !entry.title) return;
      var slug = titleSlug(entry.title);
      if (!slug) return;
      var instruments = orderInstruments(
        instrumentsFromEntry(entry),
        entry.instrument
      );
      var meta = {
        instrument: entry.instrument || "",
        instruments: instruments,
      };
      // Legacy flat fields for older callers / other PRs
      if (instruments.length) {
        meta.tuning = instruments[0].tuning;
        meta.capo = instruments[0].capo;
        meta.tuning_unverified = !!instruments[0].unverified;
      }
      if (Array.isArray(entry.background) && entry.background.length) {
        meta.background = entry.background.map(String);
      } else if (typeof entry.background === "string" && entry.background.trim()) {
        meta.background = [entry.background.trim()];
      }
      state.songsMetaBySlug[slug] = meta;
      state.songsMetaList.push({
        slug: slug,
        title: String(entry.title),
        artist: entry.artist || "",
      });
    });
  }

  /**
   * Show everything: songs listed in songs.yaml but absent from the encrypted
   * index are appended as lyric-less entries (same title-slug join key as
   * metaForSong), so the list is the union of index and songs.yaml.
   */
  function withMetaOnlySongs(indexSongs) {
    var seen = Object.create(null);
    var out = indexSongs.slice();
    indexSongs.forEach(function (s) {
      seen[songSlug(s)] = true;
      seen[titleSlug(s.title)] = true;
    });
    (state.songsMetaList || []).forEach(function (m) {
      if (seen[m.slug]) return;
      seen[m.slug] = true;
      out.push({
        slug: m.slug,
        title: m.title,
        artist: normalizeArtist(m.artist),
        source: "none",
        noLyrics: true,
      });
    });
    return out;
  }

  function hasLyricsFile(song) {
    return !!song && !song.noLyrics;
  }

  function metaForSong(song) {
    var slug = songSlug(song);
    var bySlug = state.songsMetaBySlug[slug];
    if (bySlug) return bySlug;
    var byTitle = state.songsMetaBySlug[titleSlug(song.title)];
    return byTitle || { instruments: [] };
  }

  function formatInstrumentLine(inst) {
    if (!inst) return "";
    var bits = [];
    if (inst.tuning) {
      bits.push(inst.tuning + (inst.unverified && !/\?$/.test(String(inst.tuning)) ? "?" : ""));
    }
    if (inst.capo != null && Number(inst.capo) !== 0) {
      bits.push("Capo " + Number(inst.capo));
    }
    if (!bits.length) return "";
    return inst.name + ": " + bits.join(" · ");
  }

  function formatTuningCapo(meta) {
    // Legacy single-line helper (preferred instrument first already ordered)
    if (!meta) return "";
    if (meta.instruments && meta.instruments.length) {
      return meta.instruments
        .map(formatInstrumentLine)
        .filter(Boolean)
        .join("\n");
    }
    var parts = [];
    if (meta.tuning) {
      var tuning = meta.tuning;
      if (meta.tuning_unverified) tuning += "?";
      parts.push("Tuning: " + tuning);
    }
    if (meta.capo != null && Number(meta.capo) !== 0) {
      parts.push("Capo " + Number(meta.capo));
    }
    return parts.join(" · ");
  }

  function tuningCapoHtml(song) {
    var meta = metaForSong(song);
    var instruments =
      meta && meta.instruments && meta.instruments.length
        ? meta.instruments
        : instrumentsFromEntry(meta);
    if (!instruments.length) return "";

    var html = '<div class="song-detail__setup">';
    instruments.forEach(function (inst) {
      html += '<p class="song-detail__setup-line">';
      html += '<span class="song-detail__setup-name">' + escapeHtml(inst.name) + ":</span> ";
      var parts = [];
      if (inst.tuning) {
        var t =
          escapeHtml(inst.tuning) +
          (inst.unverified
            ? '<span class="song-detail__unverified" title="Tuning needs a double-check">?</span>'
            : "");
        parts.push(t);
      }
      if (inst.capo != null && Number(inst.capo) !== 0) {
        parts.push("Capo " + Number(inst.capo));
      }
      html += parts.join(" · ");
      html += "</p>";
    });
    html += "</div>";
    return html;
  }

  function normalizeIndexEntry(entry) {
    var title = (entry && entry.title) || "Untitled";
    var artist = normalizeArtist(entry && entry.artist);
    var slug = (entry && entry.slug) || slugify(title, artist);
    return {
      slug: slug,
      title: title,
      artist: artist,
      source: (entry && entry.source) || "missing",
    };
  }

  async function decryptIndex(cryptoKey) {
    var envelope = await fetchJson(indexUrl());
    var payload;
    try {
      payload = await decryptPayload(cryptoKey, envelope);
    } catch (err) {
      var bad = new Error("WRONG_PASSPHRASE");
      bad.cause = err;
      throw bad;
    }
    if (!Array.isArray(payload)) {
      throw new Error("Decrypted index is not a song list.");
    }
    return payload.map(normalizeIndexEntry);
  }

  /** Localhost-only fixture unlock so routing/layout can be tested without Access. */
  function isLocalDevHost() {
    var h = (window.location && window.location.hostname) || "";
    return h === "localhost" || h === "127.0.0.1";
  }

  function installLocalDevMockSongs() {
    var mock = [
      {
        title: "Mock River Song",
        artist: "Ada Example",
        slug: "mock-river-song-ada-example",
        source: "mock",
        tuning: "Standard",
        capo: 0,
      },
      {
        title: "Mock Mountain Air",
        artist: "Ada Example",
        slug: "mock-mountain-air-ada-example",
        source: "mock",
        tuning: "DADGAD",
        capo: 2,
      },
      {
        title: "Mock Harbor Light",
        artist: "Ben Sample",
        slug: "mock-harbor-light-ben-sample",
        source: "mock",
        tuning: "Standard",
        capo: 0,
      },
      {
        title: "Mock Evening Waltz",
        artist: "Other",
        slug: "mock-evening-waltz-other",
        source: "mock",
        tuning: "Standard",
        capo: 0,
      },
    ];
    state.cryptoKey = null;
    state.songs = mock.map(normalizeIndexEntry);
    state.songCache = Object.create(null);
    state.songs.forEach(function (song) {
      var slug = songSlug(song);
      state.songCache[slug] = {
        slug: slug,
        title: song.title,
        artist: song.artist,
        source: "mock",
        lyrics:
          "(Local mock lyrics)\n\nVerse 1\nPlaceholder lines for layout testing.\n\nChorus\nLa la la — not production content.",
        doc_name: "",
        noLyrics: false,
      };
    });
    return state.songs;
  }

  /**
   * Derive a non-extractable AES key in memory and unlock.
   * Passphrase is never written to storage; caller should drop string refs.
   */
  async function unlockWithPassphrase(passphrase) {
    // Dev-only: unlock with fixture catalog on loopback hosts.
    if (isLocalDevHost() && String(passphrase) === "local-dev-mock") {
      return installLocalDevMockSongs();
    }
    var saltInfo = await loadSalt();
    var iterations = Number(saltInfo.iterations) || 310000;
    var salt = b64ToBytes(saltInfo.salt);
    var key = await deriveKey(passphrase, salt, iterations);
    var songs = withMetaOnlySongs(await decryptIndex(key));
    state.cryptoKey = key;
    state.songs = songs;
    state.songCache = Object.create(null);
    return songs;
  }

  /** Auto-unlock via Access-protected Pages Function (memory only). */
  async function tryAutoUnlockFromKeyApi() {
    var res;
    try {
      res = await fetch(KEY_API_URL, {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        headers: { Accept: "application/json" },
      });
    } catch (e) {
      return false;
    }
    if (res.type === "opaqueredirect" || res.type === "opaque") return false;
    if (res.status === 401 || res.status === 403) return false;
    if (res.status >= 300 && res.status < 400) return false;
    if (!res.ok) return false;
    var ct = (res.headers.get("content-type") || "").toLowerCase();
    var text = await res.text();
    if (ct.indexOf("text/html") !== -1 || /^\s*</.test(text)) return false;
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return false;
    }
    var passphrase = data && data.passphrase != null ? String(data.passphrase) : "";
    if (!passphrase) return false;
    try {
      await unlockWithPassphrase(passphrase);
      passphrase = "";
      return true;
    } catch (e) {
      passphrase = "";
      if (isAccessError(e)) throw e;
      return false;
    }
  }

  function showAccessGate(show) {
    if (els.accessGate) els.accessGate.hidden = !show;
    if (show) {
      if (els.unlockGate) els.unlockGate.hidden = true;
      if (els.browser) els.browser.hidden = true;
    }
  }

  function accessPromptHtml() {
    return (
      '<p class="lyrics-status lyrics-status--error">Sign in to view lyrics</p>' +
      '<p class="song-detail__actions">' +
      '<button type="button" class="btn" data-access-reload>Sign in</button>' +
      "</p>"
    );
  }

  function bindAccessReload(root) {
    var btn = root && root.querySelector("[data-access-reload]");
    if (!btn) return;
    btn.addEventListener("click", function () {
      var nav = lyricsNav();
      if (nav && typeof nav.accessReload === "function") nav.accessReload();
      else window.location.href = "/lyrics";
    });
  }


  async function loadSongDetails(meta) {
    var slug = songSlug(meta);
    if (state.songCache[slug]) return state.songCache[slug];
    if (meta && meta.noLyrics) {
      // In songs.yaml only: nothing to fetch or decrypt.
      return {
        slug: slug,
        title: meta.title || "Untitled",
        artist: normalizeArtist(meta.artist),
        source: "none",
        lyrics: null,
        doc_name: "",
        noLyrics: true,
      };
    }
    if (!state.cryptoKey) {
      throw new Error("Lyrics are locked. Enter the passphrase again.");
    }
    var envelope = await fetchJson(songUrl(slug));
    var payload;
    try {
      payload = await decryptPayload(state.cryptoKey, envelope);
    } catch (err) {
      throw new Error("Could not decrypt lyrics for this song.");
    }
    var details = {
      slug: slug,
      title: payload.title || meta.title || "Untitled",
      artist: normalizeArtist(
        payload.artist != null ? payload.artist : meta.artist
      ),
      source: payload.source || meta.source || "missing",
      lyrics: payload.lyrics == null ? null : String(payload.lyrics),
      doc_name: payload.doc_name || "",
    };
    state.songCache[slug] = details;
    return details;
  }

  async function mapPool(items, limit, worker, onProgress) {
    var results = new Array(items.length);
    var next = 0;
    var done = 0;

    async function run() {
      while (next < items.length) {
        var i = next++;
        results[i] = await worker(items[i], i);
        done++;
        if (onProgress) onProgress(done, items.length);
      }
    }

    var runners = [];
    var n = Math.min(limit, items.length) || 1;
    for (var r = 0; r < n; r++) runners.push(run());
    await Promise.all(runners);
    return results;
  }

  function uniqueArtists(songs) {
    var map = {};
    songs.forEach(function (s) {
      map[s.artist] = true;
    });
    return Object.keys(map).sort(function (a, b) {
      if (a === "Other") return 1;
      if (b === "Other") return -1;
      return a.localeCompare(b);
    });
  }

  function sortedSongs(songs) {
    return songs.slice().sort(function (a, b) {
      var aa = a.artist === "Other" ? "\uffff" : a.artist;
      var ba = b.artist === "Other" ? "\uffff" : b.artist;
      var byArtist = aa.localeCompare(ba);
      if (byArtist) return byArtist;
      return a.title.localeCompare(b.title);
    });
  }

  function filterSongs(query) {
    var q = (query || "").trim().toLowerCase();
    if (!q) return state.songs.slice();
    return state.songs.filter(function (s) {
      return (
        s.title.toLowerCase().indexOf(q) !== -1 ||
        s.artist.toLowerCase().indexOf(q) !== -1
      );
    });
  }

  function applyTextSize() {
    var size = state.textSize || "md";
    if (document.body) {
      document.body.classList.remove(
        "lyrics-text--sm",
        "lyrics-text--md",
        "lyrics-text--lg"
      );
      document.body.classList.add("lyrics-text--" + size);
    }
    if (els.detail) {
      els.detail.classList.toggle("song-detail--large", size !== "sm");
      els.detail.classList.toggle("song-detail--xlarge", size === "lg");
    }
    var map = {
      sm: els.textSizeSm,
      md: els.textSizeMd,
      lg: els.textSizeLg,
    };
    Object.keys(map).forEach(function (key) {
      var btn = map[key];
      if (!btn) return;
      btn.setAttribute("aria-pressed", key === size ? "true" : "false");
    });
    try {
      localStorage.setItem(STORAGE_TEXT_SIZE, size);
    } catch (e) {
      /* ignore */
    }
  }

  function setTextSize(size) {
    state.textSize = size;
    applyTextSize();
  }

  function setupCompactForSong(song) {
    var meta = metaForSong(song);
    if (
      window.LyricsSetup &&
      typeof window.LyricsSetup.formatSetupCompact === "function"
    ) {
      return window.LyricsSetup.formatSetupCompact(meta) || "";
    }
    return formatTuningCapo(meta).replace(/\n/g, " · ");
  }

  function renderArtistBrowse() {
    if (!els.artistList) return;
    els.artistList.innerHTML = "";
    var artists = uniqueArtists(state.songs);
    if (!artists.length) {
      els.artistList.innerHTML =
        '<p class="lyrics-empty">No songs in the unlocked cache.</p>';
      return;
    }

    artists.forEach(function (artist) {
      var section = document.createElement("section");
      section.className = "group repertoire-group";
      section.setAttribute("aria-label", artist);

      var h = document.createElement("h3");
      h.className = "subheading";
      h.textContent = artist;
      section.appendChild(h);

      var ul = document.createElement("ul");
      ul.className = "song-list repertoire-songs";

      state.songs
        .filter(function (s) {
          return s.artist === artist;
        })
        .forEach(function (song) {
          var li = document.createElement("li");
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "repertoire-song linkish";
          var setup = setupCompactForSong(song);
          btn.innerHTML =
            escapeHtml(song.title) +
            (setup
              ? ' <span class="song-setup">' + escapeHtml(setup) + "</span>"
              : "");
          btn.setAttribute("data-slug", songSlug(song));
          btn.addEventListener("click", function () {
            openSong(song, true);
          });
          li.appendChild(btn);
          ul.appendChild(li);
        });

      section.appendChild(ul);
      els.artistList.appendChild(section);
    });
  }

  function renderResults(songs) {
    if (!els.results) return;
    els.results.innerHTML = "";
    if (!songs.length) {
      els.results.innerHTML =
        '<p class="lyrics-empty">No songs matched that search.</p>';
      return;
    }

    var list = document.createElement("ul");
    list.className = "lyrics-results";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Search results");

    songs.forEach(function (song) {
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lyrics-result";
      btn.setAttribute("role", "option");
      var setup = setupCompactForSong(song);
      btn.innerHTML =
        '<span class="lyrics-result__text">' +
        '<span class="lyrics-result__title">' +
        escapeHtml(song.title) +
        "</span>" +
        (setup
          ? '<span class="song-setup">' + escapeHtml(setup) + "</span>"
          : "") +
        '<span class="lyrics-result__artist">' +
        escapeHtml(song.artist) +
        "</span>" +
        "</span>";
      btn.addEventListener("click", function () {
        openSong(song, true);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });

    els.results.appendChild(list);
  }

  function findSongBySlug(slug) {
    if (!slug) return null;
    var target = String(slug).toLowerCase();
    for (var i = 0; i < state.songs.length; i++) {
      if (songSlug(state.songs[i]) === target) return state.songs[i];
    }
    return null;
  }

  function lyricsNav() {
    return window.LyricsNav || null;
  }

  /** Open (or replace) the song path via Angular LyricsNav when available. */
  function setHashForSong(song, opts) {
    var slug = songSlug(song);
    if (!slug) return;
    var nav = lyricsNav();
    if (nav && typeof nav.goSong === "function") {
      nav.goSong(slug, { replace: !!(opts && opts.replace) });
      return;
    }
    var next = "/lyrics/song/" + encodeURIComponent(slug);
    if (window.location.pathname !== next) {
      history[opts && opts.replace ? "replaceState" : "pushState"](
        { lyricsNav: true },
        "",
        next
      );
    }
  }

  /** Current song slug from `/lyrics/song/:slug` or legacy `#song=`. */
  function parseSongHash() {
    var nav = lyricsNav();
    if (nav && typeof nav.parse === "function") {
      var st = nav.parse();
      if (st && st.view === "song" && st.songSlug) return st.songSlug;
    }
    var path = window.location.pathname || "";
    var mPath = /^\/lyrics\/song\/([^/]+)\/?$/.exec(path);
    if (mPath) {
      try {
        return decodeURIComponent(mPath[1]);
      } catch (e) {
        return mPath[1];
      }
    }
    var hash = window.location.hash || "";
    if (hash.charAt(0) === "#") hash = hash.slice(1);
    var params = new URLSearchParams(hash);
    var song = params.get("song");
    if (song) {
      try {
        return decodeURIComponent(song);
      } catch (e2) {
        return song;
      }
    }
    var m = /(?:^|&)song=([^&]+)/.exec(hash);
    if (!m) return "";
    try {
      return decodeURIComponent(m[1]);
    } catch (e3) {
      return m[1];
    }
  }


  function attributionHtml(song) {
    if (song.noLyrics) return "";
    var source = String(song.source || "missing").toLowerCase();
    if (source === "web") {
      return "";
    }
    if (source === "docs") {
      return '<p class="song-detail__copyright">From my lyric docs</p>';
    }
    return (
      '<p class="song-detail__copyright">No lyrics (instrumental or unavailable)</p>'
    );
  }

  function lyricsBodyHtml(song) {
    var source = String(song.source || "missing").toLowerCase();
    if (song.noLyrics) {
      return '<p class="lyrics-empty">Lyrics not added yet</p>';
    }
    if (song.lyrics == null || song.lyrics === "") {
      if (source === "missing") {
        return (
          '<p class="lyrics-empty">No lyrics (instrumental or unavailable)</p>'
        );
      }
      return '<p class="lyrics-empty">No lyrics available for this song.</p>';
    }
    return (
      '<pre class="song-lyrics">' + escapeHtml(song.lyrics) + "</pre>"
    );
  }

  function renderSongDetail(song) {
    if (!els.detail) return;
    els.detail.hidden = false;
    applyTextSize();

    els.detail.innerHTML =
      '<div class="song-detail__header">' +
      '<div class="song-detail__meta">' +
      '<h2 class="song-detail__title">' +
      escapeHtml(song.title) +
      "</h2>" +
      '<p class="song-detail__artist">' +
      escapeHtml(song.artist) +
      "</p>" +
      tuningCapoHtml(song) +
      '<p class="song-detail__actions">' +
      '<button type="button" class="btn btn--secondary" id="back-to-browse">Back to browse</button>' +
      "</p>" +
      "</div></div>" +
      lyricsBodyHtml(song) +
      attributionHtml(song);

    var back = document.getElementById("back-to-browse");
    if (back) {
      back.addEventListener("click", function () {
        els.detail.hidden = true;
        els.detail.innerHTML = "";
        if (window.location.hash) {
          history.replaceState(
            null,
            "",
            window.location.pathname + window.location.search
          );
        }
        if (els.searchInput) els.searchInput.focus();
      });
    }

    els.detail.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openSong(meta, updateHash) {
    if (!meta || !els.detail) return;
    if (updateHash) setHashForSong(meta);

    els.detail.hidden = false;
    applyTextSize();
    els.detail.innerHTML =
      '<p class="lyrics-status lyrics-status--info">Loading lyrics…</p>';

    loadSongDetails(meta)
      .then(function (details) {
        renderSongDetail(details);
      })
      .catch(function (err) {
        if (isAccessError(err)) {
          els.detail.innerHTML = accessPromptHtml();
          bindAccessReload(els.detail);
          return;
        }
        els.detail.innerHTML =
          '<p class="lyrics-status lyrics-status--error">' +
          escapeHtml(humanError(err)) +
          "</p>" +
          '<p class="song-detail__actions">' +
          '<button type="button" class="btn btn--secondary" id="back-to-browse">Back to browse</button>' +
          "</p>";
        var back = document.getElementById("back-to-browse");
        if (back) {
          back.addEventListener("click", function () {
            els.detail.hidden = true;
            els.detail.innerHTML = "";
          });
        }
      });
  }

  function runFilter(query) {
    var songs = filterSongs(query);
    var q = (query || "").trim();
    if (q) {
      setStatus(
        songs.length
          ? songs.length + " match" + (songs.length === 1 ? "" : "es")
          : "No matches",
        songs.length ? "ok" : "info"
      );
      renderResults(songs);
    } else {
      setStatus("");
      if (els.results) els.results.innerHTML = "";
    }
  }


  function songNotes(slug) {
    var N = window.LyricsNotes;
    if (!N || typeof N.getNote !== "function") return "";
    var entry = N.getNote(slug);
    var text = entry && entry.notes != null ? String(entry.notes) : "";
    return text.trim() ? text : "";
  }

  function getOrientation() {
    try {
      return localStorage.getItem(STORAGE_ORIENTATION) === "landscape"
        ? "landscape"
        : "portrait";
    } catch (e) {
      return "portrait";
    }
  }

  /** Page orientation for the songbook PDF and for printing (@page size). */
  function setOrientation(value) {
    var o = value === "landscape" ? "landscape" : "portrait";
    try {
      localStorage.setItem(STORAGE_ORIENTATION, o);
    } catch (e) {
      /* ignore */
    }
    var style = document.getElementById("print-orientation-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "print-orientation-style";
      document.head.appendChild(style);
    }
    style.textContent = "@page { size: letter " + o + "; }";
    document.body.setAttribute("data-print-orientation", o);
    var selects = document.querySelectorAll("[data-songbook-orientation]");
    for (var i = 0; i < selects.length; i++) {
      if (selects[i].value !== o) selects[i].value = o;
    }
    return o;
  }

  function enrichForSongbook(details) {
    var meta = metaForSong(details);
    var instruments = (meta.instruments || []).slice();
    return {
      notes: songNotes(details.slug),
      slug: details.slug,
      title: details.title,
      artist: details.artist,
      lyrics: details.lyrics,
      source: details.source,
      instrument: meta.instrument || "",
      instruments: instruments,
      // Legacy flat fields (preferred / first instrument)
      tuning: meta.tuning,
      capo: meta.capo,
      tuning_unverified: !!meta.tuning_unverified,
    };
  }

  async function downloadSongbookPdf() {
    if (state.songbookBusy) return;
    var lyricSongs = state.songs.filter(hasLyricsFile);
    if (!state.cryptoKey || !lyricSongs.length) {
      setSongbookProgress(
        "Unlock lyrics before downloading the songbook.",
        "error"
      );
      return;
    }
    if (!window.DhruvSongbookPdf || typeof window.DhruvSongbookPdf.build !== "function") {
      setSongbookProgress("PDF library failed to load. Refresh and try again.", "error");
      return;
    }
    state.songbookBusy = true;
    if (els.downloadSongbookBtn) els.downloadSongbookBtn.disabled = true;
    setSongbookProgress(
      "Preparing songbook (0/" + lyricSongs.length + ")…",
      "info"
    );

    try {
      var details = await mapPool(
        lyricSongs,
        DECRYPT_CONCURRENCY,
        function (meta) {
          return loadSongDetails(meta);
        },
        function (done, total) {
          setSongbookProgress(
            "Decrypting songs (" + done + "/" + total + ")…",
            "info"
          );
        }
      );
      var enriched = details.map(enrichForSongbook);
      setSongbookProgress("Building PDF…", "info");
      var result = await window.DhruvSongbookPdf.build(enriched, {
        orientation: getOrientation(),
        onProgress: function (msg) {
          setSongbookProgress(msg, "info");
        },
      });
      setSongbookProgress(
        "Downloaded " +
          (result && result.filename ? result.filename : "songbook PDF") +
          " (" +
          (result && result.pages ? result.pages : "?") +
          " pages).",
        "ok"
      );
    } catch (err) {
      setSongbookProgress(humanError(err), "error");
    } finally {
      state.songbookBusy = false;
      if (els.downloadSongbookBtn) els.downloadSongbookBtn.disabled = false;
    }
  }

  function browseApi() {
    return {
      getSongs: function () {
        return state.songs.slice();
      },
      getLyricSongs: function () {
        return state.songs.filter(hasLyricsFile);
      },
      hasLyrics: hasLyricsFile,
      loadSongDetails: loadSongDetails,
      decryptJson: async function (url) {
        if (!state.cryptoKey) throw new Error("Locked.");
        return decryptPayload(state.cryptoKey, await fetchJson(url));
      },
      songSlug: songSlug,
      titleSlug: titleSlug,
      findSongBySlug: findSongBySlug,
      metaForSong: metaForSong,
      normalizeInstruments: normalizeInstruments,
      instrumentEntry: instrumentEntry,
      getTextSize: function () {
        return state.textSize || "md";
      },
      setTextSize: setTextSize,
      setHashForSong: function (song, opts) {
        setHashForSong(song, opts || { replace: false });
      },
      getOrientation: getOrientation,
      setOrientation: setOrientation,
      parseSongHash: parseSongHash,
      clearSongHash: function () {
        var nav = lyricsNav();
        if (nav && typeof nav.back === "function") {
          nav.back("/lyrics");
          return;
        }
        if (/^\/lyrics\/song\//.test(window.location.pathname) || window.location.hash) {
          history.replaceState(null, "", "/lyrics");
        }
      },
      parseRoute: function () {
        var nav = lyricsNav();
        if (nav && typeof nav.parse === "function") return nav.parse();
        return null;
      },
      goRoute: function (state, opts) {
        var nav = lyricsNav();
        if (nav && typeof nav.go === "function") {
          nav.go(state || { view: "index" }, opts);
          return;
        }
      },
      goArtists: function (opts) {
        var nav = lyricsNav();
        if (nav && typeof nav.goArtists === "function") nav.goArtists(opts);
      },
      goArtist: function (artistSlug, opts) {
        var nav = lyricsNav();
        if (nav && typeof nav.goArtist === "function") nav.goArtist(artistSlug, opts);
      },
      goIndex: function (filters, opts) {
        var nav = lyricsNav();
        if (nav && typeof nav.goIndex === "function") nav.goIndex(filters, opts);
      },
      backOr: function (fallback) {
        var nav = lyricsNav();
        if (nav && typeof nav.back === "function") {
          nav.back(fallback || "/lyrics");
          return;
        }
        history.replaceState(null, "", fallback || "/lyrics");
      },
      onRouteChange: function (listener) {
        var nav = lyricsNav();
        if (nav && typeof nav.subscribe === "function") return nav.subscribe(listener);
        return function () {};
      },
      artistSlug: function (name) {
        return titleSlug(name || "Other");
      },
      lock: function () {
        lockSession();
      },
      isAccessError: isAccessError,
      accessPromptHtml: accessPromptHtml,
      bindAccessReload: bindAccessReload,
    };
  }

  function browseActive() {
    return !!(
      window.LyricsBrowse && typeof window.LyricsBrowse.onUnlock === "function"
    );
  }

  function afterUnlock() {
    showUnlocked(true);
    setUnlockStatus("");
    var withLyrics = state.songs.filter(hasLyricsFile).length;
    setStatus(
      state.songs.length +
        " song" +
        (state.songs.length === 1 ? "" : "s") +
        " unlocked (" +
        withLyrics +
        " with lyrics)",
      "ok"
    );

    if (browseActive()) {
      window.LyricsBrowse.onUnlock(browseApi());
      return;
    }

    renderArtistBrowse();

    var slug = parseSongHash();
    if (slug) {
      var song = findSongBySlug(slug);
      if (song) {
        openSong(song, false);
      } else {
        setStatus("No song matched that link in the unlocked cache.", "info");
      }
    }

    if (els.searchInput) {
      var pendingQ = new URLSearchParams(window.location.search).get("q");
      if (pendingQ) {
        els.searchInput.value = pendingQ;
        runFilter(pendingQ);
      }
    }
  }

  function lockSession() {
    if (
      window.LyricsBrowse &&
      typeof window.LyricsBrowse.onLock === "function"
    ) {
      window.LyricsBrowse.onLock();
    }
    if (
      window.LyricsChords &&
      typeof window.LyricsChords.reset === "function"
    ) {
      window.LyricsChords.reset();
    }
    state.songs = [];
    state.cryptoKey = null;
    state.songCache = Object.create(null);
    if (els.results) els.results.innerHTML = "";
    if (els.artistList) els.artistList.innerHTML = "";
    if (els.detail) {
      els.detail.hidden = true;
      els.detail.innerHTML = "";
    }
    setStatus("");
    setSongbookProgress("");
    showUnlocked(false);
    if (els.passphraseInput) {
      els.passphraseInput.value = "";
      els.passphraseInput.focus();
    }
    setUnlockStatus("");
  }

  function humanError(err) {
    if (!err) return "Something went wrong.";
    if (isAccessError(err)) return "Sign in to view lyrics";
    if (err.message === "WRONG_PASSPHRASE")
      return "Wrong password. Try again.";
    return err.message || "Something went wrong.";
  }

  function once(el, type, handler) {
    if (!el) return;
    var attr = "data-lyrics-bound-" + type;
    if (el.hasAttribute(attr)) return;
    el.setAttribute(attr, "1");
    el.addEventListener(type, handler);
  }

  function bind() {
    if (els.unlockForm) {
      once(els.unlockForm, "submit", function (e) {
        e.preventDefault();
        var passphrase =
          (els.passphraseInput && els.passphraseInput.value) || "";
        if (!passphrase) {
          setUnlockStatus("Enter the password.", "error");
          if (els.passphraseInput) els.passphraseInput.focus();
          return;
        }
        setUnlockStatus("Unlocking…", "info");
        unlockWithPassphrase(passphrase)
          .then(function () {
            passphrase = "";
            if (els.passphraseInput) els.passphraseInput.value = "";
            showAccessGate(false);
            afterUnlock();
          })
          .catch(function (err) {
            passphrase = "";
            if (els.passphraseInput) els.passphraseInput.value = "";
            if (isAccessError(err)) {
              showAccessGate(true);
              return;
            }
            setUnlockStatus(humanError(err), "error");
          });
      });
    }

    once(els.accessReloadBtn, "click", function () {
      window.location.href = "/lyrics";
    });

    once(els.searchForm, "submit", function (e) {
      e.preventDefault();
      runFilter(els.searchInput ? els.searchInput.value : "");
    });

    once(els.searchInput, "input", function () {
      runFilter(els.searchInput.value);
    });

    once(els.lockBtn, "click", function () {
      lockSession();
    });

    once(els.textSizeSm, "click", function () {
      setTextSize("sm");
    });
    once(els.textSizeMd, "click", function () {
      setTextSize("md");
    });
    once(els.textSizeLg, "click", function () {
      setTextSize("lg");
    });

    once(els.printBtn, "click", function () {
      window.print();
    });

    once(els.downloadSongbookBtn, "click", function () {
      downloadSongbookPdf();
    });

    if (!globalListenersBound) {
      globalListenersBound = true;
      document.addEventListener("change", function (e) {
        var t = e.target;
        if (t && t.hasAttribute && t.hasAttribute("data-songbook-orientation")) {
          setOrientation(t.value);
        }
      });

      window.addEventListener("hashchange", function () {
        if (!state.songs.length) return;
        if (
          window.LyricsBrowse &&
          typeof window.LyricsBrowse.isActive === "function" &&
          window.LyricsBrowse.isActive()
        ) {
          return;
        }
        var slug = parseSongHash();
        if (!slug) return;
        var song = findSongBySlug(slug);
        if (song) openSong(song, false);
      });
    }
  }

  window.LyricsApp = {
    browseApi: browseApi,
    init: init,
  };

  async function init() {
    queryEls();
    scrubLegacySensitiveStorage();
    loadSongsMeta();
    setOrientation(getOrientation());
    try {
      var savedSize = localStorage.getItem(STORAGE_TEXT_SIZE);
      if (savedSize === "sm" || savedSize === "md" || savedSize === "lg") {
        state.textSize = savedSize;
      }
    } catch (e) {
      /* ignore */
    }
    applyTextSize();
    bind();
    showUnlocked(false);
    showAccessGate(false);
    setUnlockStatus("");

    try {
      await loadSalt();
      setUnlockStatus("Signing in…", "info");
      var auto = await tryAutoUnlockFromKeyApi();
      if (auto) {
        setUnlockStatus("");
        afterUnlock();
        return;
      }
      setUnlockStatus("");
    } catch (err) {
      if (isAccessError(err)) {
        showAccessGate(true);
        setUnlockStatus("");
        return;
      }
      setUnlockStatus(humanError(err), "error");
    }

    if (els.passphraseInput) els.passphraseInput.focus();
  }

  // Angular Lyrics page calls window.LyricsApp.init() after the unlock DOM is ready.
})();
