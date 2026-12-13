# Assets & Media License / 角色美術與模型資產協議

Copyright (c) 2026 gfung123.

This repository uses a **Dual-Scope Licensing Model** separating **Source Code** from **Character Artwork, Model Assets, and App Icons**:

---

## 1. Character Artwork, Live2D Parts & Icons (`CC BY-NC-SA 4.0`)

All visual artwork, 50-layer PNG parts, portraits, app/tray icons, and character-specific rig configuration for **Gemini** are **excluded from GNU AGPL-3.0** and are licensed separately under:

**Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)**  
<https://creativecommons.org/licenses/by-nc-sa/4.0/>

**Character Design Credit / 角色設定來源：**
- Original character design by **[ZipZipPipe](https://space.bilibili.com/4168597)** (Bilibili: <https://space.bilibili.com/4168597>).

Covered paths:
- `public/characters/gemini/**` (`rig.json`, `avatar.png`, `parts/**`, `LICENSE.md`)
- `src/characters/gemini/pack.json`
- `build/icon.ico`, `public/tray-icon.png`

**Scope & Usage Rules / 授權範圍與使用規範：**
- **Allowed / 允許**：Personal use, desktop pet companionship, non-commercial research, local testing, non-commercial sharing, and non-commercial adaptations/derivatives with attribution — provided that modified or derivative works are distributed under the same **CC BY-NC-SA 4.0** license（個人使用、桌面陪伴、非商業研究、本地測試、保留署名的非商業分享，以及非商業改作與二次創作；改作後的衍生作品須以相同的 **CC BY-NC-SA 4.0** 條款分享）。
- **Not Allowed / 禁止**：Commercial products, paid SaaS/hosting, or merchandise sales without explicit written permission（未經書面授權，禁止用於商業產品、收費 SaaS 或周邊販售）。

---

## 2. Source Code (`GNU AGPL-3.0`)

All source code (`src/`, `electron/`, `sidecar/`, `scripts/`, `config/`, `tests/`) is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [`LICENSE`](./LICENSE) for the full text.

The WebGL2 2.5D rendering engine, Physics3 simulation, AIUEO viseme lip-sync, and Win32 frameless desktop pet foundation are derived from **[Misakago/langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio)** (GNU AGPL-3.0).
