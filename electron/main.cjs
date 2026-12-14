'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  nativeImage,
  screen,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {
  computeChatDockBounds,
  getDefaultBounds,
  scaleBoundsFromBottomCenter,
  scaleBoundsFromTopLeft,
  validateBoundsOnDisplays,
} = require('./petBounds.cjs');
const {
  createPlatformInput,
  resolveLockedPassthroughState,
  shouldForwardLockedMouseEvents,
} = require('./petInput.cjs');
const { createSettingsStore } = require('./settingsStore.cjs');
const { createSidecarManager } = require('./sidecarManager.cjs');
const { createLocalServer } = require('./localServer.cjs');
const { launchUrlInFirefox } = require('./firefoxLauncher.cjs');

const PREFERRED_SERVER_PORT = Number(process.env.GEMINI_PET_PORT || 18995);
const CHAT_WIN_SIZE = { width: 340, height: 470 };

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

const platformInput = createPlatformInput();
const win32Api = platformInput.win32Api;
const lockedForwardFallback = shouldForwardLockedMouseEvents({
  platform: process.platform,
  hasNativeControlPolling: platformInput.hasControlPolling,
});

let petWin = null;
let chatWin = null;
let tray = null;
let settingsStore = null;
let sidecarManager = null;
let localServer = null;
let serverInfo = { port: 0, origin: '' };

let cursorTimer = null;
let gestureTimer = null;
let saveBoundsTimer = null;
let isQuitting = false;
let cleanupPromise = null;
let cleanupFinished = false;

let currentPassthrough = true;
let currentForward = true;
let lastCtrlUnlockArmed = false;
let dragState = null;
let resizeState = null;

const runtimeState = {
  visible: true,
  chatOpen: false,
  clickThroughLocked: false,
  settings: null,
  agentState: {
    state: 'idle',
    expression: 'default',
    source: null,
    bubbleText: '',
    updatedAt: null,
    ttlSec: 0,
  },
  sidecarStatus: {
    status: 'starting',
    ready: false,
    cookie_source: null,
    error_code: 'starting',
    error: '本機 Gemini 服務啟動中…',
    model: 'gemini-web-default',
  },
};

/**
 * Strip Windows 11 DWM non-client caption bar / border / rounded-corner artifacts
 * on transparent frameless Electron windows (forces WS_POPUP + DWMNCRP_DISABLED).
 */
function applyWin32FramelessFix(targetWin, forceDwm = false) {
  if (!win32Api || !targetWin || targetWin.isDestroyed()) return;
  try {
    const hwndBuf = targetWin.getNativeWindowHandle();
    const hwnd =
      hwndBuf.length === 8 ? hwndBuf.readBigUInt64LE(0) : BigInt(hwndBuf.readUInt32LE(0));

    const GWL_STYLE = -16;
    const GWL_EXSTYLE = -20;
    const WS_POPUP = 0x80000000;
    const REMOVE_STYLE = 0x00cf0000;
    const WS_EX_TOOLWINDOW = 0x00000080;
    const WS_EX_APPWINDOW = 0x00040000;
    const WS_EX_NOACTIVATE = 0x08000000;

    const curStyle = win32Api.GetWindowLongW(hwnd, GWL_STYLE) >>> 0;
    const desiredStyle = ((curStyle & ~REMOVE_STYLE) | WS_POPUP) >>> 0;
    let styleChanged = false;
    if (curStyle !== desiredStyle) {
      win32Api.SetWindowLongW(hwnd, GWL_STYLE, desiredStyle | 0);
      styleChanged = true;
    }

    const curEx = win32Api.GetWindowLongW(hwnd, GWL_EXSTYLE) >>> 0;
    const desiredEx = ((curEx & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) >>> 0;
    if (curEx !== desiredEx) {
      win32Api.SetWindowLongW(hwnd, GWL_EXSTYLE, desiredEx | 0);
      styleChanged = true;
    }

    if (forceDwm || styleChanged) {
      win32Api.DwmSetWindowAttribute(hwnd, 2, [1], 4);
      win32Api.DwmSetWindowAttribute(hwnd, 33, [1], 4);
      win32Api.DwmSetWindowAttribute(hwnd, 34, [0xfffffffe], 4);
      win32Api.SetWindowPos(
        hwnd,
        0n,
        0,
        0,
        0,
        0,
        0x0020 | 0x0002 | 0x0001 | 0x0004 | 0x0010
      );
    }
  } catch {
    // Ignore on unsupported platforms
  }
}

function getBoundsFilePath() {
  return path.join(app.getPath('userData'), 'pet-bounds.json');
}

function getAllWorkAreas() {
  return screen.getAllDisplays().map((d) => d.workArea);
}

function loadValidatedBounds() {
  const primaryArea = screen.getPrimaryDisplay().workArea;
  try {
    const raw = fs.readFileSync(getBoundsFilePath(), 'utf8');
    return validateBoundsOnDisplays(JSON.parse(raw), getAllWorkAreas(), primaryArea);
  } catch {
    return getDefaultBounds(primaryArea);
  }
}

function flushSaveBoundsNow() {
  if (!petWin || petWin.isDestroyed()) return;
  try {
    const b = petWin.getBounds();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getBoundsFilePath(), JSON.stringify(b), 'utf8');
  } catch {
    // Ignore persistence failure
  }
}

