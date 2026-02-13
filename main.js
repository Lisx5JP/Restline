const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, powerMonitor, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const BAR_HEIGHT = 4;
const DEBUG_CENTER = false;
const DEFAULT_DURATION_MS = 4 * 60 * 60 * 1000;
const TICK_MS = 1000;

let mainWindow = null;
let tray = null;
let tickTimer = null;
let promptWindow = null;
let isQuitting = false;

const statePath = path.join(app.getPath('userData'), 'state.json');

const state = {
  durationMs: DEFAULT_DURATION_MS,
  startTimeMs: null,
  pausedMs: 0,
  pauseStartMs: null,
  pauseReason: null,
  status: 'idle', // idle | running | paused | finished
};

function loadState() {
  try {
    if (!fs.existsSync(statePath)) {
      return;
    }
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);

    if (typeof parsed.durationMs === 'number') state.durationMs = parsed.durationMs;
    if (typeof parsed.startTimeMs === 'number') state.startTimeMs = parsed.startTimeMs;
    if (typeof parsed.pausedMs === 'number') state.pausedMs = parsed.pausedMs;
    if (typeof parsed.pauseStartMs === 'number') state.pauseStartMs = parsed.pauseStartMs;
    if (typeof parsed.pauseReason === 'string' || parsed.pauseReason === null) state.pauseReason = parsed.pauseReason;
    if (typeof parsed.status === 'string') state.status = parsed.status;
  } catch (err) {
    console.error('Failed to load state:', err);
  }
}

function saveState() {
  try {
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('Failed to save state:', err);
  }
}

function getElapsedMs(now) {
  if (!state.startTimeMs) return 0;
  if (state.status === 'finished') return state.durationMs;
  if (state.status === 'paused' && state.pauseStartMs) {
    return Math.max(0, state.pauseStartMs - state.startTimeMs - state.pausedMs);
  }
  return Math.max(0, now - state.startTimeMs - state.pausedMs);
}

function getRemainingMs(now) {
  return state.durationMs - getElapsedMs(now);
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('state', state);
  }
  if (promptWindow && !promptWindow.isDestroyed()) {
    promptWindow.webContents.send('state', state);
  }
  updateTrayMenu();
}

function startTimer() {
  if (state.status === 'running') return;
  if (state.status === 'paused') {
    resumeTimer(false);
    return;
  }
  state.startTimeMs = Date.now();
  state.pausedMs = 0;
  state.pauseStartMs = null;
  state.pauseReason = null;
  state.status = 'running';
  saveState();
  broadcastState();
}

function pauseTimer(reason) {
  if (state.status !== 'running') return;
  state.status = 'paused';
  state.pauseStartMs = Date.now();
  state.pauseReason = reason || 'manual';
  saveState();
  broadcastState();
}

function resumeTimer(fromSystem) {
  if (state.status !== 'paused') return;
  if (fromSystem && state.pauseReason !== 'system') return;
  const now = Date.now();
  state.pausedMs += now - (state.pauseStartMs || now);
  state.pauseStartMs = null;
  state.pauseReason = null;
  state.status = 'running';
  saveState();
  broadcastState();
}

function resetTimer() {
  state.startTimeMs = null;
  state.pausedMs = 0;
  state.pauseStartMs = null;
  state.pauseReason = null;
  state.status = 'idle';
  saveState();
  broadcastState();
}

function setDuration(ms) {
  state.durationMs = ms;
  resetTimer();
}

function checkFinish() {
  if (state.status !== 'running') return;
  if (getRemainingMs(Date.now()) <= 0) {
    state.status = 'finished';
    state.pauseStartMs = null;
    state.pauseReason = null;
    saveState();
    broadcastState();
  }
}

