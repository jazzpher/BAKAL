# BAKAL // Browser FPS

**Tunog bakal. Walang kakampi.**

![BAKAL menu](docs/preview-menu.png)

Isang original na browser FPS na tumatakbo sa iisang HTML file: **Free-for-All**, **Conquest** (3 flags, tickets) at **Gun Game** (5-tier weapon ladder), limang procedural na sandata, at foundry yard na puno ng bakal. Walang install, walang internet, walang server.

---

## Paano laruin (quick start)

1. I-download ang **`BAKAL-FFA.html`** (o ang `BAKAL-<version>-playable.zip` mula sa Releases) at i-double-click — single file ito, walang install.
2. Sa menu, piliin ang **GAME MODE** (FFA / CONQUEST / GUN GAME), **BOT SKILL**, **GRAPHICS** (LOW / MED / HIGH) at ang **HIGH FPS** toggle kung mababa ang frame rate. Puwede ring i-adjust ang mouse sensitivity at volume; naka-save ang settings sa browser.
3. I-click ang **DEPLOY**. Hihingin ng browser ang mouse — i-allow / click to lock.
4. Aim with the mouse, hold **LMB** para magpaputok, **RMB** para mag-ADS. Sa pause menu (`Esc`) may FOV, crosshair style/color, damage numbers at FPS counter (`F3`) settings.

> Kung ayaw mag-open ng HTML sa default browser: right-click ang `BAKAL-FFA.html` → **Open with** → Chrome o Edge (mas mainam para sa WebGL at pointer lock). Pwede rin i-double-click ang **`PLAY-BAKAL.bat`** sa zip.

**Kailangan:** desktop o laptop na may keyboard at mouse, at updated na Chrome / Edge / Firefox. Hindi ito para sa phone o tablet (may warning kapag maliit ang screen). Kung mabagal ang PC, awtomatikong nag-a-adjust ang resolution at bloom ng laro; puwede ring i-on ang **HIGH FPS** toggle (nag-aalis ng bloom/post-processing at nag-target ng ~50–58 fps).

---

## Controls

| Key | Aksyon |
| --- | --- |
| `W` `A` `S` `D` | Move |
| Mouse | Look |
| `LMB` (hold) | Fire (automatic depende sa fire mode) |
| `RMB` (hold) | Aim down sights (ADS) |
| `Shift` (hold) | Sprint — **i-double-tap** o hold nang ~0.55s para sa **tactical sprint** (mas mabilis, naka-low-ready ang baril, gumagamit ng stamina) |
| `C` | Crouch — habang tumatakbo, **slide** |
| `Space` | Jump |
| `R` | Reload |
| `B` | Fire mode (auto / single) |
| `F` | Inspect weapon |
| `G` | Frag grenade |
| `X` | M18 smoke |
| `E` | 3D spot |
| `V` | Activate killstreak (3 = UAV, 5 = Overdrive Stim, 7 = Foundry Barrage) |
| `Q` | Last weapon |
| `1`–`5` o mouse wheel | Lumipat ng sandata |
| `Tab` | Scoreboard |
| `F3` | FPS / perf counter |
| `Esc` | Pause / release mouse |

Sa pause menu: **Resume**, **Restart match**, o **Leave to menu**; pwedeng baguhin ang bot skill (agad-agad), graphics preset, HIGH FPS, sensitivity, volume, FOV, crosshair style/color, damage numbers, at FPS counter. Ang fullscreen button ay nasa menu.

---

## Modes

- **FFA // SOLO** — 7 combatants (ikaw + 6 bots), first to 20 eliminations o pinakamataas pagkatapos ng 5:00.
- **CONQUEST** — 3v4 squads na naglalaban sa Foundry Sectors **A / B / C**; 150 tickets bawat side, may ticket bleed kapag majority ang flags, −2 ticket kada kill.
- **GUN GAME** — 5-tier weapon escalation ladder (KALASAG-47 → TALIM-416 → KIDLAT-9 → BAGYO-12 → SIBAT-308); 2 kills kada sandata. Ang player ay nananalo sa 10 kills; ang bots ay kailangan din ng 10.

