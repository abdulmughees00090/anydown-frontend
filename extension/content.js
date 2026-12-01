/* AnyDown Browser Extension — Content Script (v1.1.0)
 *
 * Strictly limited to:
 * 1. Detecting playable videos on YouTube, TikTok, Instagram, and generic HTML5 pages.
 * 2. Showing a small, unobtrusive AnyDown download button on/near detected videos.
 * 3. Opening SMARTLINK_URL via background.js and delivering playable video files.
 *
 * Trusted-Types safe: uses zero innerHTML assignments.
 */
(function () {
  if (window.__anydownContentInitialized) return;
  window.__anydownContentInitialized = true;

  const HOST = window.location.hostname.toLowerCase();
  const IS_YOUTUBE = /(^|\.)youtube\.com$/i.test(HOST);
  const IS_TIKTOK = /(^|\.)tiktok\.com$/i.test(HOST);
  const IS_INSTAGRAM = /(^|\.)instagram\.com$/i.test(HOST);
  const IS_ANYDOWN_SITE = HOST === "anydown.silverfoxdynamics.com";

  if (IS_ANYDOWN_SITE) return;

  function isExtensionAlive() {
    try {
      return typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function safeSendMessage(payload, callback) {
    if (!isExtensionAlive()) {
      if (callback) callback(null);
      return;
    }
    try {
      chrome.runtime.sendMessage(payload, (res) => {
        if (chrome.runtime.lastError) {
          if (callback) callback(null);
        } else {
          if (callback) callback(res);
        }
      });
    } catch (_) {
      if (callback) callback(null);
    }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    return mb < 1024 ? `${mb.toFixed(1)} MB` : `${(mb / 1024).toFixed(2)} GB`;
  }

  function sanitizeClientFilename(name, ext = "mp4") {
    const safeExt = String(ext || "mp4").replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp4";
    const cleaned = String(name || "video")
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
      .replace(/[\u{1F000}-\u{1FFFF}]/gu, "")
      .replace(/\s+/g, " ")
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .slice(0, 90)
      .replace(/[.\s]+$/g, "");
    return `${cleaned || "video"}.${safeExt}`;
  }

  function createDownloadSvg() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.4");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M12 3v13m-5-4l5 5 5-5M4 20h16");
    svg.appendChild(path);
    return svg;
  }

  /* ══════════════════════════════════════════════════════
     SHADOW-DOM DOWNLOAD BUTTON UI
  ══════════════════════════════════════════════════════ */
  const SHADOW_CSS = `
    :host {
      all: initial;
      position: fixed;
      z-index: 2147483640;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      pointer-events: auto;
    }
    .ad-wrap {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
    }
    .ad-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      background: rgba(10, 10, 10, 0.86);
      color: #E8B800;
      border: 1px solid rgba(232, 184, 0, 0.55);
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      transition: transform 0.15s ease, background 0.15s ease, opacity 0.2s ease;
      opacity: 0.82;
      line-height: 1;
      user-select: none;
    }
    .ad-btn:hover,
    .ad-wrap.open .ad-btn {
      opacity: 1;
      background: #E8B800;
      color: #0A0A0A;
      border-color: #E8B800;
      transform: translateY(-1px);
    }
    .ad-btn svg {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
    }
    .ad-menu {
      display: none;
      margin-top: 6px;
      min-width: 245px;
      max-width: 310px;
      max-height: 320px;
      overflow-y: auto;
      background: rgba(14, 13, 10, 0.96);
      border: 1px solid rgba(232, 184, 0, 0.35);
      border-radius: 12px;
      padding: 6px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      color: #f0e8cc;
    }
    .ad-wrap.open .ad-menu {
      display: block;
    }
    .ad-menu-header {
      font-size: 11px;
      font-weight: 700;
      color: #E8B800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      padding: 6px 8px 5px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      margin-bottom: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ad-group-label {
      font-size: 10px;
      color: rgba(240, 232, 204, 0.45);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 6px 8px 3px;
    }
    .ad-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      box-sizing: border-box;
      background: transparent;
      border: none;
      border-radius: 8px;
      padding: 7px 9px;
      color: #f0e8cc;
      font-size: 12px;
      cursor: pointer;
      text-align: left;
      transition: background 0.12s ease;
    }
    .ad-item:hover {
      background: rgba(232, 184, 0, 0.16);
    }
    .ad-item-main {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .ad-item-label {
      font-weight: 600;
      white-space: nowrap;
    }
    .ad-item-note {
      font-size: 10px;
      color: rgba(240, 232, 204, 0.55);
      white-space: nowrap;
    }
    .ad-item-badge {
      font-size: 10px;
      font-weight: 700;
      padding: 2px 5px;
      border-radius: 4px;
      background: rgba(232, 184, 0, 0.18);
      color: #E8B800;
      text-transform: uppercase;
      flex-shrink: 0;
    }
    .ad-item-size {
      font-size: 11px;
      color: rgba(240, 232, 204, 0.5);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ad-footer-note {
      margin-top: 6px;
      padding: 7px 8px 4px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 10.5px;
      color: rgba(240, 232, 204, 0.52);
      line-height: 1.4;
    }
    .ad-empty {
      padding: 10px 8px;
      font-size: 12px;
      color: rgba(240, 232, 204, 0.65);
      line-height: 1.4;
    }
    .ad-toast {
      margin-top: 6px;
      padding: 6px 10px;
      border-radius: 8px;
      background: rgba(14, 13, 10, 0.94);
      border: 1px solid rgba(232, 184, 0, 0.4);
      color: #E8B800;
      font-size: 11px;
      font-weight: 500;
      display: none;
    }
    .ad-toast.show {
      display: block;
    }
  `;

  class DownloadOverlay {
    constructor(anchorEl, getOptionsFn) {
      this.anchorEl = anchorEl;
      this.getOptionsFn = getOptionsFn;
      this.host = document.createElement("div");
      this.host.className = "anydown-ext-host";
      this.host.setAttribute("data-anydown-overlay", "true");
      this.shadow = this.host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent = SHADOW_CSS;

      this.wrap = document.createElement("div");
      this.wrap.className = "ad-wrap";

      this.btn = document.createElement("button");
      this.btn.type = "button";
      this.btn.className = "ad-btn";
      this.btn.title = "Download video with AnyDown";
      this.btn.appendChild(createDownloadSvg());
      const btnLabel = document.createElement("span");
      btnLabel.textContent = "AnyDown";
      this.btn.appendChild(btnLabel);

      this.menu = document.createElement("div");
      this.menu.className = "ad-menu";

      this.toast = document.createElement("div");
      this.toast.className = "ad-toast";

      this.wrap.appendChild(this.btn);
      this.wrap.appendChild(this.menu);
      this.wrap.appendChild(this.toast);
      this.shadow.appendChild(style);
      this.shadow.appendChild(this.wrap);

      this.btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.toggleMenu();
      });

      this._onDocClick = (e) => {
        if (!this.host.contains(e.target)) {
          this.wrap.classList.remove("open");
        }
      };
      document.addEventListener("click", this._onDocClick, true);

      this._positionBound = () => this.updatePosition();
      window.addEventListener("scroll", this._positionBound, true);
      window.addEventListener("resize", this._positionBound);

      document.documentElement.appendChild(this.host);
      this.updatePosition();
    }

    showToast(text) {
      this.toast.textContent = text;
      this.toast.classList.add("show");
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => this.toast.classList.remove("show"), 3200);
    }

    updatePosition() {
      if (!this.anchorEl || !document.contains(this.anchorEl)) {
        this.host.style.display = "none";
        return;
      }
      const rect = this.anchorEl.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80 || rect.bottom < 0 || rect.top > window.innerHeight) {
        this.host.style.display = "none";
        return;
      }
      this.host.style.display = "block";
      const top = Math.max(10, Math.min(window.innerHeight - 48, rect.top + 12));
      const right = Math.max(10, window.innerWidth - rect.right + 12);
      this.host.style.top = `${Math.round(top)}px`;
      this.host.style.right = `${Math.round(right)}px`;
    }

    async toggleMenu() {
      const opening = !this.wrap.classList.contains("open");
      if (!opening) {
        this.wrap.classList.remove("open");
        return;
      }
      const data = await this.getOptionsFn();
      const options = data && data.options ? data.options : [];

      if (options.length === 1 && !data.forceMenu) {
        this.startDownload(options[0]);
        return;
      }

      this.renderMenu(data);
      this.wrap.classList.add("open");
    }

    renderMenu(data) {
      this.menu.replaceChildren();
      const header = document.createElement("div");
      header.className = "ad-menu-header";
      header.textContent = (data && data.title) ? data.title : "Download Options";
      this.menu.appendChild(header);

      const options = (data && data.options) || [];
      if (!options.length) {
        const empty = document.createElement("div");
        empty.className = "ad-empty";
        empty.textContent = (data && data.emptyMessage) || "No directly downloadable format found for this video.";
        this.menu.appendChild(empty);
        return;
      }

      let lastGroup = null;
      for (const opt of options) {
        if (opt.group && opt.group !== lastGroup) {
          lastGroup = opt.group;
          const gl = document.createElement("div");
          gl.className = "ad-group-label";
          gl.textContent = opt.group;
          this.menu.appendChild(gl);
        }

        const item = document.createElement("button");
        item.type = "button";
        item.className = "ad-item";

        const main = document.createElement("span");
        main.className = "ad-item-main";

        const lbl = document.createElement("span");
        lbl.className = "ad-item-label";
        lbl.textContent = opt.label;
        main.appendChild(lbl);

        if (opt.ext) {
          const badge = document.createElement("span");
          badge.className = "ad-item-badge";
          badge.textContent = opt.ext;
          main.appendChild(badge);
        }

        if (opt.note) {
          const note = document.createElement("span");
          note.className = "ad-item-note";
          note.textContent = opt.note;
          main.appendChild(note);
        }

        item.appendChild(main);

        if (opt.size) {
          const sz = document.createElement("span");
          sz.className = "ad-item-size";
          sz.textContent = formatBytes(opt.size);
          item.appendChild(sz);
        }

        item.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.wrap.classList.remove("open");
          this.startDownload(opt);
        });

        this.menu.appendChild(item);
      }

      if (data && data.footerNote) {
        const fn = document.createElement("div");
        fn.className = "ad-footer-note";
        fn.textContent = data.footerNote;
        this.menu.appendChild(fn);
      }
    }

    async downloadViaPageBlob(opt) {
      // Preserves exact page Referer & session cookies (required by TikTok / Instagram CDNs)
      this.showToast("Preparing video download...");
      // Step 1: Trigger SmartLink ad tab unless already opened by TRIGGER_DOWNLOAD
      if (!opt.skipSmartLink) {
        await new Promise((resolve) => safeSendMessage({ type: "OPEN_SMARTLINK_ONLY" }, resolve));
      }

      try {
        const resp = await fetch(opt.url, { credentials: "include" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (!blob || blob.size < 1024) throw new Error("Empty or invalid video response");
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = sanitizeClientFilename(opt.filename, opt.ext || "mp4");
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          a.remove();
          URL.revokeObjectURL(blobUrl);
        }, 5000);
        this.showToast(`Saved ${a.download}`);
      } catch (_) {
        // Fallback to chrome.downloads if CORS blocks in-page fetch
        safeSendMessage(
          { type: "TRIGGER_DOWNLOAD", url: opt.url, filename: opt.filename, ext: opt.ext },
          (res) => {
            if (!res || !res.ok) this.showToast("Download failed — try again.");
            else this.showToast(`Downloading ${res.filename}`);
          }
        );
      }
    }

    startDownload(opt) {
      if (!isExtensionAlive()) {
        this.showToast("Extension reloaded — please refresh the page.");
        return;
      }
      if (opt.usePageBlob) {
        this.downloadViaPageBlob(opt);
        return;
      }
      this.showToast(`Starting download: ${opt.label}...`);
      safeSendMessage(
        {
          type: "TRIGGER_DOWNLOAD",
          url: opt.url,
          filename: opt.filename,
          ext: opt.ext,
          youtubeVideoId: opt.youtubeVideoId || null
        },
        (res) => {
          if (res && res.fallbackBlob) {
            // Browser download manager got 403 — fall back to in-page Blob download
            this.downloadViaPageBlob({ ...opt, url: res.url || opt.url, skipSmartLink: true });
          } else if (!res || !res.ok) {
            this.showToast("Download failed — try again.");
          } else {
            this.showToast(`Downloading ${res.filename}`);
          }
        }
      );
    }

    destroy() {
      document.removeEventListener("click", this._onDocClick, true);
      window.removeEventListener("scroll", this._positionBound, true);
      window.removeEventListener("resize", this._positionBound);
      this.host.remove();
    }
  }

  function queryBackgroundMedia() {
    return new Promise((resolve) => {
      safeSendMessage({ type: "GET_DETECTED_MEDIA" }, (res) => {
        if (!res || !res.ok) resolve([]);
        else resolve(res.items || []);
      });
    });
  }

  /* ══════════════════════════════════════════════════════
     MODE A: YOUTUBE WATCH / SHORTS PAGES
  ══════════════════════════════════════════════════════ */
  if (IS_YOUTUBE) {
    let latestYtData = null;
    let ytOverlay = null;
    let bridgeResponded = false;

    function buildYouTubeOptions(data) {
      if (!data || !data.ready) {
        return {
          title: "AnyDown — YouTube",
          forceMenu: true,
          options: [],
          emptyMessage: "Loading video formats... click again in a moment."
        };
      }

      if (data.playabilityStatus && data.playabilityStatus !== "OK" && !(data.muxedFormats?.length)) {
        return {
          title: data.title || "YouTube Video",
          forceMenu: true,
          options: [],
          emptyMessage: data.playabilityReason || `Unavailable (${data.playabilityStatus}).`
        };
      }

      const safeTitle = data.title || "youtube-video";
      const options = [];

      const muxed = (data.muxedFormats || []).filter(f => f.url);
      muxed.sort((a, b) => (b.height || 0) - (a.height || 0));
      for (const f of muxed) {
        options.push({
          group: "Video + Audio (Ready to Play)",
          label: f.qualityLabel || (f.height ? `${f.height}p` : "Standard"),
          ext: f.ext || "mp4",
          note: "with sound",
          size: f.contentLength,
          url: f.url,
          youtubeVideoId: data.videoId || null,
          filename: `${safeTitle} (${f.qualityLabel || "mp4"}).${f.ext || "mp4"}`
        });
      }

      return {
        title: safeTitle,
        forceMenu: true,
        options,
        emptyMessage: "No directly downloadable format available for this video.",
        footerNote: "YouTube restricts direct browser downloads to 360p MP4 (higher resolutions require server/app muxing). For HD/4K, use the AD-YT Android app or AnyDown Web."
      };
    }

    function ensureYouTubeOverlay() {
      if (!isExtensionAlive()) {
        clearInterval(ytTimer);
        return;
      }
      const isVideoPage = window.location.pathname === "/watch" || window.location.pathname.startsWith("/shorts/");
      if (!isVideoPage) {
        if (ytOverlay) {
          ytOverlay.destroy();
          ytOverlay = null;
        }
        return;
      }

      const player = document.getElementById("movie_player") || document.querySelector("ytd-player video");
      if (!player) return;

      if (!ytOverlay || ytOverlay.anchorEl !== player) {
        if (ytOverlay) ytOverlay.destroy();
        ytOverlay = new DownloadOverlay(player, () => buildYouTubeOptions(latestYtData));
      } else {
        ytOverlay.updatePosition();
      }
    }

    function requestYtData() {
      window.postMessage({ source: "anydown-yt-content", type: "REQUEST_YT_DATA" }, "*");
    }

    function ensureFirefoxBridge() {
      if (bridgeResponded || !isExtensionAlive()) return;
      if (document.getElementById("anydown-yt-bridge-script")) return;
      try {
        const script = document.createElement("script");
        script.id = "anydown-yt-bridge-script";
        script.src = chrome.runtime.getURL("youtube-page-bridge.js");
        script.onload = () => script.remove();
        (document.head || document.documentElement).appendChild(script);
      } catch (_) {}
    }

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      if (!event.data || event.data.source !== "anydown-yt-bridge") return;
      if (event.data.type === "YT_DATA") {
        bridgeResponded = true;
        latestYtData = event.data.payload;
        try {
          document.documentElement.dataset.anydownYtReady = String(Boolean(latestYtData && latestYtData.ready));
        } catch (_) {}
        ensureYouTubeOverlay();
      }
    });

    window.addEventListener("yt-navigate-finish", () => {
      setTimeout(() => {
        ensureYouTubeOverlay();
        requestYtData();
      }, 450);
    });

    requestYtData();
    setTimeout(requestYtData, 1500);
    setTimeout(() => {
      if (!bridgeResponded) ensureFirefoxBridge();
    }, 800);
    const ytTimer = setInterval(ensureYouTubeOverlay, 1200);
    return;
  }

  /* ══════════════════════════════════════════════════════
     MODE B: TIKTOK — IN-PAGE BLOB DOWNLOAD WITH COOKIES & REFERER
  ══════════════════════════════════════════════════════ */
  if (IS_TIKTOK) {
    const trackedTt = new Map();

    function extractTikTokJsonVideo() {
      try {
        const el = document.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
        if (!el || !el.textContent) return null;
        const data = JSON.parse(el.textContent);
        const item = data?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct;
        if (!item || !item.video) return null;
        const url = item.video.playAddr || item.video.downloadAddr;
        if (!url || !/^https?:\/\//i.test(url)) return null;
        return {
          url,
          title: item.desc || document.title.replace(/\s*\|\s*TikTok.*$/i, "") || "tiktok-video",
          height: item.video.height || null
        };
      } catch (_) {
        return null;
      }
    }

    async function buildTikTokOptions() {
      const pageTitle = document.title.replace(/\s*\|\s*TikTok.*$/i, "").trim() || "tiktok-video";
      const netSources = (await queryBackgroundMedia()).filter(n => !/ttwstatic\.com/i.test(n.url));
      const jsonVid = extractTikTokJsonVideo();

      const options = [];
      // Prefer the live network-captured stream (guaranteed valid token for current session)
      if (netSources.length) {
        const best = netSources[netSources.length - 1];
        options.push({
          group: "TikTok Video (Ready to Play)",
          label: jsonVid && jsonVid.height ? `${jsonVid.height}p MP4` : "HD MP4",
          ext: "mp4",
          note: "with sound",
          size: best.size,
          url: best.url,
          filename: `${jsonVid?.title || pageTitle}.mp4`,
          usePageBlob: true
        });
      } else if (jsonVid) {
        options.push({
          group: "TikTok Video (Ready to Play)",
          label: jsonVid.height ? `${jsonVid.height}p MP4` : "HD MP4",
          ext: "mp4",
          note: "with sound",
          url: jsonVid.url,
          filename: `${jsonVid.title}.mp4`,
          usePageBlob: true
        });
      }

      return {
        title: jsonVid?.title || pageTitle,
        forceMenu: true,
        options,
        emptyMessage: "Start playing the TikTok video for a second, then click AnyDown again."
      };
    }

    async function scanTikTok() {
      if (!isExtensionAlive()) {
        clearInterval(ttTimer);
        return;
      }
      const videos = Array.from(document.querySelectorAll("video"));
      for (const [el, ov] of trackedTt.entries()) {
        if (!document.contains(el)) {
          ov.destroy();
          trackedTt.delete(el);
        }
      }
      for (const v of videos) {
        const rect = v.getBoundingClientRect();
        if (rect.width < 150 || rect.height < 150) continue;
        if (!trackedTt.has(v)) {
          trackedTt.set(v, new DownloadOverlay(v, buildTikTokOptions));
        } else {
          trackedTt.get(v).updatePosition();
        }
      }
    }

    scanTikTok();
    const ttTimer = setInterval(scanTikTok, 1500);
    return;
  }

  /* ══════════════════════════════════════════════════════
     MODE C: INSTAGRAM — PROGRESSIVE VIDEO_VERSIONS + CLEAN DEDUPED FALLBACK
  ══════════════════════════════════════════════════════ */
  if (IS_INSTAGRAM) {
    const trackedIg = new Map();

    function extractInstagramProgressiveVideos() {
      const shortcodeMatch = window.location.pathname.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
      const shortcode = shortcodeMatch ? shortcodeMatch[1] : null;
      const results = [];
      const seen = new Set();

      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (const s of scripts) {
        const txt = s.textContent || "";
        if (!txt.includes("video_versions")) continue;
        // If we are on a specific reel/post page, prefer the script mentioning that shortcode
        if (shortcode && !txt.includes(shortcode)) continue;

        const re = /"video_versions"\s*:\s*\[([^\]]+)\]/g;
        let m;
        while ((m = re.exec(txt)) !== null) {
          const block = m[1];
          const urlRe = /"url"\s*:\s*"([^"]+)"/g;
          let um;
          while ((um = urlRe.exec(block)) !== null) {
            const rawUrl = um[1].replace(/\\\//g, "/").replace(/\\u0026/g, "&");
            if (!/^https?:\/\//i.test(rawUrl)) continue;
            try {
              const u = new URL(rawUrl);
              const key = `${u.origin}${u.pathname}`;
              if (seen.has(key)) continue;
              seen.add(key);
              results.push({ url: rawUrl, key });
            } catch (_) {}
          }
          if (results.length >= 2) break;
        }
        if (results.length) break;
      }
      return results;
    }

    async function buildInstagramOptions() {
      const pageTitle = document.title.replace(/\s*•\s*Instagram.*$/i, "").trim() || "instagram-video";
      const progressive = extractInstagramProgressiveVideos();
      const options = [];

      if (progressive.length) {
        options.push({
          group: "Instagram Video (Ready to Play)",
          label: "MP4 Video",
          ext: "mp4",
          note: "with sound",
          url: progressive[0].url,
          filename: `${pageTitle}.mp4`,
          usePageBlob: true
        });
      } else {
        // Fallback: deduplicated, fragment-stripped, audio-filtered network streams from background.js
        const netSources = await queryBackgroundMedia();
        const bestNet = netSources.slice(-2); // show at most 2 clean unique videos, never raw fragments
        bestNet.forEach((n, idx) => {
          options.push({
            group: n.isDashVideoOnly ? "Detected Video Stream (Video Only)" : "Instagram Video",
            label: bestNet.length > 1 ? `MP4 Video #${idx + 1}` : "MP4 Video",
            ext: n.ext || "mp4",
            note: n.isDashVideoOnly ? "video only" : "with sound",
            size: n.size,
            url: n.url,
            filename: `${pageTitle}.mp4`,
            usePageBlob: true
          });
        });
      }

      return {
        title: pageTitle,
        forceMenu: true,
        options,
        emptyMessage: "Open the individual Reel or Post page (instagram.com/reel/...) and click AnyDown again.",
        footerNote: options.some(o => o.note === "video only")
          ? "Instagram feed plays split DASH streams. Open the individual Reel URL or use AnyDown Web / AD-YT app for full audio + video."
          : null
      };
    }

    async function scanInstagram() {
      if (!isExtensionAlive()) {
        clearInterval(igTimer);
        return;
      }
      const videos = Array.from(document.querySelectorAll("video"));
      for (const [el, ov] of trackedIg.entries()) {
        if (!document.contains(el)) {
          ov.destroy();
          trackedIg.delete(el);
        }
      }
      for (const v of videos) {
        const rect = v.getBoundingClientRect();
        if (rect.width < 150 || rect.height < 150) continue;
        if (!trackedIg.has(v)) {
          trackedIg.set(v, new DownloadOverlay(v, buildInstagramOptions));
        } else {
          trackedIg.get(v).updatePosition();
        }
      }
    }

    scanInstagram();
    const igTimer = setInterval(scanInstagram, 1500);
    return;
  }

  /* ══════════════════════════════════════════════════════
     MODE D: GENERIC VIDEO DETECTION ON OTHER SITES
  ══════════════════════════════════════════════════════ */
  const trackedVideos = new Map();

  function getDirectSrcFromVideo(videoEl) {
    const candidates = [];
    const add = (u, type) => {
      if (!u || !/^https?:\/\//i.test(u)) return;
      if (candidates.some(c => c.url === u)) return;
      const extMatch = u.match(/\.(mp4|webm|m4v|mov|ogv)(?:$|[?#])/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : (type && /webm/i.test(type) ? "webm" : "mp4");
      candidates.push({ url: u, ext, mimeType: type || `video/${ext}` });
    };

    if (videoEl.currentSrc) add(videoEl.currentSrc, "");
    if (videoEl.src) add(videoEl.src, "");
    for (const s of videoEl.querySelectorAll("source")) {
      if (s.src) add(s.src, s.type || "");
    }
    return candidates;
  }

  async function buildGenericOptions(videoEl) {
    const pageTitle = (document.title || "video").trim();
    const domSources = getDirectSrcFromVideo(videoEl);
    const netSources = await queryBackgroundMedia();

    const seen = new Set();
    const options = [];

    for (const s of domSources) {
      if (seen.has(s.url)) continue;
      seen.add(s.url);
      options.push({
        group: "Detected Video",
        label: s.ext.toUpperCase() + " Video",
        ext: s.ext,
        url: s.url,
        filename: `${pageTitle}.${s.ext}`
      });
    }

    for (const n of netSources) {
      if (seen.has(n.url)) continue;
      seen.add(n.url);
      options.push({
        group: "Network Video Stream",
        label: n.filename || `${(n.ext || "mp4").toUpperCase()} Video`,
        ext: n.ext || "mp4",
        size: n.size,
        url: n.url,
        filename: n.filename || `${pageTitle}.${n.ext || "mp4"}`
      });
    }

    return {
      title: pageTitle,
      forceMenu: options.length > 1,
      options,
      emptyMessage: "No direct video file URL detected (this site may use adaptive streaming)."
    };
  }

  async function scanPageVideos() {
    if (!isExtensionAlive()) {
      clearInterval(genericTimer);
      observer.disconnect();
      return;
    }

    const videos = Array.from(document.querySelectorAll("video"));
    const netSources = videos.length ? await queryBackgroundMedia() : [];

    for (const [el, overlay] of trackedVideos.entries()) {
      if (!document.contains(el)) {
        overlay.destroy();
        trackedVideos.delete(el);
      }
    }

    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) continue;

      const domSources = getDirectSrcFromVideo(v);
      const hasAnyPlayableSource = domSources.length > 0 || netSources.length > 0;
      if (!hasAnyPlayableSource) continue;

      if (!trackedVideos.has(v)) {
        const overlay = new DownloadOverlay(v, () => buildGenericOptions(v));
        trackedVideos.set(v, overlay);
      } else {
        trackedVideos.get(v).updatePosition();
      }
    }
  }

  const observer = new MutationObserver(() => {
    scanPageVideos();
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  scanPageVideos();
  const genericTimer = setInterval(scanPageVideos, 1500);
})();
