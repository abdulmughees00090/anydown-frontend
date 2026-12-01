/* AnyDown Browser Extension — Background Service Worker (v1.1.0)
 *
 * Strictly scoped to:
 * 1. Detecting playable direct video responses per tab (in-memory only),
 *    filtering out DASH byte-range fragments, audio-only tracks, and UI animations.
 * 2. Opening SMARTLINK_URL in a new tab and initiating browser downloads.
 * 3. Extracting YouTube formats via the user's own browser/IP for AnyDown's website.
 * 4. Responding to extension-detection pings from AnyDown's website.
 *
 * No tracking, no analytics, no credential harvesting, no persistent browsing history.
 */

if (typeof importScripts === "function") {
  importScripts("config.js");
}

const EXT_VERSION = chrome.runtime.getManifest().version;

// In-memory map: tabId -> Map<dedupeKey, { url, mimeType, ext, size, filename, isDashVideoOnly }>
const tabMediaMap = new Map();

const DIRECT_VIDEO_MIME_RE = /^video\/(mp4|webm|ogg|quicktime|x-m4v)/i;
const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|m4v|mov|ogv)(?:$|[?#])/i;
const IGNORED_MEDIA_HOST_RE = /(^|\.)(googlevideo\.com|ttwstatic\.com)$/i;
const IG_CDN_HOST_RE = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;
const TT_CDN_HOST_RE = /(^|\.)(tiktok\.com|tiktokcdn\.com|tiktokv\.com)$/i;

function sanitizeFilename(name, fallbackExt = "mp4") {
  const safeExt = String(fallbackExt || "mp4").replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp4";
  const raw = String(name || "video").replace(/\.[a-z0-9]{2,5}$/i, "");
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 100)
    .replace(/[.\s]+$/g, "");
  const base = cleaned || "video";
  return `${base}.${safeExt}`;
}

function guessExtFromMimeOrUrl(mime, url) {
  if (/webm/i.test(mime)) return "webm";
  if (/ogg/i.test(mime)) return "ogv";
  if (/quicktime/i.test(mime)) return "mov";
  if (/audio\/mp4|m4a/i.test(mime)) return "m4a";
  if (/mp4|m4v/i.test(mime)) return "mp4";
  const m = String(url || "").match(DIRECT_VIDEO_EXT_RE);
  return m ? m[1].toLowerCase() : "mp4";
}

function extractFilenameFromUrl(url, ext) {
  try {
    const u = new URL(url);
    const seg = decodeURIComponent(u.pathname.split("/").pop() || "");
    if (seg && seg.length > 2 && !/^videoplayback$/i.test(seg)) return sanitizeFilename(seg, ext);
  } catch (_) {}
  return `video.${ext}`;
}

function decodeBase64Safe(str) {
  try {
    const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
    return atob(normalized);
  } catch (_) {
    return "";
  }
}

/* ── Passive network inspection with fragment & audio-only filtering ── */
if (chrome.webRequest && chrome.webRequest.onHeadersReceived) {
  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      if (details.tabId < 0) return;
      if (details.statusCode < 200 || details.statusCode >= 300) return;

      let parsedUrl;
      try {
        parsedUrl = new URL(details.url);
      } catch (_) {
        return;
      }

      const host = parsedUrl.hostname;
      if (IGNORED_MEDIA_HOST_RE.test(host)) return;

      const headers = details.responseHeaders || [];
      let contentType = "";
      let contentLength = 0;
      for (const h of headers) {
        const n = (h.name || "").toLowerCase();
        if (n === "content-type") contentType = h.value || "";
        if (n === "content-length") contentLength = Number(h.value || 0);
      }

      // Skip audio-only responses outright
      if (/^audio\//i.test(contentType)) return;

      const isVideoMime = DIRECT_VIDEO_MIME_RE.test(contentType);
      const isVideoUrl = DIRECT_VIDEO_EXT_RE.test(details.url);
      if (!isVideoMime && !isVideoUrl) return;

      // Ignore tiny probe/tracking clips (< 50KB if Content-Length is known)
      if (contentLength > 0 && contentLength < 50 * 1024) return;

      let cleanUrl = details.url;
      let isDashVideoOnly = false;

      // Instagram / Facebook CDN cleanup: strip DASH byte-range params & skip audio tracks
      if (IG_CDN_HOST_RE.test(host)) {
        const efgRaw = parsedUrl.searchParams.get("efg") || "";
        const efgDecoded = decodeBase64Safe(efgRaw);
        if (/audio|heaac|dash_ln_heaac|baseline_audio/i.test(efgDecoded)) {
          return; // Skip audio-only DASH track
        }
        if (/dash_/i.test(efgDecoded) || parsedUrl.searchParams.has("bytestart") || parsedUrl.searchParams.has("byteend")) {
          isDashVideoOnly = true;
        }
        // Strip bytestart / byteend so we store the full, un-fragmented MP4 base URL
        const cleaned = new URL(details.url);
        cleaned.searchParams.delete("bytestart");
        cleaned.searchParams.delete("byteend");
        cleanUrl = cleaned.toString();
      } else if (parsedUrl.searchParams.has("bytestart") || parsedUrl.searchParams.has("byteend")) {
        // Generic DASH byte-range fragment cleanup
        const cleaned = new URL(details.url);
        cleaned.searchParams.delete("bytestart");
        cleaned.searchParams.delete("byteend");
        cleanUrl = cleaned.toString();
      }

      // TikTok CDN: only accept real video streams, skip static assets
      if (TT_CDN_HOST_RE.test(host) && !/\/video\/tos\/|video_mp4/i.test(details.url) && !isVideoMime) {
        return;
      }

      const ext = guessExtFromMimeOrUrl(contentType, cleanUrl);
      // Deduplicate by origin + pathname so range requests / duplicate tokens don't multiply options
      const dedupeKey = `${parsedUrl.origin}${parsedUrl.pathname}`;

      if (!tabMediaMap.has(details.tabId)) {
        tabMediaMap.set(details.tabId, new Map());
      }
      const map = tabMediaMap.get(details.tabId);
      if (map.size >= 15 && !map.has(dedupeKey)) return;

      const existing = map.get(dedupeKey);
      // Prefer progressive (non-DASH) or larger known size
      if (existing && !existing.isDashVideoOnly && isDashVideoOnly) return;

      map.set(dedupeKey, {
        url: cleanUrl,
        mimeType: contentType.split(";")[0].trim() || `video/${ext}`,
        ext,
        size: (parsedUrl.searchParams.has("bytestart") ? null : (contentLength || existing?.size || null)),
        filename: extractFilenameFromUrl(cleanUrl, ext),
        isDashVideoOnly
      });
    },
    { urls: ["<all_urls>"] },
    ["responseHeaders"]
  );
}

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMediaMap.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" && changeInfo.url) {
    tabMediaMap.delete(tabId);
  }
});