function scheduleSaveBounds() {
  if (!petWin || petWin.isDestroyed()) return;
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    flushSaveBoundsNow();
  }, 300);
}

function applyWindowShape(targetWin, boundsOverride) {
  if (!targetWin || targetWin.isDestroyed()) return;
  try {
    const b = boundsOverride || targetWin.getBounds();
    targetWin.setShape([{ x: 0, y: 0, width: b.width, height: b.height }]);
  } catch {
    // Ignore where unsupported
  }
}

function sendToPet(channel, payload) {
  if (!petWin || petWin.isDestroyed() || petWin.webContents.isDestroyed()) return;
  petWin.webContents.send(channel, payload);
}

function sendToChat(channel, payload) {
  if (!chatWin || chatWin.isDestroyed() || chatWin.webContents.isDestroyed()) return;
  chatWin.webContents.send(channel, payload);
}

function emitPetEvent(ev) {
  sendToPet('pet:event', ev);
  if (ev && ev.type === 'chat:status' && ev.status) {
    runtimeState.sidecarStatus = ev.status;
    sendToChat('companion:status-changed', ev.status);
  }
  if (ev && ev.type === 'agent:state' && ev.agent) {
    runtimeState.agentState = ev.agent;
    sendToChat('companion:agent-state-changed', ev.agent);
  }
}

function applyOpenAtLoginSetting(openAtLogin) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(openAtLogin),
      path: process.execPath,
    });
  } catch {
    // Ignore restricted environments
  }
}

function updateSettings(patch) {
  const next = settingsStore.save(patch);
  runtimeState.settings = next;
  if (patch && typeof patch.openAtLogin === 'boolean') {
    applyOpenAtLoginSetting(next.openAtLogin);
  }
  sendToChat('companion:settings-changed', next);
  emitPetEvent({ type: 'settings:changed', settings: next });
  rebuildTrayMenu();
  return next;
}

function dockChatWindow() {
  if (!petWin || petWin.isDestroyed() || !chatWin || chatWin.isDestroyed()) return;
  const petBounds = petWin.getBounds();
  const docked = computeChatDockBounds(
    petBounds,
    CHAT_WIN_SIZE,
    getAllWorkAreas(),
    screen.getPrimaryDisplay().workArea
  );
  chatWin.setBounds(
    {
      x: docked.x,
      y: docked.y,
      width: docked.width,
      height: docked.height,
    },
    false
  );
}

