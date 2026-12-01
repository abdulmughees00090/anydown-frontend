/* AnyDown — YouTube Page Context Bridge (MAIN world)
 *
 * Strictly limited to extracting playable video format URLs for the current
 * YouTube video:
 * 1. First inspects the embedded player response (movie_player / ytd-watch-flexy /
 *    window.ytInitialPlayerResponse) to use any directly playable URLs with zero
 *    extra network requests.
 * 2. When YouTube serves desktop SABR-only metadata without direct URLs, falls
 *    back to a same-origin /youtubei/v1/player call (ANDROID client, then IOS)
 *    using the user's own browser/IP, requiring no signature-cipher solving.
 */
(function () {
  if (window.__anydownYtBridgeLoaded) {
    window.__anydownExtractYt();
    return;
  }
  window.__anydownYtBridgeLoaded = true;

  const MSG_SOURCE = "anydown-yt-bridge";
  let lastExtractedId = null;
  let extractSeq = 0;

  function getCurrentVideoId() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === "/watch") return url.searchParams.get("v");
      const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
      if (shortsMatch) return shortsMatch[1];
    } catch (_) { }
    return null;
  }

  function readEmbeddedPlayerResponse(expectedVideoId) {
    try {
      const player = document.getElementById("movie_player");
      if (player && typeof player.getPlayerResponse === "function") {
        const pr = player.getPlayerResponse();
        if (pr && (!expectedVideoId || pr.videoDetails?.videoId === expectedVideoId)) {
          return { source: "embedded:movie_player", data: pr };
        }
      }
    } catch (_) { }

    try {
      const flexy = document.querySelector("ytd-watch-flexy");
      const pr = flexy && flexy.playerData && flexy.playerData.playerResponse;
      if (pr && (!expectedVideoId || pr.videoDetails?.videoId === expectedVideoId)) {
        return { source: "embedded:ytd-watch-flexy", data: pr };
      }
    } catch (_) { }

    try {
      const pr = window.ytInitialPlayerResponse;
      if (pr && (!expectedVideoId || pr.videoDetails?.videoId === expectedVideoId)) {
        return { source: "embedded:ytInitialPlayerResponse", data: pr };
      }
    } catch (_) { }

    return null;
  }

  function simplifyFormat(f, kind) {
    const mimeRaw = f.mimeType || "";
    const mimeBase = mimeRaw.split(";")[0].trim();
    const ext = mimeBase.includes("mp4")
      ? (kind === "audio" ? "m4a" : "mp4")
      : mimeBase.includes("webm")
        ? "webm"
        : "mp4";

    return {
      itag: f.itag,
      kind, // "muxed" | "video" | "audio"
      mimeType: mimeRaw,
      ext,
      qualityLabel: f.qualityLabel || (kind === "audio" ? `${Math.round((f.bitrate || 0) / 1000)}kbps` : f.quality || ""),
      width: f.width || null,
      height: f.height || null,
      fps: f.fps || null,
      bitrate: f.bitrate || null,
      contentLength: f.contentLength ? Number(f.contentLength) : null,
      url: typeof f.url === "string" && f.url.length > 0 ? f.url : null
    };
  }

  function extractDirectFormats(pr) {
    const streaming = pr && pr.streamingData ? pr.streamingData : {};
    const muxed = (streaming.formats || [])
      .filter(f => typeof f.url === "string" && f.url.length > 0)
      .map(f => simplifyFormat(f, "muxed"));
    const adaptive = (streaming.adaptiveFormats || [])
      .filter(f => typeof f.url === "string" && f.url.length > 0)
      .map(f => simplifyFormat(f, (f.mimeType || "").startsWith("audio/") ? "audio" : "video"));
    return { muxed, adaptive };
  }

  async function fetchSameOriginInnertube(videoId) {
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

    for (const c of clients) {
      try {
        const r = await fetch("/youtubei/v1/player?prettyPrint=false", {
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
        if (!r.ok) continue;
        const data = await r.json();
          const { muxed } = extractDirectFormats(data);
          if (muxed.length > 0) {
            return { source: `innertube:${c.name}`, data, muxed, adaptive: [] };
          }
        } catch (_) { }
      }
    return null;
    }

    async function extractAndPost(force = false) {
      const seq = ++extractSeq;
      const videoId = getCurrentVideoId();
      if (!videoId) {
        lastExtractedId = null;
        window.postMessage({ source: MSG_SOURCE, type: "YT_DATA", payload: null }, "*");
        return;
      }

      if (!force && lastExtractedId === videoId) {
        // Allow explicit requests to re-emit
      }

      // 1. Try embedded player response first (zero network requests)
      const embedded = readEmbeddedPlayerResponse(videoId);
      let chosenSource = embedded ? embedded.source : "none";
      let pr = embedded ? embedded.data : null;
      let { muxed, adaptive } = extractDirectFormats(pr);

      // 2. If embedded response uses SABR (no direct URLs), fall back to same-origin InnerTube
      if (muxed.length === 0 && adaptive.length === 0) {
        const fallback = await fetchSameOriginInnertube(videoId);
        if (seq !== extractSeq) return; // navigated away while fetching
        if (fallback) {
          chosenSource = fallback.source;
          pr = fallback.data;
          muxed = fallback.muxed;
          adaptive = fallback.adaptive;
        }
      }

      if (!pr) {
        window.postMessage({
          source: MSG_SOURCE,
          type: "YT_DATA",
          payload: { videoId, ready: false, reason: "Player response unavailable" }
        }, "*");
        return;
      }

      lastExtractedId = videoId;
      const details = pr.videoDetails || {};
      const status = pr.playabilityStatus || {};
      const thumbs = details.thumbnail?.thumbnails || [];

      window.postMessage({
        source: MSG_SOURCE,
        type: "YT_DATA",
        payload: {
          ready: true,
          source: chosenSource,
          videoId: details.videoId || videoId,
          title: details.title || document.title.replace(/ - YouTube$/, ""),
          author: details.author || "",
          lengthSeconds: Number(details.lengthSeconds || 0),
          thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : "",
          playabilityStatus: status.status || "UNKNOWN",
          playabilityReason: status.reason || "",
          muxedFormats: muxed,
          adaptiveFormats: adaptive
        }
      }, "*");
    }

    window.__anydownExtractYt = () => extractAndPost(true);

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      if (event.data && event.data.source === "anydown-yt-content" && event.data.type === "REQUEST_YT_DATA") {
        extractAndPost(true);
      }
    });

    window.addEventListener("yt-navigate-finish", () => {
      setTimeout(() => extractAndPost(true), 400);
    });

    extractAndPost(true);
  }) ();
