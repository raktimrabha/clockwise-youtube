<div align="center">
  <img src="icons/icon128.png" alt="Clockwise YouTube Logo" width="88" height="88" />
  <h1>Clockwise YouTube</h1>
  <p><strong>Set a watch timer for YouTube — and only see videos you actually have time to finish.</strong></p>
  <p>
    <a href="https://github.com/raktimrabha/clockwise-youtube/releases/latest">
      <img src="https://img.shields.io/github/v/release/raktimrabha/clockwise-youtube?style=flat-square&label=Release&color=2a2d32" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Manifest-V3-7d9c8d?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Chrome%20Web%20Store-Coming%20Soon-b89c6b?style=flat-square" alt="Chrome Web Store Coming Soon" />
  </p>
</div>

---

**Clockwise YouTube** goes beyond a basic site blocker: when you set a watch-time budget, it dynamically filters your YouTube feed (Home, Subscriptions, Search, Playlists, and Up Next) so **only videos shorter than your remaining time** are shown.

## Features

- **Time-Aware Feed Filtering** — Automatically hides videos on your feed whose duration exceeds your remaining timer budget.
- **Session Countdown Timer** — Quick presets (`10m`, `15m`, `30m`, `45m`, `60m`) or any custom minute limit, plus `+5m`, Pause/Resume, and Reset controls.
- **Interactive On-Page Overlay Menu** — Click the translucent bottom-right timer pill directly on YouTube to adjust time presets, custom minutes, or behavior toggles without leaving your tab.
- **Watch Page Guard** — Pauses playback and alerts you when your timer hits `00:00` or if you open a video longer than the time you have left.
- **Live Stream Filter** — Optional toggle to hide `LIVE`, `UPCOMING`, and `PREMIERE` streams that don't have a fixed length.
- **Active Playback Mode** — Optional *"Only count down while video plays"* mode so browsing for a video doesn't eat into your timer.
- **Unobtrusive Muted UI** — Subtle dark/light adaptive frosted UI, a quiet status badge beside the YouTube logo when active, a centered homepage notice when your session ends, and automatic timer-pill hiding in fullscreen.
- **Master On/Off Switch** — Instantly disable or re-enable all Clockwise features from the popup header or on-page pill menu.

---

## Installation

### Option 1: Chrome Web Store *(Coming Soon)*

> **Coming Soon to the Chrome Web Store!**  
> One-click installation and automatic updates will be available once the Chrome Web Store listing is live.

---

### Option 2: Install from GitHub Releases *(Recommended)*

1. Go to the [**Latest Release**](https://github.com/raktimrabha/clockwise-youtube/releases/latest) page (`v1.1.0`+) and download the attached `clockwise-youtube-*.zip` asset under **Assets**.
2. Extract the downloaded `.zip` archive to a permanent folder on your computer.
3. Open Chrome (or any Chromium browser such as Brave, Edge, Arc, or Vivaldi) and navigate to:
   ```text
   chrome://extensions
   ```
4. Enable **Developer mode** using the toggle in the top-right corner.
5. Click **Load unpacked** in the top-left corner and select the extracted folder (the one containing `manifest.json`).
6. Pin **Clockwise YouTube** from the extensions puzzle icon in your browser toolbar.

---

### Option 3: Install in Firefox (Temporary / Developer Load)

1. Download and extract the latest `clockwise-youtube-*.zip` from [**Releases**](https://github.com/raktimrabha/clockwise-youtube/releases/latest) (or clone the repo).
2. Open Firefox (`109.0`+) and navigate to:
   ```text
   about:debugging#/runtime/this-firefox
   ```
3. Click **Load Temporary Add-on...** and select the `manifest.json` file inside the extracted folder.

---

### Option 4: Clone via Git (For Developers)

1. Clone this repository:
   ```bash
   git clone https://github.com/raktimrabha/clockwise-youtube.git
   cd clockwise-youtube
   ```
2. Open `chrome://extensions` in Chrome (or `edge://extensions` / `brave://extensions`).
3. Toggle **Developer mode** on.
4. Click **Load unpacked** and select the cloned `clockwise-youtube` directory.
5. Whenever you pull new changes (`git pull`), click the **Reload** icon on the Clockwise YouTube card in `chrome://extensions`.

---

## Usage

1. Open [YouTube](https://www.youtube.com/) and click the **Clockwise YouTube** icon in your toolbar (or click the floating timer pill in the bottom-right corner of YouTube).
2. Choose a preset (`10m`–`60m`) or enter custom minutes and click **Start**.
3. Browse your feed — videos longer than your remaining time are automatically hidden, and the pill shows how many items are currently filtered.
4. Click the timer pill anytime to adjust settings on the fly, or use the power switch in the popup header to turn Clockwise **Off** or **On**.

---

## Project Structure

```text
clockwise-youtube/
├── manifest.json     # Chrome Extension Manifest V3 configuration
├── background.js     # Service worker managing timer state & alarms
├── content.js        # YouTube feed filtering, watch guard, badge & floating pill
├── styles.css        # Adaptive muted styles for on-page UI elements
├── popup.html        # Extension popup markup
├── popup.css         # Muted dark popup styles
├── popup.js          # Popup controls & storage synchronization
└── icons/            # Transparent PNG icons (16x16, 48x48, 128x128)
```
