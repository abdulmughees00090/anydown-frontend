/* AnyDown Browser Extension — Content Script
 *
 * Strictly limited to:
 * 1. Detecting playable videos on the current page (YouTube watch/shorts via
 *    youtube-page-bridge.js; generic pages via <video> DOM scan + passive
 *    network-detected direct video files from background.js).
 * 2. Showing a small, unobtrusive AnyDown download button on/near detected videos.
 * 3. Passing the user's chosen download URL to background.js.
 */
(function () {
  if (window.__anydownContentInitialized) return;
  window.__anydownContentInitialized = true;

  const IS_YOUTUBE = /(^|\.)youtube\.com$/i.test(window.location.hostname);
  const IS_ANYDOWN_SITE = window.location.hostname === "anydown.silverfoxdynamics.com";

  // Never inject overlay download buttons on AnyDown's own website
  if (IS_ANYDOWN_SITE) return;

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    return mb < 1024 ? `${mb.toFixed(1)} MB` : `${(mb / 1024).toFixed(2)} GB`;
  }

  /* ══════════════════════════════════════════════════════
     SHADOW-DOM DOWNLOAD BUTTON UI (Step 3)
     Consistent with AnyDown palette: #0A0A0A surface, #E8B800 gold accent.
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
      opacity: 0.78;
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
      min-width: 240px;
      max-width: 300px;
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
      this.btn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3v13m-5-4l5 5 5-5M4 20h16"/>
        </svg>
        <span>AnyDown</span>
      `;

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
      this._toastTimer = setTimeout(() => this.toast.classList.remove("show"), 2600);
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

      // If only 1 format is available on a generic video, download immediately
      if (options.length === 1 && !data.forceMenu) {
        this.startDownload(options[0]);
        return;
      }

      this.renderMenu(data);
      this.wrap.classList.add("open");
    }

    renderMenu(data) {
      this.menu.innerHTML = "";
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
    }

    startDownload(opt) {
      this.showToast(`Starting download: ${opt.label}...`);
      chrome.runtime.sendMessage(
        {
          type: "TRIGGER_DOWNLOAD",
          url: opt.url,
          filename: opt.filename,
          ext: opt.ext
        },
        (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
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

  /* ══════════════════════════════════════════════════════
     MODE A: YOUTUBE WATCH / SHORTS PAGES (Step 1 + Step 3)
  ══════════════════════════════════════════════════════ */
  if (IS_YOUTUBE) {
    let latestYtData = null;
    let ytOverlay = null;

    function buildYouTubeOptions(data) {
      if (!data || !data.ready) {
        return {
          title: "AnyDown — YouTube",
          forceMenu: true,
          options: [],
          emptyMessage: "Loading video formats... click again in a moment."
        };
      }

      if (data.playabilityStatus && data.playabilityStatus !== "OK" &&
          !(data.muxedFormats?.length) && !(data.adaptiveFormats?.length)) {
        return {
          title: data.title || "YouTube Video",
          forceMenu: true,
          options: [],
          emptyMessage: data.playabilityReason || `Unavailable (${data.playabilityStatus}).`
        };
      }

      const safeTitle = data.title || "youtube-video";
      const options = [];

      // 1. Muxed (Video + Audio combined — ready to play with sound)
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
          filename: `${safeTitle} (${f.qualityLabel || "mp4"}).${f.ext || "mp4"}`
        });
      }

      // 2. Best Audio-only streams (M4A / WebM)
      const audios = (data.adaptiveFormats || []).filter(f => f.kind === "audio" && f.url);
      audios.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      const bestM4a = audios.find(a => a.ext === "m4a");
      const bestWebm = audios.find(a => a.ext === "webm");
      for (const a of [bestM4a, bestWebm].filter(Boolean)) {
        options.push({
          group: "Audio Only",
          label: `Audio ${a.qualityLabel || ""}`.trim(),
          ext: a.ext,
          size: a.contentLength,
          url: a.url,
          filename: `${safeTitle} (audio).${a.ext}`
        });
      }

      // 3. Higher-res Adaptive Video-only (clearly labeled so user knows there is no audio track)
      const videos = (data.adaptiveFormats || []).filter(f => f.kind === "video" && f.url && (f.height || 0) >= 480);
      const byHeight = new Map();
      for (const v of videos) {
        const cur = byHeight.get(v.height);
        // Prefer MP4 over WebM for compatibility
        if (!cur || (cur.ext !== "mp4" && v.ext === "mp4")) {
          byHeight.set(v.height, v);
        }
      }
      const sortedHeights = Array.from(byHeight.keys()).sort((a, b) => b - a);
      for (const h of sortedHeights) {
        const v = byHeight.get(h);
        options.push({
          group: "High-Res Video Only (No Audio)",
          label: v.qualityLabel || `${h}p`,
          ext: v.ext,
          note: "video only",
          size: v.contentLength,
          url: v.url,
          filename: `${safeTitle} (${v.qualityLabel || h + "p"} video-only).${v.ext}`
        });
      }

      return {
        title: safeTitle,
        forceMenu: true,
        options,
        emptyMessage: "No directly downloadable formats available for this video."
      };
    }

    function ensureYouTubeOverlay() {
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

    function injectYtBridge() {
      if (document.getElementById("anydown-yt-bridge-script")) {
        window.postMessage({ source: "anydown-yt-content", type: "REQUEST_YT_DATA" }, "*");
        return;
      }
      const script = document.createElement("script");
      script.id = "anydown-yt-bridge-script";
      script.src = chrome.runtime.getURL("youtube-page-bridge.js");
      script.onload = () => script.remove();
      (document.head || document.documentElement).appendChild(script);
    }

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      if (!event.data || event.data.source !== "anydown-yt-bridge") return;
      if (event.data.type === "YT_DATA") {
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
        window.postMessage({ source: "anydown-yt-content", type: "REQUEST_YT_DATA" }, "*");
      }, 450);
    });

    injectYtBridge();
    setInterval(ensureYouTubeOverlay, 1200);
    return;
  }

  /* ══════════════════════════════════════════════════════
     MODE B: GENERIC VIDEO DETECTION ON OTHER SITES (Step 2 + Step 3)
  ══════════════════════════════════════════════════════ */
  const trackedVideos = new Map(); // <video> -> DownloadOverlay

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

  function queryBackgroundMedia() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "GET_DETECTED_MEDIA" }, (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
            resolve([]);
          } else {
            resolve(res.items || []);
          }
        });
      } catch (_) {
        resolve([]);
      }
    });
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
    const videos = Array.from(document.querySelectorAll("video"));
    const netSources = videos.length ? await queryBackgroundMedia() : [];

    // Clean up removed videos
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
  setInterval(scanPageVideos, 1500);
})();