function setChatVisible(open) {
  if (!chatWin || chatWin.isDestroyed()) return;
  const next = Boolean(open);
  runtimeState.chatOpen = next;
  if (next) {
    dockChatWindow();
    chatWin.show();
    chatWin.focus();
    chatWin.setAlwaysOnTop(true, 'floating');
  } else {
    chatWin.hide();
  }
  rebuildTrayMenu();
}

function stopGestureLoop(shouldSave = false) {
  if (gestureTimer) {
    clearInterval(gestureTimer);
    gestureTimer = null;
  }
  const hadGesture = Boolean(dragState || resizeState);
  dragState = null;
  resizeState = null;
  if (shouldSave && hadGesture) {
    scheduleSaveBounds();
  }
}

function stepDragNow() {
  if (!petWin || petWin.isDestroyed() || !dragState) return;
  if (platformInput.hasLeftMousePolling && !platformInput.isLeftMousePressed()) {
    stopGestureLoop(true);
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  if (cursor.x === dragState.lastCursorX && cursor.y === dragState.lastCursorY) return;
  dragState.lastCursorX = cursor.x;
  dragState.lastCursorY = cursor.y;
  const dx = cursor.x - dragState.startCursorX;
  const dy = cursor.y - dragState.startCursorY;
  petWin.setBounds(
    {
      x: Math.round(dragState.startWinX + dx),
      y: Math.round(dragState.startWinY + dy),
      width: dragState.startWidth,
      height: dragState.startHeight,
    },
    false
  );
  if (runtimeState.chatOpen) {
    dockChatWindow();
  }
}

function stepResizeNow() {
  if (!petWin || petWin.isDestroyed() || !resizeState) return;
  if (platformInput.hasLeftMousePolling && !platformInput.isLeftMousePressed()) {
    stopGestureLoop(true);
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  if (cursor.x === resizeState.lastCursorX && cursor.y === resizeState.lastCursorY) return;
  resizeState.lastCursorX = cursor.x;
  resizeState.lastCursorY = cursor.y;
  const dx = cursor.x - resizeState.startCursorX;
  const dy = cursor.y - resizeState.startCursorY;
  const deltaWidth = Math.abs(dx) >= Math.abs(dy) ? dx : dy * (340 / 460);
  const next = scaleBoundsFromTopLeft(
    resizeState.startBounds,
    resizeState.startBounds.width + deltaWidth
  );
  petWin.setBounds(next, false);
  applyWindowShape(petWin, next);
  if (runtimeState.chatOpen) {
    dockChatWindow();
  }
}

function setWindowIgnoreMouseEvents(passthrough, forward) {
  if (!petWin || petWin.isDestroyed()) return;
  if (passthrough === currentPassthrough && forward === currentForward) return;
  currentPassthrough = passthrough;
  currentForward = forward;
  if (passthrough) {
    if (forward) {
      petWin.setIgnoreMouseEvents(true, { forward: true });
    } else {
      petWin.setIgnoreMouseEvents(true);
    }
  } else {
    petWin.setIgnoreMouseEvents(false);
  }
}

function applyPassthrough(passthrough, rendererCtrlArmed = false) {
  if (!petWin || petWin.isDestroyed()) return;
  const next = resolveLockedPassthroughState({
    clickThroughLocked: runtimeState.clickThroughLocked,
    hasNativeControlPolling: platformInput.hasControlPolling,
    nativeCtrlArmed: lastCtrlUnlockArmed,
    rendererCtrlArmed,
    allowForwardFallback: lockedForwardFallback,
    requestedPassthrough: passthrough,
  });
  setWindowIgnoreMouseEvents(next.passthrough, next.forward);
}

function setClickThroughLocked(locked) {
  const next = Boolean(locked);
  runtimeState.clickThroughLocked = next;
  if (next) {
    stopGestureLoop(false);
    lastCtrlUnlockArmed = false;
  }
  if (petWin && !petWin.isDestroyed()) {
    const forward = next ? lockedForwardFallback : true;
    currentPassthrough = true;
    currentForward = forward;
    if (forward) {
      petWin.setIgnoreMouseEvents(true, { forward: true });
    } else {
      petWin.setIgnoreMouseEvents(true);
    }
  }
  rebuildTrayMenu();
  sendToPet('pet:main-action', { type: 'lock-changed', locked: next });
}

function setPetVisible(visible) {
  if (!petWin || petWin.isDestroyed()) return;
  const next = Boolean(visible);
  runtimeState.visible = next;
  if (next) {
    applyWin32FramelessFix(petWin, true);
    applyWindowShape(petWin);
    petWin.showInactive();
    petWin.setAlwaysOnTop(true, 'screen-saver');
    applyWin32FramelessFix(petWin, false);
    startCursorPolling();
  } else {
    stopGestureLoop(false);
    lastCtrlUnlockArmed = false;
    if (runtimeState.clickThroughLocked) {
      setWindowIgnoreMouseEvents(true, lockedForwardFallback);
    }
    petWin.hide();
    stopCursorPolling();
  }
  rebuildTrayMenu();
  sendToPet('pet:main-action', { type: 'visibility-changed', visible: next });
}

function resetWindowBounds() {
  if (!petWin || petWin.isDestroyed()) return;
  stopGestureLoop(false);
  const def = getDefaultBounds(screen.getPrimaryDisplay().workArea);
  petWin.setBounds(def, false);
  applyWindowShape(petWin, def);
  if (runtimeState.chatOpen) {
    dockChatWindow();
  }
  scheduleSaveBounds();
}

function startCursorPolling() {
  if (cursorTimer) return;
  cursorTimer = setInterval(() => {
    if (!petWin || petWin.isDestroyed() || !petWin.isVisible() || petWin.webContents.isDestroyed()) {
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const bounds = petWin.getBounds();
    const display = screen.getDisplayNearestPoint(cursor);
    const radius = Math.max(display.bounds.width * 0.42, 480);

    const centerX = bounds.x + bounds.width * 0.5;
    const centerY = bounds.y + bounds.height * 0.42;
    const nx = Math.max(-1, Math.min(1, (cursor.x - centerX) / radius));
    const ny = Math.max(-1, Math.min(1, -(cursor.y - centerY) / (radius * 0.78)));

    const localX = cursor.x - bounds.x;
    const localY = cursor.y - bounds.y;
    const insideBounds =
      localX >= 0 && localY >= 0 && localX < bounds.width && localY < bounds.height;

    let ctrlPressed = false;
    if (platformInput.hasControlPolling) {
      ctrlPressed = insideBounds && platformInput.isControlPressed();
      const ctrlUnlockArmed = runtimeState.clickThroughLocked && ctrlPressed;
      if (lastCtrlUnlockArmed && !ctrlUnlockArmed && runtimeState.clickThroughLocked) {
        setWindowIgnoreMouseEvents(true, lockedForwardFallback);
      }
      lastCtrlUnlockArmed = ctrlUnlockArmed;
    } else if (!insideBounds && runtimeState.clickThroughLocked) {
      setWindowIgnoreMouseEvents(true, lockedForwardFallback);
    }

    sendToPet('pet:cursor-tick', {
      normalized: { x: nx, y: ny },
      local: { x: localX, y: localY, insideBounds },
      ctrlPressed,
      ctrlPollingAvailable: platformInput.hasControlPolling,
      leftMousePressed: platformInput.hasLeftMousePolling
        ? platformInput.isLeftMousePressed()
        : undefined,
      leftMousePollingAvailable: platformInput.hasLeftMousePolling,
    });
  }, 33);
}

function stopCursorPolling() {
  if (!cursorTimer) return;
  clearInterval(cursorTimer);
  cursorTimer = null;
}

async function runCleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    try { stopGestureLoop(false); } catch {}
    try { stopCursorPolling(); } catch {}
    try { flushSaveBoundsNow(); } catch {}
    try { platformInput?.dispose(); } catch {}
    try {
      if (tray) {
        tray.destroy();
        tray = null;
      }
    } catch {}
    if (sidecarManager) {
      try { await sidecarManager.stop(); } catch {}
    }
    if (localServer) {
      try { await localServer.stop(); } catch {}
    }
    cleanupFinished = true;
  })();
  return cleanupPromise;
}

