'use strict';

const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_POPUP = 0x80000000;
// WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
const REMOVE_STYLE = 0x00cf0000;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const WS_EX_NOACTIVATE = 0x08000000;
// SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
const SWP_REFRESH_FLAGS = 0x0020 | 0x0002 | 0x0001 | 0x0004 | 0x0010;

/**
 * Strip Windows caption/border/frame styles from a transparent frameless Electron window
 * without disabling DWM non-client rendering (DWMNCRP_DISABLED causes Windows to fall back
 * to the classic GDI caption bar on focus/passthrough/menu transitions).
 *
 * @returns {boolean} true if any Win32 style or DWM attribute was applied
 */
function applyWin32FramelessStyle(win32Api, targetWin, forceDwm = false) {
  if (!win32Api || !targetWin || targetWin.isDestroyed()) return false;
  try {
    const hwndBuf = targetWin.getNativeWindowHandle();
    const hwnd =
      hwndBuf.length === 8 ? hwndBuf.readBigUInt64LE(0) : BigInt(hwndBuf.readUInt32LE(0));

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
      // DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_DONOTROUND (1)
      win32Api.DwmSetWindowAttribute(hwnd, 33, [1], 4);
      // DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE (0xFFFFFFFE)
      win32Api.DwmSetWindowAttribute(hwnd, 34, [0xfffffffe], 4);
      win32Api.SetWindowPos(hwnd, 0n, 0, 0, 0, 0, SWP_REFRESH_FLAGS);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

module.exports = {
  applyWin32FramelessStyle,
};
