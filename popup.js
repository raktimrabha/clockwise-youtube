const STORAGE_KEY = 'clockwiseState';

const appEl = document.getElementById('app');
const enabledToggle = document.getElementById('enabledToggle');
const timeDisplay = document.getElementById('timeDisplay');
const statusBadge = document.getElementById('statusBadge');
const progressBar = document.getElementById('progressBar');
const primaryBtn = document.getElementById('primaryBtn');
const addFiveBtn = document.getElementById('addFiveBtn');
const resetBtn = document.getElementById('resetBtn');
const customForm = document.getElementById('customForm');
const customMinutesInput = document.getElementById('customMinutes');
const presetButtons = Array.from(document.querySelectorAll('.preset-btn'));

const settingInputs = {
  filterFeed: document.getElementById('filterFeed'),
  hideLive: document.getElementById('hideLive'),
  blockOversizedVideo: document.getElementById('blockOversizedVideo'),
  countOnlyWhilePlaying: document.getElementById('countOnlyWhilePlaying')
};

let currentState = null;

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
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...payload }, (response) => {
      if (response?.ok && response.state) {
        render(response.state);
      }
      resolve(response?.state || null);
    });
  });
}

function render(state) {
  if (!state) return;
  currentState = state;

  const isEnabled = state.enabled !== false;
  enabledToggle.checked = isEnabled;
  appEl.classList.toggle('is-disabled', !isEnabled);

  timeDisplay.textContent = formatTime(state.remainingSeconds);

  const pct =
    state.totalSeconds > 0
      ? Math.max(0, Math.min(100, (state.remainingSeconds / state.totalSeconds) * 100))
      : 0;
  progressBar.style.width = `${pct}%`;

  if (!isEnabled) {
    statusBadge.dataset.status = 'off';
    statusBadge.textContent = 'Off';
    primaryBtn.textContent = state.status === 'paused' ? 'Resume' : 'Start';
  } else {
    statusBadge.dataset.status = state.status;
    if (state.status === 'running') {
      statusBadge.textContent = 'Running';
      primaryBtn.textContent = 'Pause';
    } else if (state.status === 'paused') {
      statusBadge.textContent = 'Paused';
      primaryBtn.textContent = 'Resume';
    } else if (state.status === 'expired') {
      statusBadge.textContent = "Time's Up";
      primaryBtn.textContent = 'Restart';
    } else {
      statusBadge.textContent = 'Ready';
      primaryBtn.textContent = 'Start';
    }
  }

  const totalMins = Math.round(state.totalSeconds / 60);
  for (const btn of presetButtons) {
    const mins = Number(btn.dataset.minutes);
    btn.classList.toggle('active', mins === totalMins);
  }

  for (const [key, input] of Object.entries(settingInputs)) {
    input.checked = Boolean(state.settings?.[key]);
  }
}

enabledToggle.addEventListener('change', () => {
  sendCommand('SET_ENABLED', { enabled: enabledToggle.checked });
});

primaryBtn.addEventListener('click', () => {
  if (!currentState) return;
  if (currentState.status === 'running') {
    sendCommand('PAUSE_TIMER');
  } else if (currentState.status === 'paused') {
    sendCommand('RESUME_TIMER');
  } else {
    sendCommand('START_TIMER');
  }
});

addFiveBtn.addEventListener('click', () => {
  sendCommand('ADD_TIME', { minutes: 5 });
});

resetBtn.addEventListener('click', () => {
  sendCommand('RESET_TIMER');
});

for (const btn of presetButtons) {
  btn.addEventListener('click', () => {
    const minutes = Number(btn.dataset.minutes);
    sendCommand('SET_DURATION', { minutes, autoStart: true });
  });
}

customForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const minutes = Number(customMinutesInput.value);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  sendCommand('SET_DURATION', { minutes, autoStart: true });
  customMinutesInput.value = '';
});

for (const [key, input] of Object.entries(settingInputs)) {
  input.addEventListener('change', () => {
    sendCommand('UPDATE_SETTINGS', {
      settings: { [key]: input.checked }
    });
  });
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
  if (changes[STORAGE_KEY].newValue) {
    render(changes[STORAGE_KEY].newValue);
  }
});

sendCommand('GET_STATE');