function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  sendToPet('pet:main-action', { type: 'before-quit' });
  void runCleanup().finally(() => {
    try { if (chatWin && !chatWin.isDestroyed()) chatWin.destroy(); } catch {}
    try { if (petWin && !petWin.isDestroyed()) petWin.destroy(); } catch {}
    app.exit(0);
  });
}

function buildMenu() {
  const s = runtimeState.settings || { openAtLogin: false, ttsEnabled: false };
  return Menu.buildFromTemplate([
    {
      label: runtimeState.chatOpen ? '收合對話視窗' : '開啟 Gemini 對話視窗',
      click: () => setChatVisible(!runtimeState.chatOpen),
    },
    {
      label: runtimeState.visible ? '隱藏桌寵' : '顯示桌寵',
      click: () => setPetVisible(!runtimeState.visible),
    },
    { type: 'separator' },
    {
      label: '語音朗讀回覆',
      type: 'checkbox',
      checked: Boolean(s.ttsEnabled),
      click: () => updateSettings({ ttsEnabled: !s.ttsEnabled }),
    },
    {
      label: '視線模式',
      submenu: [
        {
          label: '自主為主（推薦）',
          type: 'radio',
          checked: (s.gazeMode || 'auto') === 'auto',
          click: () => updateSettings({ gazeMode: 'auto' }),
        },
        {
          label: '持續跟隨滑鼠',
          type: 'radio',
          checked: s.gazeMode === 'cursor',
          click: () => updateSettings({ gazeMode: 'cursor' }),
        },
        {
          label: '純自主不追鼠',
          type: 'radio',
          checked: s.gazeMode === 'autonomous',
          click: () => updateSettings({ gazeMode: 'autonomous' }),
        },
      ],
    },
    {
      label: '閒置日常動作（喝奶茶／滑手機／打瞌睡）',
      type: 'checkbox',
      checked: s.idleRoutinesEnabled !== false,
      click: () => updateSettings({ idleRoutinesEnabled: s.idleRoutinesEnabled === false }),
    },
    { type: 'separator' },
    {
      label: '滑鼠穿透 (Ctrl + 左鍵)',
      type: 'checkbox',
      checked: Boolean(runtimeState.clickThroughLocked),
      click: () => setClickThroughLocked(!runtimeState.clickThroughLocked),
    },
    {
      label: '開機自動啟動',
      type: 'checkbox',
      checked: Boolean(s.openAtLogin),
      click: () => updateSettings({ openAtLogin: !s.openAtLogin }),
    },
    { type: 'separator' },
    {
      label: '重新偵測 Firefox Gemini 登入',
      click: async () => {
        if (!sidecarManager) return;
        const st = await sidecarManager.reloadCookies();
        emitPetEvent({ type: 'chat:status', status: st });
      },
    },
    {
      label: '重置位置與大小',
      click: () => resetWindowBounds(),
    },
    { type: 'separator' },
    {
      label: '結束 Gemini Pet',
      click: () => gracefulQuit(),
    },
  ]);
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildMenu());
}

