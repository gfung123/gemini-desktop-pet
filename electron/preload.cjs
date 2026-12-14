'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('standalonePetAPI', {
  setMousePassthrough(passthrough, ctrlUnlockArmed) {
    ipcRenderer.send('pet:set-passthrough', Boolean(passthrough), Boolean(ctrlUnlockArmed));
  },
  startDrag() {
    ipcRenderer.send('pet:drag-start');
  },
  dragMove() {
    ipcRenderer.send('pet:drag-move');
  },
  endDrag() {
    ipcRenderer.send('pet:drag-end');
  },
  wheelZoom(deltaY) {
    ipcRenderer.send('pet:wheel-zoom', Number(deltaY) || 0);
  },
  startResize() {
    ipcRenderer.send('pet:resize-start');
  },
  resizeMove() {
    ipcRenderer.send('pet:resize-move');
  },
  endResize() {
    ipcRenderer.send('pet:resize-end');
  },
  resetBounds() {
    ipcRenderer.send('pet:reset-bounds');
  },
  setVisible(visible) {
    ipcRenderer.send('pet:set-visible', Boolean(visible));
  },
  setClickThroughLocked(locked) {
    ipcRenderer.send('pet:set-locked', Boolean(locked));
  },
  showContextMenu() {
    ipcRenderer.send('pet:show-context-menu');
  },
  toggleChat() {
    ipcRenderer.send('pet:toggle-chat');
  },
  openChat() {
    ipcRenderer.send('pet:open-chat');
  },
  closePet() {
    ipcRenderer.send('pet:close');
  },
  getSettings() {
    return ipcRenderer.invoke('companion:get-settings');
  },
  onCursorTick(cb) {
    return subscribe('pet:cursor-tick', cb);
  },
  onMainAction(cb) {
    return subscribe('pet:main-action', cb);
  },
  onPetEvent(cb) {
    return subscribe('pet:event', cb);
  },
});

contextBridge.exposeInMainWorld('companionAPI', {
  closeChat() {
    ipcRenderer.send('chat:close');
  },
  getServerInfo() {
    return ipcRenderer.invoke('companion:get-server-info');
  },
  getAgentState() {
    return ipcRenderer.invoke('companion:get-agent-state');
  },
  openIntegrationsFolder() {
    return ipcRenderer.invoke('companion:open-integrations-folder');
  },
  getSettings() {
    return ipcRenderer.invoke('companion:get-settings');
  },
  updateSettings(patch) {
    return ipcRenderer.invoke('companion:update-settings', patch);
  },
  getChatStatus() {
    return ipcRenderer.invoke('companion:get-chat-status');
  },
  reloadCookies() {
    return ipcRenderer.invoke('companion:reload-cookies');
  },
  sendChat(message) {
    return ipcRenderer.invoke('companion:send-chat', String(message || ''));
  },
  resetChat() {
    return ipcRenderer.invoke('companion:reset-chat');
  },
  previewRoutine(activity) {
    return ipcRenderer.invoke('companion:preview-routine', String(activity || 'reset'));
  },
  openExternalUrl(url) {
    return ipcRenderer.invoke('companion:open-external', String(url || ''));
  },
  onStatusChanged(cb) {
    return subscribe('companion:status-changed', cb);
  },
  onSettingsChanged(cb) {
    return subscribe('companion:settings-changed', cb);
  },
  onAgentStateChanged(cb) {
    return subscribe('companion:agent-state-changed', cb);
  },
});