/* ── YouTube extraction from browser/IP (used by AnyDown website) ── */
function extractYouTubeId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes("youtu.be")) {
      return u.pathname.replace(/^\//, "").split("/")[0] || null;
    }
    if (u.pathname === "/watch") return u.searchParams.get("v");
    const m = u.pathname.match(/^\/(shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
    if (m) return m[2];
  } catch (_) {}
  return null;
}

function simplifyYtFormat(f, kind) {
  const mimeRaw = f.mimeType || "";
  const mimeBase = mimeRaw.split(";")[0].trim();
  const ext = mimeBase.includes("mp4")
    ? (kind === "audio" ? "m4a" : "mp4")
    : mimeBase.includes("webm")
    ? "webm"
    : "mp4";

  return {
    itag: f.itag,
    kind,
    mimeType: mimeRaw,
    ext,
    qualityLabel: f.qualityLabel || (kind === "audio" ? `${Math.round((f.bitrate || 0) / 1000)}kbps` : f.quality || ""),
    width: f.width || null,
    height: f.height || null,
    fps: f.fps || null,
    bitrate: f.bitrate || null,
    contentLength: f.contentLength ? Number(f.contentLength) : null,
    url: f.url
  };
}

async function fetchYouTubeInfoFromBrowser(videoUrl) {
  const videoId = extractYouTubeId(videoUrl);
  if (!videoId) {
    return { ok: false, error: "Could not parse YouTube video ID from URL." };
  }

  const clients = [
    {
      name: "ANDROID",
      client: {
        clientName: "ANDROID",
        clientVersion: "20.10.38",
        androidSdkVersion: 35,
        hl: "en",
        gl: "US"
      }
    },
    {
      name: "IOS",
      client: {
        clientName: "IOS",
        clientVersion: "20.10.4",
        deviceModel: "iPhone16,2",
        osVersion: "18.3.2.22D82",
        hl: "en",
        gl: "US"
      }
    }
  ];

  let lastStatus = "UNKNOWN";
  let lastReason = "";

  for (const c of clients) {
    try {
      const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId,
          context: { client: c.client },
          contentCheckOk: true,
          racyCheckOk: true
        })
      });
      if (!res.ok) continue;
      const pr = await res.json();
      const status = pr.playabilityStatus?.status || "UNKNOWN";
      lastStatus = status;
      lastReason = pr.playabilityStatus?.reason || "";

      const muxed = (pr.streamingData?.formats || []).filter(f => f.url).map(f => simplifyYtFormat(f, "muxed"));

      if (muxed.length > 0) {
        const details = pr.videoDetails || {};
        const thumbs = details.thumbnail?.thumbnails || [];
        return {
          ok: true,
          source: `innertube:${c.name}`,
          videoId: details.videoId || videoId,
          title: details.title || "YouTube Video",
          uploader: details.author || "",
          duration: Number(details.lengthSeconds || 0),
          view_count: Number(details.viewCount || 0),
          thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          playabilityStatus: status,
          muxedFormats: muxed,
          adaptiveFormats: []
        };
      }
    } catch (_) {
      // Try next client
    }
  }

  return {
    ok: false,
    error: lastReason || `YouTube returned status: ${lastStatus}`,
    playabilityStatus: lastStatus
  };
}