function resolveTrayIconPath() {
  const candidates = [
    path.join(app.getAppPath(), 'dist', 'tray-icon.png'),
    path.join(app.getAppPath(), 'public', 'tray-icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function setupTray() {
  const icon = nativeImage.createFromPath(resolveTrayIconPath());
  tray = new Tray(icon);
  tray.setToolTip('Gemini Pet · 桌面小夥伴');
  rebuildTrayMenu();
  tray.on('click', () => {
    if (!runtimeState.visible) {
      setPetVisible(true);
    } else {
      setChatVisible(!runtimeState.chatOpen);
    }
  });
}

function resolveIntegrationsDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'integrations');
  }
  return path.resolve(__dirname, '..', 'integrations');
}

function resolveSidecarSpec() {
  if (app.isPackaged) {
    return {
      command: path.join(process.resourcesPath, 'sidecar', 'gemini-sidecar.exe'),
      baseArgs: [],
      cwd: path.join(process.resourcesPath, 'sidecar'),
    };
  }
  const packagedExe = path.join(__dirname, '..', 'sidecar', 'dist', 'gemini-sidecar', 'gemini-sidecar.exe');
  if (process.env.USE_PACKAGED_SIDECAR === '1' && fs.existsSync(packagedExe)) {
    return {
      command: packagedExe,
      baseArgs: [],
      cwd: path.dirname(packagedExe),
    };
  }
  const projectRoot = path.resolve(__dirname, '..');
  return {
    command: path.join(projectRoot, 'sidecar', '.venv', 'Scripts', 'python.exe'),
    baseArgs: [path.join(projectRoot, 'sidecar', 'run_sidecar.py')],
    cwd: projectRoot,
  };
}

