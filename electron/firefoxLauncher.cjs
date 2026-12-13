'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function resolveFirefoxExecutable(opts = {}) {
  const env = opts.env || process.env;
  const exists = opts.existsSync || fs.existsSync;
  const candidates = [];

  const programFiles = env.PROGRAMFILES || env.ProgramFiles;
  const programFilesX86 = env['PROGRAMFILES(X86)'] || env['ProgramFiles(x86)'];
  const localAppData = env.LOCALAPPDATA;

  if (programFiles) {
    candidates.push(path.win32.join(programFiles, 'Mozilla Firefox', 'firefox.exe'));
  }
  if (programFilesX86) {
    candidates.push(path.win32.join(programFilesX86, 'Mozilla Firefox', 'firefox.exe'));
  }
  if (localAppData) {
    candidates.push(path.win32.join(localAppData, 'Mozilla Firefox', 'firefox.exe'));
    candidates.push(path.win32.join(localAppData, 'Microsoft', 'WindowsApps', 'firefox.exe'));
  }

  for (const candidate of candidates) {
    try {
      if (exists(candidate)) {
        return candidate;
      }
    } catch {
      // ignore unreadable path
    }
  }
  return null;
}

function launchUrlInFirefox(url, opts = {}) {
  if (process.platform !== 'win32') return false;
  const exe = resolveFirefoxExecutable(opts);
  if (!exe) return false;
  try {
    const child = spawn(exe, [url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  resolveFirefoxExecutable,
  launchUrlInFirefox,
};
