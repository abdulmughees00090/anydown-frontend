# AnyDown Browser Extension (v1)

Official desktop browser extension for **AnyDown** ([anydown.silverfoxdynamics.com](https://anydown.silverfoxdynamics.com/)).
Download YouTube and direct HTML5 web videos directly through your own browser and IP — no extension store required.

## Manual Installation

### Google Chrome
1. Extract `anydown-extension-chrome-v1.zip` to a permanent folder on your computer.
2. Open `chrome://extensions` in Google Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder (containing `manifest.json`).
5. Visit YouTube or any page with an HTML5 video and click the **AnyDown** button on the player, or use [anydown.silverfoxdynamics.com](https://anydown.silverfoxdynamics.com/).

### Microsoft Edge
1. Extract `anydown-extension-edge-v1.zip` to a permanent folder on your computer.
2. Open `edge://extensions` in Microsoft Edge.
3. Turn on **Developer mode** (left sidebar toggle).
4. Click **Load unpacked** and select the extracted folder (containing `manifest.json`).
5. Visit YouTube or any page with an HTML5 video and click the **AnyDown** button.

### Mozilla Firefox
1. Extract `anydown-extension-firefox-v1.zip` to a folder on your computer.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on...** and select the `manifest.json` file inside the extracted folder.
4. **Firefox Limitation:** Standard Release Firefox removes unsigned temporary add-ons when the browser restarts, so you will need to reload `manifest.json` after restarting Firefox. For permanent unsigned installation, use Firefox Developer Edition, Nightly, or ESR with `xpinstall.signatures.required` set to `false` in `about:config`.