---

## Sandata (5, lahat procedural)

| # | Sandata | Uri | Caliber | Notes |
| --- | --- | --- | --- | --- |
| 1 | **KALASAG-47** | AKM-inspired assault rifle | 7.62×39 | 600 RPM, full-auto / single |
| 2 | **TALIM-416** | Tactical carbine | 5.56×45 | 750 RPM, red-dot optic |
| 3 | **KIDLAT-9** | Tactical SMG | 9×19 | 850 RPM, mabilis mag-strafe |
| 4 | **BAGYO-12** | Pump shotgun | 12 gauge | 8 pellets, shell-by-shell reload |
| 5 | **SIBAT-308** | Bolt-action marksman rifle | 7.62×51 | 2.4× scope, bolt cycle, scope glint |

- **Gun feel:** inertia sway at bobbing na may bigat per weapon (heft), spring-damped recoil (hiwalay ang camera recoil sa visual kick), first-shot accuracy, dynamic crosshair bloom, reload/bolt/pump/draw/sprint/deploy/inspect animations, at per-weapon muzzle flash, tracers, shell casings, barrel smoke at impact dust/sparks.
- **Progression:** 20 ranks (RECRUIT → PANDAY PRIME), XP, medals, weapon mastery finishes (Cobalt / Crimson / Gold / Obsidian), at career stats — naka-save sa browser.
- **Audio:** lahat ng tunog ay synthesized live sa Web Audio (7.62 report, alloy clang, bolt-carrier cycle, spatialized footsteps, shell casings, ambient foundry drone).

---

## Tips

- Sa KALASAG-47, apat na tama sa katawan o dalawang headshot ang kailangan sa loob ng 18 m laban sa 100 HP. Sa malayo, gumamit ng maiikling burst at sumilong sa pagitan ng putok.
- Huwag mag-sprint papasok sa gitna — mag-ADS bago sumilip sa corners. Ang tactical sprint ay para sa paglipat ng posisyon, hindi sa labanan.
- Ang bawat kill ay nagbibigay ng +30 reserve rounds. Mag-reload kapag safe.
- May spawn shield ka sandali pagka-respawn; gamitin ang oras na iyon para makahanap ng cover.
- Kapag naka-scope ang SIBAT-308, may glint na nakikita ng ibang combatant — hindi ka na basta "invisible sniper".
- Sa Conquest, laktawan ng bala ang kakampi — puwedeng dumaan sa likod nila habang nagpapaputok.

---

## Troubleshooting

- **Walang tunog?** I-click muna ang DEPLOY (kailangan ng isang click bago payagan ng browser ang audio). Tingnan ang volume slider sa menu o pause, at ang volume ng system.
- **Hindi gumagalaw ang camera?** Kailangan naka-lock ang mouse. I-click ang game view para makuha ulit ang lock. Kung naka-`Esc` ka, nasa pause menu ka — click **Resume**.
- **Masyadong mabilis o mabagal ang pag-ikot ng camera?** I-adjust ang **MOUSE SENSITIVITY** sa menu o pause.
- **Mababa ang FPS?** Subukan ang **HIGH FPS** toggle (OFF/ON sa menu at pause) at ang **LOW** graphics preset. Sa integrated GPU (hal. Intel UHD), ang adaptive scaler ay nag-target ng ~42 fps (~50–58 fps kapag HIGH FPS), bababa ang internal resolution hanggang 0.42×, at bloom lang ang huling tinatanggal kapag sobrang bagal (below 30 fps) — at bumabalik ito kapag bumuti ulit ang FPS. Pwede ring bawasan ang laki ng browser window o isara ang ibang tabs. Sa Chrome/Edge, siguraduhing naka-enable ang hardware acceleration (`chrome://settings/system`).
- **Naka-block ang file?** Kung galing sa download/chat at may "Mark of the Web", right-click → Properties → tick **Unblock**, o buksan via `PLAY-BAKAL.bat`.
- **Fullscreen:** may fullscreen button sa menu; gumagana rin ang `F11` ng browser.

