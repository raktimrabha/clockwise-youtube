(() => {
  const STORAGE_KEY = 'clockwiseState';

  const VIDEO_CARD_SELECTORS = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-playlist-video-renderer',
    'yt-lockup-view-model',
    'ytd-reel-item-renderer',
    'ytm-shorts-lockup-view-model'
  ];

  const DURATION_SELECTORS = [
    'yt-thumbnail-overlay-badge-view-model .ytBadgeShapeText',
    'yt-thumbnail-badge-view-model .ytBadgeShapeText',
    'yt-thumbnail-view-model badge-shape .ytBadgeShapeText',
    'badge-shape .ytBadgeShapeText',
    '.ytBadgeShapeText',
    'badge-shape',
    'ytd-thumbnail-overlay-time-status-renderer #text',
    'ytd-thumbnail-overlay-time-status-renderer span.ytd-thumbnail-overlay-time-status-renderer',
    'badge-shape .badge-shape-wiz__text',
    '.yt-badge-shape__text',
    'span.ytd-thumbnail-overlay-time-status-renderer'
  ];

  const TITLE_ARIA_SELECTORS = [
    'a.ytLockupMetadataViewModelTitle[aria-label]',
    'a#video-title-link[aria-label]',
    'a#video-title[aria-label]',
    'ytd-thumbnail-overlay-time-status-renderer[aria-label]'
  ];

  let currentState = null;
  let hiddenCount = 0;
  let lastFilterAt = 0;
  let filterScheduled = false;
  let overlayDismissedForUrl = null;
  let heartbeatIntervalId = null;
  let domObserver = null;
  let pillMenuOpen = false;

  function isContextValid() {
    return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
  }

  function teardownOnInvalidContext() {
    if (heartbeatIntervalId) {
      clearInterval(heartbeatIntervalId);
      heartbeatIntervalId = null;
    }
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
  }

  function formatTime(totalSeconds) {
    const safe = Math.max(0, Math.floor(totalSeconds || 0));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (hrs > 0) {
      return `${hrs}:${pad(mins)}:${pad(secs)}`;
    }
    return `${pad(mins)}:${pad(secs)}`;
  }

  function sendCommand(type, payload = {}) {
    if (!isContextValid()) {
      teardownOnInvalidContext();
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type, ...payload }, (response) => {
          if (!isContextValid() || chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response?.state || null);
        });
      } catch {
        teardownOnInvalidContext();
        resolve(null);
      }
    });
  }

  function parseDurationText(rawText) {
    if (!rawText) return null;
    const text = rawText.replace(/\s+/g, ' ').trim().toUpperCase();
    if (!text) return null;

    if (/\b(LIVE|UPCOMING|PREMIERE|STREAMING)\b/.test(text)) {
      return { kind: 'live' };
    }

    const match = text.match(/\b(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\b/);
    if (match) {
      const hours = match[1] ? parseInt(match[1], 10) : 0;
      const minutes = parseInt(match[2], 10);
      const seconds = parseInt(match[3], 10);
      return {
        kind: 'video',
        seconds: hours * 3600 + minutes * 60 + seconds
      };
    }

    if (text === 'SHORTS') {
      return { kind: 'shorts', seconds: 60 };
    }

    return null;
  }

  function parseAriaDuration(ariaLabel) {
    if (!ariaLabel) return null;
    const text = ariaLabel.replace(/\s+/g, ' ').trim();
    if (!text) return null;

    const match = text.match(
      /(?:(\d+)\s+hours?)?(?:,?\s*(\d+)\s+minutes?)?(?:,?\s*(\d+)\s+seconds?)?\s*$/i
    );
    if (match && (match[1] || match[2] || match[3])) {
      const hours = match[1] ? parseInt(match[1], 10) : 0;
      const minutes = match[2] ? parseInt(match[2], 10) : 0;
      const seconds = match[3] ? parseInt(match[3], 10) : 0;
      const total = hours * 3600 + minutes * 60 + seconds;
      if (total > 0) {
        return { kind: 'video', seconds: total };
      }
    }

    return null;
  }

  function extractCardDuration(card) {
    for (const selector of DURATION_SELECTORS) {
      const nodes = card.querySelectorAll(selector);
      for (const node of nodes) {
        const parsed = parseDurationText(node.textContent);
        if (parsed) return parsed;
      }
    }

    for (const selector of TITLE_ARIA_SELECTORS) {
      const node = card.querySelector(selector);
      if (!node) continue;
      const parsed = parseAriaDuration(node.getAttribute('aria-label'));
      if (parsed) return parsed;
    }

    if (card.querySelector('[aria-label*="watch live" i]')) {
      return { kind: 'live' };
    }

    const tag = card.tagName.toLowerCase();
    if (tag === 'ytd-reel-item-renderer' || tag === 'ytm-shorts-lockup-view-model') {
      return { kind: 'shorts', seconds: 60 };
    }

    return null;
  }

  function getTargetCardElement(node) {
    const richItem = node.closest('ytd-rich-item-renderer');
    return richItem || node;
  }

  function isFilteringActive(state) {
    if (!state || !state.enabled || !state.settings?.filterFeed) return false;
    return state.status === 'running' || state.status === 'paused' || state.status === 'expired';
  }

  function filterFeed() {
    if (!currentState) return;
    lastFilterAt = Date.now();

    const active = isFilteringActive(currentState);
    const remaining = currentState.remainingSeconds;
    const hideLive = Boolean(currentState.settings?.hideLive);

    const seenTargets = new Set();
    let nextHiddenCount = 0;

    const cards = document.querySelectorAll(VIDEO_CARD_SELECTORS.join(','));
    for (const card of cards) {
      const target = getTargetCardElement(card);
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);

      if (!active) {
        target.classList.remove('clockwise-hidden-video');
        continue;
      }

      if (currentState.status === 'expired' || remaining <= 0) {
        target.classList.add('clockwise-hidden-video');
        nextHiddenCount++;
        continue;
      }

      const info = extractCardDuration(target);
      if (!info) {
        // Duration badge hasn't rendered yet; leave visible until next pass.
        target.classList.remove('clockwise-hidden-video');
        continue;
      }

      let shouldHide = false;
      if (info.kind === 'live') {
        shouldHide = hideLive;
      } else if (typeof info.seconds === 'number') {
        shouldHide = info.seconds > remaining;
      }

      if (shouldHide) {
        target.classList.add('clockwise-hidden-video');
        nextHiddenCount++;
      } else {
        target.classList.remove('clockwise-hidden-video');
      }
    }

    hiddenCount = nextHiddenCount;
    updatePill();
    syncLogoBadge();
    syncHomeBanner();
  }

  function scheduleFilter(immediate = false) {
    if (immediate) {
      filterScheduled = false;
      filterFeed();
      return;
    }
    if (filterScheduled) return;
    filterScheduled = true;
    requestAnimationFrame(() => {
      filterScheduled = false;
      filterFeed();
    });
  }

  function getActiveVideo() {
    return (
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video')
    );
  }

  function isHomePage() {
    return location.pathname === '/';
  }

  function isWatchPage() {
    return (
      location.pathname === '/watch' ||
      location.pathname.startsWith('/shorts/')
    );
  }

  function isFullscreen() {
    return Boolean(
      document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.querySelector('ytd-watch-flexy[fullscreen], ytd-app[fullscreen]')
    );
  }

  function exitFullscreenIfActive() {
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      document.exitFullscreen().catch(() => {});
    }
  }

  function removeLogoBadge() {
    const existing = document.getElementById('clockwise-logo-badge');
    if (existing) existing.remove();
  }

  function syncLogoBadge() {
    if (!currentState || !currentState.enabled) {
      removeLogoBadge();
      return;
    }

    const logoRenderer =
      document.querySelector('ytd-masthead ytd-topbar-logo-renderer') ||
      document.querySelector('#masthead ytd-topbar-logo-renderer');
    if (!logoRenderer || !logoRenderer.parentElement) return;

    let badge = document.getElementById('clockwise-logo-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'clockwise-logo-badge';
      badge.innerHTML = `
        <span class="clockwise-logo-badge-dot"></span>
        <span class="clockwise-logo-badge-label">Clockwise</span>
      `;
    }

    badge.dataset.status = currentState.status;
    const labelEl = badge.querySelector('.clockwise-logo-badge-label');
    if (currentState.status === 'paused') {
      labelEl.textContent = 'Clockwise · Paused';
      badge.title = `Clockwise paused (${formatTime(currentState.remainingSeconds)} left)`;
    } else if (currentState.status === 'expired') {
      labelEl.textContent = 'Clockwise · Ended';
      badge.title = 'Clockwise timer ended';
    } else if (currentState.status === 'running') {
      labelEl.textContent = 'Clockwise';
      badge.title = `Clockwise active (${formatTime(currentState.remainingSeconds)} left)`;
    } else {
      labelEl.textContent = 'Clockwise';
      badge.title = `Clockwise enabled (${formatTime(currentState.remainingSeconds)} set)`;
    }

    if (badge.previousElementSibling !== logoRenderer) {
      logoRenderer.insertAdjacentElement('afterend', badge);
    }
  }

  function removeHomeBanner() {
    const existing = document.getElementById('clockwise-home-banner');
    if (existing) existing.remove();
  }

  function syncHomeBanner() {
    if (
      !currentState ||
      !currentState.enabled ||
      currentState.status !== 'expired' ||
      !isHomePage()
    ) {
      removeHomeBanner();
      return;
    }

    if (!document.body) return;

    let banner = document.getElementById('clockwise-home-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'clockwise-home-banner';
      banner.innerHTML = `
        <div class="clockwise-banner-badge">Time's Up</div>
        <h2 class="clockwise-banner-title">Your YouTube feed is paused</h2>
        <p class="clockwise-banner-desc">
          Your Clockwise timer reached 00:00, so videos on your homepage are hidden. Add more time or reset your timer to bring your feed back.
        </p>
        <div class="clockwise-banner-actions">
          <button class="clockwise-overlay-btn clockwise-overlay-btn--primary" data-banner-action="add5">+5 min</button>
          <button class="clockwise-overlay-btn" data-banner-action="reset">Reset Timer</button>
        </div>
      `;

      banner
        .querySelector('[data-banner-action="add5"]')
        .addEventListener('click', async () => {
          overlayDismissedForUrl = null;
          await sendCommand('ADD_TIME', { minutes: 5 });
        });

      banner
        .querySelector('[data-banner-action="reset"]')
        .addEventListener('click', async () => {
          overlayDismissedForUrl = null;
          await sendCommand('RESET_TIMER');
        });
    }

    if (banner.parentElement !== document.body) {
      document.body.appendChild(banner);
    }
  }

  function removeOverlay() {
    const existing = document.getElementById('clockwise-overlay');
    if (existing) existing.remove();
  }

  function showOverlay({ badge, title, description, showHomeButton }) {
    let overlay = document.getElementById('clockwise-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'clockwise-overlay';
      overlay.innerHTML = `
        <div class="clockwise-overlay-card">
          <div class="clockwise-overlay-badge"></div>
          <h2 class="clockwise-overlay-title"></h2>
          <p class="clockwise-overlay-desc"></p>
          <div class="clockwise-overlay-actions"></div>
        </div>
      `;
      document.body.appendChild(overlay);
    }

    overlay.querySelector('.clockwise-overlay-badge').textContent = badge;
    overlay.querySelector('.clockwise-overlay-title').textContent = title;
    overlay.querySelector('.clockwise-overlay-desc').textContent = description;

    const actions = overlay.querySelector('.clockwise-overlay-actions');
    actions.innerHTML = '';

    if (showHomeButton) {
      const homeBtn = document.createElement('button');
      homeBtn.className = 'clockwise-overlay-btn clockwise-overlay-btn--primary';
      homeBtn.textContent = 'Back to Feed';
      homeBtn.addEventListener('click', () => {
        removeOverlay();
        window.location.href = 'https://www.youtube.com/';
      });
      actions.appendChild(homeBtn);
    }

    const addFiveBtn = document.createElement('button');
    addFiveBtn.className = 'clockwise-overlay-btn';
    addFiveBtn.textContent = '+5 min';
    addFiveBtn.addEventListener('click', async () => {
      overlayDismissedForUrl = null;
      await sendCommand('ADD_TIME', { minutes: 5 });
      removeOverlay();
    });
    actions.appendChild(addFiveBtn);

    const resetBtn = document.createElement('button');
    resetBtn.className = 'clockwise-overlay-btn';
    resetBtn.textContent = 'Reset Timer';
    resetBtn.addEventListener('click', async () => {
      overlayDismissedForUrl = null;
      await sendCommand('RESET_TIMER');
      removeOverlay();
    });
    actions.appendChild(resetBtn);
  }

  function enforceWatchGuard() {
    if (!currentState || !currentState.enabled) {
      removeOverlay();
      return;
    }

    if (!isWatchPage()) {
      removeOverlay();
      return;
    }

    const video = getActiveVideo();
    if (!video) return;

    if (currentState.status === 'expired') {
      if (!video.paused) {
        video.pause();
      }
      exitFullscreenIfActive();
      showOverlay({
        badge: 'Time Expired',
        title: "Time's up for this session",
        description:
          'Your YouTube watch timer reached 00:00. Reset your timer or add a few minutes to keep watching.',
        showHomeButton: false
      });
      return;
    }

    const isActiveTimer =
      currentState.status === 'running' || currentState.status === 'paused';

    if (
      isActiveTimer &&
      currentState.settings?.blockOversizedVideo &&
      Number.isFinite(video.duration) &&
      video.duration > 0
    ) {
      const remainingVideoSeconds = Math.max(0, video.duration - video.currentTime);
      if (
        remainingVideoSeconds > currentState.remainingSeconds + 2 &&
        overlayDismissedForUrl !== location.href
      ) {
        if (!video.paused) {
          video.pause();
        }
        exitFullscreenIfActive();
        showOverlay({
          badge: 'Video Too Long',
          title: 'Video exceeds remaining time',
          description: `This video has ${formatTime(remainingVideoSeconds)} left, but you only have ${formatTime(currentState.remainingSeconds)} remaining. Pick a shorter video from your feed.`,
          showHomeButton: true
        });
        return;
      }
    }

    removeOverlay();
  }

  function setPillMenuOpen(nextOpen) {
    pillMenuOpen = Boolean(nextOpen);
    const pill = document.getElementById('clockwise-pill');
    if (pill) {
      pill.classList.toggle('is-menu-open', pillMenuOpen);
      const menu = pill.querySelector('.clockwise-pill-menu');
      if (menu) {
        menu.hidden = !pillMenuOpen;
      }
    }
  }

  function ensurePill() {
    let pill = document.getElementById('clockwise-pill');
    if (pill) return pill;

    pill = document.createElement('div');
    pill.id = 'clockwise-pill';
    pill.innerHTML = `
      <div class="clockwise-pill-menu" hidden>
        <div class="clockwise-menu-header">
          <span class="clockwise-menu-title">Clockwise Settings</span>
          <div class="clockwise-menu-header-actions">
            <button type="button" class="clockwise-pill-btn" data-menu-action="add5">+5m</button>
            <button type="button" class="clockwise-pill-btn" data-menu-action="disable">Turn Off</button>
          </div>
        </div>

        <div class="clockwise-menu-section">
          <div class="clockwise-menu-label">Time Limit</div>
          <div class="clockwise-menu-presets">
            <button type="button" class="clockwise-preset-chip" data-minutes="10">10m</button>
            <button type="button" class="clockwise-preset-chip" data-minutes="15">15m</button>
            <button type="button" class="clockwise-preset-chip" data-minutes="30">30m</button>
            <button type="button" class="clockwise-preset-chip" data-minutes="45">45m</button>
            <button type="button" class="clockwise-preset-chip" data-minutes="60">60m</button>
          </div>
          <form class="clockwise-menu-custom">
            <input
              type="number"
              min="1"
              max="600"
              step="1"
              placeholder="Custom mins"
              class="clockwise-menu-input"
            />
            <button type="submit" class="clockwise-pill-btn clockwise-pill-btn--primary">Set</button>
          </form>
        </div>

        <div class="clockwise-menu-section clockwise-menu-toggles">
          <div class="clockwise-menu-label">Behavior</div>
          <label class="clockwise-menu-toggle">
            <span>Filter feed to fit remaining time</span>
            <input type="checkbox" data-setting="filterFeed" />
          </label>
          <label class="clockwise-menu-toggle">
            <span>Hide live &amp; upcoming streams</span>
            <input type="checkbox" data-setting="hideLive" />
          </label>
          <label class="clockwise-menu-toggle">
            <span>Block videos longer than time left</span>
            <input type="checkbox" data-setting="blockOversizedVideo" />
          </label>
          <label class="clockwise-menu-toggle">
            <span>Only count down while video plays</span>
            <input type="checkbox" data-setting="countOnlyWhilePlaying" />
          </label>
        </div>
      </div>

      <div class="clockwise-pill-bar" title="Click to open settings">
        <div class="clockwise-pill-info">
          <span class="clockwise-pill-dot"></span>
          <span class="clockwise-pill-time">30:00</span>
          <span class="clockwise-pill-meta">Ready</span>
        </div>
        <div class="clockwise-pill-actions">
          <button type="button" class="clockwise-pill-btn clockwise-pill-btn--primary" data-action="toggle">Start</button>
          <button type="button" class="clockwise-pill-btn" data-action="reset">Reset</button>
        </div>
      </div>
    `;

    const bar = pill.querySelector('.clockwise-pill-bar');
    bar.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      setPillMenuOpen(!pillMenuOpen);
    });

    pill.querySelector('[data-action="toggle"]').addEventListener('click', async (event) => {
      event.stopPropagation();
      if (!currentState) return;
      if (currentState.status === 'running') {
        await sendCommand('PAUSE_TIMER');
      } else if (currentState.status === 'paused') {
        await sendCommand('RESUME_TIMER');
      } else {
        await sendCommand('START_TIMER');
      }
    });

    pill.querySelector('[data-action="reset"]').addEventListener('click', async (event) => {
      event.stopPropagation();
      overlayDismissedForUrl = null;
      await sendCommand('RESET_TIMER');
    });

    pill.querySelector('[data-menu-action="add5"]').addEventListener('click', async () => {
      overlayDismissedForUrl = null;
      await sendCommand('ADD_TIME', { minutes: 5 });
    });

    pill.querySelector('[data-menu-action="disable"]').addEventListener('click', async () => {
      setPillMenuOpen(false);
      await sendCommand('SET_ENABLED', { enabled: false });
    });

    for (const chip of pill.querySelectorAll('.clockwise-preset-chip')) {
      chip.addEventListener('click', async () => {
        const minutes = Number(chip.dataset.minutes);
        overlayDismissedForUrl = null;
        await sendCommand('SET_DURATION', { minutes, autoStart: true });
      });
    }

    const customForm = pill.querySelector('.clockwise-menu-custom');
    const customInput = pill.querySelector('.clockwise-menu-input');
    for (const evtName of ['keydown', 'keyup', 'keypress']) {
      customInput.addEventListener(evtName, (event) => {
        event.stopPropagation();
        if (evtName === 'keydown' && event.key === 'Escape') {
          setPillMenuOpen(false);
        }
      });
    }

    customForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const minutes = Number(customInput.value);
      if (!Number.isFinite(minutes) || minutes <= 0) return;
      overlayDismissedForUrl = null;
      await sendCommand('SET_DURATION', { minutes, autoStart: true });
      customInput.value = '';
    });

    for (const checkbox of pill.querySelectorAll('input[data-setting]')) {
      checkbox.addEventListener('change', async () => {
        const key = checkbox.dataset.setting;
        await sendCommand('UPDATE_SETTINGS', {
          settings: { [key]: checkbox.checked }
        });
      });
    }

    document.body.appendChild(pill);
    return pill;
  }

  function removePill() {
    pillMenuOpen = false;
    const pill = document.getElementById('clockwise-pill');
    if (pill) pill.remove();
  }

  function updatePill() {
    if (!currentState || !document.body) return;
    if (!currentState.enabled) {
      removePill();
      return;
    }
    const pill = ensurePill();
    pill.dataset.status = currentState.status;

    const fullscreen = isFullscreen();
    if (fullscreen && pillMenuOpen) {
      setPillMenuOpen(false);
    }
    pill.classList.toggle('clockwise-fullscreen-hidden', fullscreen);

    const timeEl = pill.querySelector('.clockwise-pill-time');
    const metaEl = pill.querySelector('.clockwise-pill-meta');
    const toggleBtn = pill.querySelector('[data-action="toggle"]');

    timeEl.textContent = formatTime(currentState.remainingSeconds);

    if (currentState.status === 'running') {
      metaEl.textContent = currentState.settings?.filterFeed
        ? `${hiddenCount} hidden`
        : 'Running';
      toggleBtn.textContent = 'Pause';
      toggleBtn.classList.remove('clockwise-pill-btn--primary');
    } else if (currentState.status === 'paused') {
      metaEl.textContent = currentState.settings?.filterFeed
        ? `Paused · ${hiddenCount} hidden`
        : 'Paused';
      toggleBtn.textContent = 'Resume';
      toggleBtn.classList.add('clockwise-pill-btn--primary');
    } else if (currentState.status === 'expired') {
      metaEl.textContent = "Time's up";
      toggleBtn.textContent = 'Restart';
      toggleBtn.classList.add('clockwise-pill-btn--primary');
    } else {
      metaEl.textContent = 'Ready';
      toggleBtn.textContent = 'Start';
      toggleBtn.classList.add('clockwise-pill-btn--primary');
    }

    const totalMins = Math.round(currentState.totalSeconds / 60);
    for (const chip of pill.querySelectorAll('.clockwise-preset-chip')) {
      chip.classList.toggle('is-active', Number(chip.dataset.minutes) === totalMins);
    }

    for (const checkbox of pill.querySelectorAll('input[data-setting]')) {
      const key = checkbox.dataset.setting;
      checkbox.checked = Boolean(currentState.settings?.[key]);
    }
  }

  function handleStateUpdate(nextState, forceFilter = false) {
    const prev = currentState;
    currentState = nextState;

    updatePill();
    syncLogoBadge();
    syncHomeBanner();
    enforceWatchGuard();

    const settingsChanged =
      !prev ||
      prev.enabled !== nextState.enabled ||
      prev.settings?.filterFeed !== nextState.settings?.filterFeed ||
      prev.settings?.hideLive !== nextState.settings?.hideLive;
    const durationJumped =
      !prev ||
      prev.totalSeconds !== nextState.totalSeconds ||
      Math.abs((prev.remainingSeconds ?? 0) - nextState.remainingSeconds) > 2;

    const now = Date.now();
    if (
      forceFilter ||
      settingsChanged ||
      durationJumped ||
      prev?.status !== nextState.status ||
      now - lastFilterAt >= 3000
    ) {
      scheduleFilter(true);
    }
  }

  function setupObservers() {
    domObserver = new MutationObserver(() => {
      if (!isContextValid()) {
        teardownOnInvalidContext();
        return;
      }
      scheduleFilter(false);
    });
    domObserver.observe(document.body, {
      childList: true,
      subtree: true
    });

    window.addEventListener('yt-navigate-finish', () => {
      if (!isContextValid()) {
        teardownOnInvalidContext();
        return;
      }
      overlayDismissedForUrl = null;
      scheduleFilter(true);
      syncLogoBadge();
      syncHomeBanner();
      enforceWatchGuard();
    });

    const onFullscreenChange = () => {
      if (!isContextValid()) return;
      updatePill();
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    document.addEventListener('click', (event) => {
      if (!pillMenuOpen) return;
      const pill = document.getElementById('clockwise-pill');
      if (pill && !pill.contains(event.target)) {
        setPillMenuOpen(false);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (pillMenuOpen && event.key === 'Escape') {
        setPillMenuOpen(false);
      }
    });

    document.addEventListener(
      'play',
      (event) => {
        if (!isContextValid()) return;
        if (event.target instanceof HTMLVideoElement) {
          enforceWatchGuard();
        }
      },
      true
    );

    heartbeatIntervalId = setInterval(async () => {
      if (!isContextValid()) {
        teardownOnInvalidContext();
        return;
      }
      if (!currentState || !currentState.enabled) return;
      if (
        currentState.status === 'running' &&
        currentState.settings?.countOnlyWhilePlaying
      ) {
        const video = getActiveVideo();
        if (video && !video.paused && !video.ended && video.readyState >= 2) {
          await sendCommand('HEARTBEAT_PLAYING');
        }
      }
      enforceWatchGuard();
    }, 1000);
  }

  if (isContextValid()) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (!isContextValid()) return;
      if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
      const nextState = changes[STORAGE_KEY].newValue;
      if (nextState) {
        handleStateUpdate(nextState, false);
      }
    });
  }

  async function init() {
    const state = await sendCommand('GET_STATE');
    if (state) {
      handleStateUpdate(state, true);
    }
    setupObservers();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