function setupIpc() {
  ipcMain.on('pet:set-passthrough', (_event, passthrough, ctrlUnlockArmed) => {
    applyPassthrough(Boolean(passthrough), Boolean(ctrlUnlockArmed));
  });

  ipcMain.on('pet:drag-start', () => {
    if (!petWin || petWin.isDestroyed() || runtimeState.clickThroughLocked) return;
    stopGestureLoop(false);
    const cursor = screen.getCursorScreenPoint();
    const b = petWin.getBounds();
    dragState = {
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      lastCursorX: cursor.x,
      lastCursorY: cursor.y,
      startWinX: b.x,
      startWinY: b.y,
      startWidth: b.width,
      startHeight: b.height,
    };
    gestureTimer = setInterval(stepDragNow, 8);
  });

  ipcMain.on('pet:drag-move', () => stepDragNow());
  ipcMain.on('pet:drag-end', () => stopGestureLoop(true));

  ipcMain.on('pet:wheel-zoom', (_event, deltaY) => {
    if (!petWin || petWin.isDestroyed() || runtimeState.clickThroughLocked) return;
    const factor = deltaY < 0 ? 1.07 : 0.93;
    const next = scaleBoundsFromBottomCenter(petWin.getBounds(), factor);
    petWin.setBounds(next, false);
    applyWindowShape(petWin, next);
    if (runtimeState.chatOpen) dockChatWindow();
    scheduleSaveBounds();
  });

  ipcMain.on('pet:resize-start', () => {
    if (!petWin || petWin.isDestroyed() || runtimeState.clickThroughLocked) return;
    stopGestureLoop(false);
    const cursor = screen.getCursorScreenPoint();
    resizeState = {
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      lastCursorX: cursor.x,
      lastCursorY: cursor.y,
      startBounds: petWin.getBounds(),
    };
    gestureTimer = setInterval(stepResizeNow, 8);
  });

  ipcMain.on('pet:resize-move', () => stepResizeNow());
  ipcMain.on('pet:resize-end', () => stopGestureLoop(true));
  ipcMain.on('pet:reset-bounds', () => resetWindowBounds());
  ipcMain.on('pet:set-visible', (_event, v) => setPetVisible(Boolean(v)));
  ipcMain.on('pet:set-locked', (_event, l) => setClickThroughLocked(Boolean(l)));
  ipcMain.on('pet:show-context-menu', () => {
    if (!petWin || petWin.isDestroyed()) return;
    buildMenu().popup({ window: petWin });
  });
  ipcMain.on('pet:toggle-chat', () => setChatVisible(!runtimeState.chatOpen));
  ipcMain.on('pet:open-chat', () => setChatVisible(true));
  ipcMain.on('pet:close', () => gracefulQuit());
  ipcMain.on('chat:close', () => setChatVisible(false));

  ipcMain.handle('companion:get-server-info', () => ({
    ...serverInfo,
    integrationsDir: resolveIntegrationsDir(),
    isPackaged: app.isPackaged,
  }));
  ipcMain.handle('companion:get-agent-state', () =>
    localServer ? localServer.getAgentState() : runtimeState.agentState
  );
  ipcMain.handle('companion:open-integrations-folder', async () => {
    const dir = resolveIntegrationsDir();
    if (!fs.existsSync(dir)) return false;
    const errMsg = await shell.openPath(dir);
    return !errMsg;
  });
  ipcMain.handle('companion:get-settings', () => runtimeState.settings || settingsStore.load());
  ipcMain.handle('companion:update-settings', (_event, patch) => updateSettings(patch));
  ipcMain.handle('companion:get-chat-status', async () => {
    if (!sidecarManager) return runtimeState.sidecarStatus;
    const st = await sidecarManager.getStatus();
    runtimeState.sidecarStatus = st;
    return st;
  });
  ipcMain.handle('companion:reload-cookies', async () => {
    if (!sidecarManager) return runtimeState.sidecarStatus;
    const st = await sidecarManager.reloadCookies();
    emitPetEvent({ type: 'chat:status', status: st });
    return st;
  });
  ipcMain.handle('companion:send-chat', async (_event, message) => {
    const text = String(message || '').trim();
    if (!text || !sidecarManager) {
      return { ok: false, status: 400, data: { error: 'Empty message' } };
    }
    emitPetEvent({ type: 'chat:thinking', message: text });
    const res = await sidecarManager.sendChat(
      text,
      runtimeState.settings?.systemPrompt || ''
    );
    if (res.ok) {
      emitPetEvent({
        type: 'chat:reply',
        reply: res.data?.reply || '',
        emotion: res.data?.emotion || 'default',
        sessionTurns: res.data?.session_turns || 1,
      });
    } else if (res.status === 401) {
      emitPetEvent({ type: 'chat:auth-required', detail: res.data?.detail || '' });
    } else {
      emitPetEvent({ type: 'chat:error', detail: res.data?.detail || res.data?.error || 'Request failed' });
    }
    return res;
  });
  ipcMain.handle('companion:reset-chat', async () => {
    if (!sidecarManager) return { ok: true };
    return sidecarManager.resetChat();
  });
  ipcMain.handle('companion:preview-routine', (_event, rawActivity) => {
    const allowed = new Set(['milk_tea', 'phone', 'drowsy', 'nap', 'stretch_yawn', 'reset']);
    const activity = typeof rawActivity === 'string' && allowed.has(rawActivity) ? rawActivity : 'reset';
    emitPetEvent({ type: 'pet:preview-routine', activity });
    return true;
  });
  ipcMain.handle('companion:open-external', async (_event, rawUrl) => {
    try {
      const parsed = new URL(String(rawUrl || ''));
      if (parsed.protocol !== 'https:') return false;
      if (parsed.hostname === 'gemini.google.com' && launchUrlInFirefox(parsed.toString())) {
        return true;
      }
      await shell.openExternal(parsed.toString());
      return true;
    } catch {
      return false;
    }
  });
}

