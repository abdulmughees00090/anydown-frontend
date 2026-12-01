/* AnyDown Browser Extension — Website Detection & Routing Bridge (Step 5)
 *
 * Runs ONLY on AnyDown's website (and localhost/127.0.0.1 for local testing).
 * Works identically on Chrome, Edge, and Firefox without needing a hardcoded
 * extension ID, complementing externally_connectable.
 */
(function () {
  if (window.__anydownSiteBridgeLoaded) return;
  window.__anydownSiteBridgeLoaded = true;

  const PAGE_SOURCE = "anydown-web";
  const EXT_SOURCE = "anydown-extension";
  const VERSION = chrome.runtime.getManifest().version;

  function announceReady() {
    window.postMessage(
      {
        source: EXT_SOURCE,
        type: "ANYDOWN_EXT_READY",
        payload: {
          installed: true,
          name: "AnyDown Video Downloader",
          version: VERSION,
          capabilities: ["youtube", "generic-video"]
        }
      },
      window.location.origin
    );
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== PAGE_SOURCE || !msg.type) return;

    const reply = (type, payload) => {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type,
          requestId: msg.requestId || null,
          payload
        },
        window.location.origin
      );
    };

    if (msg.type === "ANYDOWN_EXT_PING") {
      chrome.runtime.sendMessage({ type: "ANYDOWN_PING" }, (res) => {
        if (chrome.runtime.lastError || !res) {
          reply("ANYDOWN_EXT_PONG", { installed: true, version: VERSION });
        } else {
          reply("ANYDOWN_EXT_PONG", res);
        }
      });
      return;
    }

    if (msg.type === "ANYDOWN_EXT_EXTRACT_YT") {
      chrome.runtime.sendMessage({ type: "EXTRACT_YOUTUBE_VIDEO", url: msg.url }, (res) => {
        if (chrome.runtime.lastError) {
          reply("ANYDOWN_EXT_EXTRACT_YT_RESULT", { ok: false, error: chrome.runtime.lastError.message });
        } else {
          reply("ANYDOWN_EXT_EXTRACT_YT_RESULT", res || { ok: false, error: "Empty response from extension" });
        }
      });
      return;
    }

    if (msg.type === "ANYDOWN_EXT_DOWNLOAD") {
      chrome.runtime.sendMessage(
        {
          type: "TRIGGER_DOWNLOAD",
          url: msg.url,
          filename: msg.filename,
          ext: msg.ext
        },
        (res) => {
          if (chrome.runtime.lastError) {
            reply("ANYDOWN_EXT_DOWNLOAD_RESULT", { ok: false, error: chrome.runtime.lastError.message });
          } else {
            reply("ANYDOWN_EXT_DOWNLOAD_RESULT", res || { ok: false, error: "Download failed" });
          }
        }
      );
    }
  });

  // Mark presence immediately for synchronous checks + post event for async listeners
  try {
    document.documentElement.dataset.anydownExtension = VERSION;
  } catch (_) {}
  announceReady();
})();
