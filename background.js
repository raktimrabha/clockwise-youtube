const STORAGE_KEY = 'clockwiseState';
const EXPIRE_ALARM_NAME = 'clockwise-expire';

const DEFAULT_STATE = {
  enabled: true,
  status: 'idle', // 'idle' | 'running' | 'paused' | 'expired'
  totalSeconds: 30 * 60,
  remainingSeconds: 30 * 60,
  lastTickAt: null,
  settings: {
    filterFeed: true,
    hideLive: true,
    blockOversizedVideo: true,
    countOnlyWhilePlaying: false
  }
};

let tickInterval = null;

async function getState() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY];
  if (!stored) {
    return structuredClone(DEFAULT_STATE);
  }
  return {
    ...DEFAULT_STATE,
    ...stored,
    settings: {
      ...DEFAULT_STATE.settings,
      ...(stored.settings || {})
    }
  };
}

async function saveState(state) {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  return state;
}

function syncExpireAlarm(state) {
  chrome.alarms.clear(EXPIRE_ALARM_NAME);
  if (
    state.enabled &&
    state.status === 'running' &&
    !state.settings.countOnlyWhilePlaying &&
    state.remainingSeconds > 0
  ) {
    chrome.alarms.create(EXPIRE_ALARM_NAME, {
      delayInMinutes: Math.max(state.remainingSeconds / 60, 0.05)
    });
  }
}

function reconcileElapsed(state, now = Date.now()) {
  if (
    !state.enabled ||
    state.status !== 'running' ||
    state.settings.countOnlyWhilePlaying ||
    !state.lastTickAt
  ) {
    return state;
  }

  const elapsedSeconds = Math.floor((now - state.lastTickAt) / 1000);
  if (elapsedSeconds <= 0) {
    return state;
  }

  const nextRemaining = Math.max(0, state.remainingSeconds - elapsedSeconds);
  const nextState = {
    ...state,
    remainingSeconds: nextRemaining,
    lastTickAt: state.lastTickAt + elapsedSeconds * 1000
  };

  if (nextRemaining <= 0) {
    nextState.status = 'expired';
    nextState.lastTickAt = null;
  }
  return nextState;
}

function ensureTickLoop(state) {
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }

  if (state.enabled && state.status === 'running' && !state.settings.countOnlyWhilePlaying) {
    tickInterval = setInterval(async () => {
      const current = await getState();
      const updated = reconcileElapsed(current);
      if (updated.remainingSeconds !== current.remainingSeconds || updated.status !== current.status) {
        await saveState(updated);
      }
      if (updated.status !== 'running') {
        clearInterval(tickInterval);
        tickInterval = null;
        syncExpireAlarm(updated);
      }
    }, 1000);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEY);
  if (!existing[STORAGE_KEY]) {
    await saveState(structuredClone(DEFAULT_STATE));
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const state = reconcileElapsed(await getState());
  await saveState(state);
  syncExpireAlarm(state);
  ensureTickLoop(state);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== EXPIRE_ALARM_NAME) return;
  const state = reconcileElapsed(await getState());
  await saveState(state);
  ensureTickLoop(state);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((state) => sendResponse({ ok: true, state }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});

async function handleMessage(message) {
  let state = reconcileElapsed(await getState());
  const now = Date.now();

  switch (message?.type) {
    case 'GET_STATE': {
      if (state.status === 'expired' || state.remainingSeconds !== (await getState()).remainingSeconds) {
        await saveState(state);
      }
      ensureTickLoop(state);
      return state;
    }

    case 'SET_ENABLED': {
      const enabled = Boolean(message.enabled);
      state = {
        ...state,
        enabled,
        status: !enabled && state.status === 'running' ? 'paused' : state.status,
        lastTickAt: !enabled ? null : state.lastTickAt
      };
      break;
    }

    case 'SET_DURATION': {
      const minutes = Number(message.minutes);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        throw new Error('Duration must be a positive number of minutes.');
      }
      const totalSeconds = Math.round(minutes * 60);
      state = {
        ...state,
        status: message.autoStart ? 'running' : 'idle',
        totalSeconds,
        remainingSeconds: totalSeconds,
        lastTickAt: message.autoStart ? now : null
      };
      break;
    }

    case 'START_TIMER': {
      const durationSeconds =
        typeof message.minutes === 'number' && message.minutes > 0
          ? Math.round(message.minutes * 60)
          : state.remainingSeconds > 0
            ? state.remainingSeconds
            : state.totalSeconds;

      state = {
        ...state,
        status: 'running',
        totalSeconds:
          typeof message.minutes === 'number' && message.minutes > 0
            ? durationSeconds
            : state.totalSeconds,
        remainingSeconds: durationSeconds,
        lastTickAt: now
      };
      break;
    }

    case 'PAUSE_TIMER': {
      if (state.status === 'running') {
        state = {
          ...state,
          status: 'paused',
          lastTickAt: null
        };
      }
      break;
    }

    case 'RESUME_TIMER': {
      if (state.status === 'paused' && state.remainingSeconds > 0) {
        state = {
          ...state,
          status: 'running',
          lastTickAt: now
        };
      }
      break;
    }

    case 'RESET_TIMER': {
      state = {
        ...state,
        status: 'idle',
        remainingSeconds: state.totalSeconds,
        lastTickAt: null
      };
      break;
    }

    case 'ADD_TIME': {
      const extraSeconds = Math.round((Number(message.minutes) || 0) * 60);
      if (extraSeconds <= 0) break;
      const nextRemaining = state.remainingSeconds + extraSeconds;
      state = {
        ...state,
        status: state.status === 'expired' ? 'running' : state.status,
        totalSeconds: Math.max(state.totalSeconds, nextRemaining),
        remainingSeconds: nextRemaining,
        lastTickAt: state.status === 'expired' || state.status === 'running' ? now : null
      };
      break;
    }

    case 'UPDATE_SETTINGS': {
      state = {
        ...state,
        settings: {
          ...state.settings,
          ...(message.settings || {})
        },
        lastTickAt: state.status === 'running' ? now : null
      };
      break;
    }

    case 'HEARTBEAT_PLAYING': {
      if (state.enabled && state.status === 'running' && state.settings.countOnlyWhilePlaying) {
        const nextRemaining = Math.max(0, state.remainingSeconds - 1);
        state = {
          ...state,
          remainingSeconds: nextRemaining,
          status: nextRemaining <= 0 ? 'expired' : 'running',
          lastTickAt: nextRemaining <= 0 ? null : now
        };
      }
      break;
    }

    default:
      return state;
  }

  await saveState(state);
  syncExpireAlarm(state);
  ensureTickLoop(state);
  return state;
}