---

## Original assets / legal note

Ang BAKAL ay orihinal na gawa: lahat ng code, 3D models, textures, UI, pangalan, at tunog ay ginawa ng project na ito (procedural geometry, procedural canvas textures, at runtime Web Audio synthesis). **Walang anumang asset, logo, tunog, o copyrighted material mula sa PUBG o ibang laro** ang ginamit o kinopya. Ang KALASAG-47 ay isang orihinal na interpretasyon ng klasikong AKM-style rifle silhouette.

---

## Para sa developers

- Source: `bakal-ffa/` (Vite + Three.js, `vite-plugin-singlefile`).
- **Build + single-file output:**
  ```bash
  cd bakal-ffa
  npm ci
  npm run build            # -> bakal-ffa/dist/index.html
  cp dist/index.html ../BAKAL-FFA.html   # root copy is the downloadable build
  ```
  `BAKAL-FFA.html` sa root at `bakal-ffa/dist/index.html` ay dapat magkapareho (parehong sha256). Chine-check ito ng release workflow bago mag-publish — mag-fail ito kung luma ang root copy.
- **Dev server:** `cd bakal-ffa && npm run dev` → http://127.0.0.1:5173
- **Tests:** `cd bakal-ffa && npm test` — 55-check Playwright smoke test (gameplay, settings persistence, real pointer-lock flow, `file://` double-click, at regression checks para sa gameplay fixes). Kailangan ng Chrome/Edge/Chromium:
  - default: hinahanap ang system Chrome/Edge (`/usr/bin/google-chrome`, `/usr/bin/chromium`, Windows Chrome/Edge paths…).
  - o itakda ang `CHROME_PATH=/path/to/chrome`.
  - Sa Linux na walang browser: `npx playwright-core install chromium`, tapos `CHROME_PATH="$(find "$HOME/.cache/ms-playwright" -path '*chrome-linux*' -name chrome | head -n1)" npm test`.
- **Probes / benchmarks:** ang mga one-off diagnostic script (`perf`, `gpubench`, `calls`, `shadowprobe`, …) ay nasa `bakal-ffa/tests/tools/`; hindi sila kasama sa `npm test`.
- **CI:**
  - `.github/workflows/test.yml` — `npm ci`, `npm run build`, Playwright Chromium, `npm test` sa bawat push/PR.
  - `.github/workflows/release.yml` — sa bawat push sa `main` na may pagbabago sa game code, automatic na gumagawa ng susunod na patch tag (`v1.0.x`) at nag-pa-publish ng GitHub release (assets: `BAKAL-FFA.html` + `BAKAL-<tag>-playable.zip`). Bago mag-publish, bini-build muli ang source at kino-compare sa naka-commit na `BAKAL-FFA.html`. Ang manual na `v*` tag ay supported; ang docs-only na push ay hindi gumagawa ng bagong release. Ang curated release notes ay nasa `docs/release-notes/<tag>.md` (kung wala, gawa mula sa commit messages).
- Performance notes: `src/bloom.js` (3-pass quarter-res bloom na idinadagdag sa grade shader), `src/perf.js` (Lambert conversion ng rough yard materials), `src/bake.js` (`mergeRigidMeshes` + `mergeTintedMeshes` vertex-color batching), static 1024px `PCFShadowMap` na pine-freeze pagkatapos mag-render (nire-refresh lang kapag may nasirang/lumaglag na crate), at adaptive scaler sa `src/main.js` (`tuneQuality`). Sa debug mode (`?debug=1`), may `window.__bakal.getQuality()` at GPU timer helpers sa `tests/tools/` para i-profile ang mga changes.