function createWindows(origin) {
  const initialBounds = loadValidatedBounds();
  Menu.setApplicationMenu(null);

  petWin = new BrowserWindow({
    show: false,
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    title: 'Gemini Pet',
    transparent: true,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    backgroundMaterial: 'none',
    autoHideMenuBar: true,
    focusable: false,
    alwaysOnTop: true,
    hasShadow: false,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  applyWin32FramelessFix(petWin, true);
  applyWindowShape(petWin, initialBounds);
  petWin.setAlwaysOnTop(true, 'screen-saver');
  petWin.setIgnoreMouseEvents(true, { forward: true });
  currentPassthrough = true;
  currentForward = true;

  petWin.once('ready-to-show', () => {
    if (!petWin || petWin.isDestroyed()) return;
    applyWin32FramelessFix(petWin, true);
    applyWindowShape(petWin);
    petWin.showInactive();
    petWin.setAlwaysOnTop(true, 'screen-saver');
    applyWin32FramelessFix(petWin, false);
    startCursorPolling();
  });

  petWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  petWin.on('moved', () => {
    scheduleSaveBounds();
    if (runtimeState.chatOpen) dockChatWindow();
  });
  petWin.on('resized', () => {
    scheduleSaveBounds();
    if (runtimeState.chatOpen) dockChatWindow();
  });
  petWin.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      gracefulQuit();
    }
  });
  petWin.on('closed', () => {
    stopGestureLoop(false);
    stopCursorPolling();
    petWin = null;
  });

  const chatBounds = computeChatDockBounds(
    initialBounds,
    CHAT_WIN_SIZE,
    getAllWorkAreas(),
    screen.getPrimaryDisplay().workArea
  );
  chatWin = new BrowserWindow({
    show: false,
    x: chatBounds.x,
    y: chatBounds.y,
    width: chatBounds.width,
    height: chatBounds.height,
    title: 'Gemini 對話',
    transparent: true,
    frame: false,
    roundedCorners: true,
    autoHideMenuBar: true,
    focusable: true,
    alwaysOnTop: true,
    hasShadow: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  chatWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  chatWin.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      setChatVisible(false);
    }
  });

  void petWin.loadURL(`${origin}/?view=pet`);
  void chatWin.loadURL(`${origin}/?view=chat`);
}