function formatRemaining(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function getStatusLabel() {
  if (state.status === 'idle') return 'Status: idle';
  if (state.status === 'finished') return 'Status: finished';
  const remaining = formatRemaining(getRemainingMs(Date.now()));
  if (state.status === 'paused') return `Status: paused (${remaining} left)`;
  return `Status: running (${remaining} left)`;
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    { label: getStatusLabel(), enabled: false },
    { type: 'separator' },
    { label: 'Start', click: () => startTimer() },
    { label: 'Pause', click: () => pauseTimer('manual') },
    { label: 'Reset', click: () => resetTimer() },
    { type: 'separator' },
    { label: 'Open Control Panel', click: () => openControlPanel() },
    {
      label: 'Set Duration',
      submenu: [
        { label: '4 hours', click: () => setDuration(4 * 60 * 60 * 1000) },
        { label: '6 hours', click: () => setDuration(6 * 60 * 60 * 1000) },
        { label: '8 hours', click: () => setDuration(8 * 60 * 60 * 1000) },
        { label: '12 hours', click: () => setDuration(12 * 60 * 60 * 1000) },
      ],
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

function getPrimaryBounds() {
  const display = screen.getPrimaryDisplay();
  return { bounds: display.bounds, workArea: display.workArea };
}

function computeWindowBounds() {
  const { bounds, workArea } = getPrimaryBounds();
  const width = bounds.width;
  const height = BAR_HEIGHT;

  let x = bounds.x;
  let y = workArea.y + workArea.height - BAR_HEIGHT;

  if (DEBUG_CENTER) {
    x = bounds.x + Math.round((bounds.width - width) / 2);
    y = bounds.y + Math.round((bounds.height - height) / 2);
    return { x, y, width, height };
  }

  if (workArea.y > bounds.y) {
    // Taskbar at top
    y = workArea.y;
  } else if (workArea.height < bounds.height) {
    // Taskbar at bottom
    y = workArea.y + workArea.height - BAR_HEIGHT;
  } else if (workArea.x > bounds.x || workArea.width < bounds.width) {
    // Taskbar on left/right, stick to top edge
    y = bounds.y;
  }

  return { x, y, width, height };
}

function createWindow() {
  const { x, y, width, height } = computeWindowBounds();

  mainWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setIgnoreMouseEvents(true, { forward: true });
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setFullScreenable(false);

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.showInactive();
    broadcastState();
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
      <rect x="0" y="0" width="16" height="16" fill="#1f1f1f" />
      <rect x="1" y="6" width="14" height="4" fill="#ff8c00" />
    </svg>`;
    icon = nativeImage.createFromDataURL(`data:image/svg+xml;utf8,${encodeURIComponent(fallbackSvg)}`);
  }

  tray = new Tray(icon);
  tray.setToolTip('Restline');
  tray.on('click', () => openControlPanel());

  updateTrayMenu();
}

function openControlPanel(prewarmHidden = false) {
  if (promptWindow && !promptWindow.isDestroyed()) {
    if (prewarmHidden) return;
    promptWindow.show();
    promptWindow.focus();
    return;
  }

  promptWindow = new BrowserWindow({
    width: 448,
    height: 318,
    resizable: false,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'prompt_preload.js'),
    },
  });

  promptWindow.loadFile(path.join(__dirname, 'prompt.html'));
  promptWindow.once('ready-to-show', () => {
    if (prewarmHidden) {
      broadcastState();
      return;
    }
    promptWindow.show();
    broadcastState();
  });
  promptWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    promptWindow.hide();
  });
}

function attachSystemEvents() {
  powerMonitor.on('lock-screen', () => pauseTimer('system'));
  powerMonitor.on('unlock-screen', () => resumeTimer(true));
  powerMonitor.on('suspend', () => pauseTimer('system'));
  powerMonitor.on('resume', () => resumeTimer(true));
}

function attachDisplayEvents() {
  const updateBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const { x, y, width, height } = computeWindowBounds();
    mainWindow.setBounds({ x, y, width, height });
  };

  screen.on('display-metrics-changed', updateBounds);
  screen.on('display-added', updateBounds);
  screen.on('display-removed', updateBounds);
}

ipcMain.handle('get-state', () => ({ ...state }));
ipcMain.on('control-set-minutes', (_event, minutesInput, shouldStart) => {
  const minutes = Number(minutesInput);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    if (promptWindow && !promptWindow.isDestroyed()) {
      promptWindow.webContents.send('prompt-error', 'Enter a positive number of minutes.');
    }
    return;
  }

  setDuration(Math.round(minutes) * 60 * 1000);
  if (shouldStart) {
    startTimer();
  }
});
ipcMain.on('control-start', () => startTimer());
ipcMain.on('control-pause', () => pauseTimer('manual'));
ipcMain.on('control-reset', () => resetTimer());
ipcMain.on('control-close', () => {
  if (promptWindow && !promptWindow.isDestroyed()) {
    promptWindow.close();
  }
});

app.whenReady().then(() => {
  loadState();
  createWindow();
  createTray();
  // Pre-create hidden control panel for instant tray-click open.
  openControlPanel(true);
  attachSystemEvents();
  attachDisplayEvents();

  tickTimer = setInterval(() => {
    checkFinish();
  }, TICK_MS);
});

app.on('window-all-closed', (event) => {
  event.preventDefault();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (tickTimer) clearInterval(tickTimer);
  saveState();
});