/* ── SmartLink + Download handlers ── */
async function openSmartLinkTab() {
  if (typeof SMARTLINK_URL === "string" && /^https?:\/\//i.test(SMARTLINK_URL)) {
    try {
      await chrome.tabs.create({ url: SMARTLINK_URL, active: true });
      return true;
    } catch (_) {}
  }
  return false;
}

async function triggerDownloadWithSmartLink({ url, filename, ext, youtubeVideoId }) {
  if (!url || !/^https?:\/\//i.test(url)) {
    return { ok: false, error: "Invalid download URL" };
  }

  let finalUrl = url;

  // For YouTube googlevideo URLs, pre-check reachability; if expired/403, refresh once via InnerTube
  if (/googlevideo\.com\/videoplayback/i.test(finalUrl) && youtubeVideoId) {
    try {
      const check = await fetch(finalUrl, { method: "HEAD" });
      if (!check.ok) {
        const refreshed = await fetchYouTubeInfoFromBrowser(`https://www.youtube.com/watch?v=${youtubeVideoId}`);
        if (refreshed.ok && refreshed.muxedFormats && refreshed.muxedFormats[0]?.url) {
          finalUrl = refreshed.muxedFormats[0].url;
        }
      }
    } catch (_) {
      // Proceed with original URL if HEAD fails
    }
  }

  await openSmartLinkTab();

  const safeName = sanitizeFilename(filename, ext || guessExtFromMimeOrUrl("", finalUrl));
  try {
    const downloadId = await chrome.downloads.download({
      url: finalUrl,
      filename: safeName,
      saveAs: false
    });

    // Brief check (1.2s) for immediate SERVER_FORBIDDEN so caller can fall back to in-page Blob download
    if (/googlevideo\.com\/videoplayback/i.test(finalUrl)) {
      await new Promise((r) => setTimeout(r, 1200));
      const [item] = await chrome.downloads.search({ id: downloadId });
      if (item && item.state === "interrupted" && item.error === "SERVER_FORBIDDEN") {
        return { ok: false, fallbackBlob: true, url: finalUrl, filename: safeName, error: "SERVER_FORBIDDEN" };
      }
    }

    return { ok: true, downloadId, filename: safeName };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

/* ── Internal & External Message Handlers ── */
function buildPingResponse() {
  return {
    installed: true,
    name: "AnyDown Video Downloader",
    version: EXT_VERSION,
    capabilities: ["youtube", "tiktok", "instagram", "generic-video"]
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "ANYDOWN_PING") {
    sendResponse(buildPingResponse());
    return false;
  }

  if (msg.type === "GET_DETECTED_MEDIA") {
    const tabId = sender.tab && sender.tab.id;
    const items = tabId && tabMediaMap.has(tabId)
      ? Array.from(tabMediaMap.get(tabId).values())
      : [];
    sendResponse({ ok: true, items });
    return false;
  }

  if (msg.type === "OPEN_SMARTLINK_ONLY") {
    openSmartLinkTab().then((opened) => sendResponse({ ok: true, opened }));
    return true;
  }

  if (msg.type === "TRIGGER_DOWNLOAD") {
    triggerDownloadWithSmartLink(msg).then(sendResponse);
    return true;
  }

  if (msg.type === "EXTRACT_YOUTUBE_VIDEO") {
    fetchYouTubeInfoFromBrowser(msg.url).then(sendResponse);
    return true;
  }

  return false;
});

if (chrome.runtime.onMessageExternal) {
  chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === "ANYDOWN_PING") {
      sendResponse(buildPingResponse());
      return false;
    }

    if (msg.type === "EXTRACT_YOUTUBE_VIDEO") {
      fetchYouTubeInfoFromBrowser(msg.url).then(sendResponse);
      return true;
    }

    if (msg.type === "TRIGGER_DOWNLOAD") {
      triggerDownloadWithSmartLink(msg).then(sendResponse);
      return true;
    }

    return false;
  });
}