app.on('second-instance', () => {
  if (petWin && !petWin.isDestroyed()) {
    setPetVisible(true);
  }
  if (chatWin && !chatWin.isDestroyed()) {
    setChatVisible(true);
  }
});

app.whenReady().then(async () => {
  const userData = app.getPath('userData');
  settingsStore = createSettingsStore(path.join(userData, 'settings.json'));
  runtimeState.settings = settingsStore.load();
  applyOpenAtLoginSetting(runtimeState.settings.openAtLogin);

  const sidecarSpec = resolveSidecarSpec();
  sidecarManager = createSidecarManager({
    command: sidecarSpec.command,
    baseArgs: sidecarSpec.baseArgs,
    cwd: sidecarSpec.cwd,
    cacheDir: path.join(userData, 'cookie-cache'),
  });

  const distDir = path.join(app.getAppPath(), 'dist');
  localServer = createLocalServer({
    distDir,
    preferredPort: PREFERRED_SERVER_PORT,
    sidecarClient: sidecarManager,
    onPetEvent: emitPetEvent,
    getSystemPrompt: () => runtimeState.settings?.systemPrompt || '',
  });

  serverInfo = await localServer.start();
  const baseOrigin = process.env.PET_DEV_URL || serverInfo.origin;

  setupIpc();
  setupTray();
  createWindows(baseOrigin);

  // Non-blocking background sidecar startup; poll briefly if sidecar is still running async init
  void sidecarManager.start().then(async (st) => {
    emitPetEvent({ type: 'chat:status', status: st });
    if (st && st.error_code === 'starting') {
      for (let i = 0; i < 60 && !isQuitting; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const next = await sidecarManager.getStatus();
        emitPetEvent({ type: 'chat:status', status: next });
        if (!next || next.error_code !== 'starting') break;
      }
    }
  });
});

app.on('before-quit', (e) => {
  if (!cleanupFinished) {
    e.preventDefault();
    gracefulQuit();
  }
});

app.on('window-all-closed', () => {
  gracefulQuit();
});

process.on('SIGINT', () => {
  gracefulQuit();
});

process.on('SIGTERM', () => {
  gracefulQuit();
});
