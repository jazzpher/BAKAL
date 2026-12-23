# BAKAL // Free-for-All Deathmatch

**Tunog bakal. Walang kakampi.**

![BAKAL menu](docs/preview-menu.png)

Isang original na browser FPS: seven fighters, isang AKM-inspired 7.62 rifle (ang **KALASAG-47**), at isang foundry yard na puno ng bakal. Free-for-all lang — walang team, walang kakampi. First to **20 eliminations** ang panalo, o kung sino ang nangunguna pagkatapos ng **5:00** timer.

---

## Paano laruin (quick start)

1. I-double-click ang **`BAKAL-FFA.html`** — `BAKAL-FFA.html` lang ang kailangan. Single file ito; walang install, walang internet, walang server.
2. Sa menu, piliin ang **BOT SKILL** (Rookie / Regular / Veteran), mouse sensitivity, at volume kung gusto mong i-adjust. Naka-save ang settings sa browser.
3. I-click ang **DEPLOY**. Hihingin ng browser ang mouse — i-allow / click to lock.
4. Aim with the mouse, hold **LMB** para magpaputok, **RMB** para mag-ADS. Enjoy ang tunog ng bakal.

> Kung ayaw mag-open ng `.bat` o HTML sa default browser: right-click ang `BAKAL-FFA.html` → **Open with** → Chrome o Edge (mas mainam ang Chrome/Edge para sa WebGL at pointer lock). Pwede rin i-double-click ang **`PLAY-BAKAL.bat`**.

**Kailangan:** desktop o laptop na may keyboard at mouse, at updated na Chrome / Edge / Firefox. Hindi ito para sa phone o tablet (may warning kapag maliit ang screen). Kung mabagal ang PC, awtomatikong nag-a-adjust ang resolution at bloom ng laro para tumaas ang FPS.

---

## Controls

| Key | Aksyon |
| --- | --- |
| `W` `A` `S` `D` | Move |
| Mouse | Look |
| `LMB` (hold) | Automatic fire — 600 RPM |
| `RMB` (hold) | Aim down sights (ADS) |
| `R` | Reload (2.35s) |
| `Shift` | Sprint |
| `C` | Crouch |
| `Space` | Jump |
| `Esc` | Pause / release mouse |

Sa pause menu: **Resume**, **Restart**, o **Quit to menu**; pwedeng baguhin ang sensitivity at volume. Ang fullscreen button ay nasa menu.

---

## Features

- **KALASAG-47** — fully procedural, AKM-inspired assault rifle: stamped-steel receiver, wood furniture, curved 30-round magazine, iron sights, charging handle at bolt carrier na gumagalaw habang nagpapaputok, at reload animation. Lahat ng geometry ay gawa ng code — walang kinuhang modelo o audio mula sa PUBG o kahit saan.
- **Tunog bakal** — lahat ng tunog ay synthesized live sa Web Audio: layered 7.62 report na may low thump, hard crack, alloy clang resonances, mechanical bolt-carrier cycle, at early metal-wall reflections. May spatialized na tokhang ng kalaban (distance, pan, echo), shell casings, reload clicks, footsteps, hit/elimination cues, at ambient foundry drone.
- **Free-for-all deathmatch** — 7 combatants: ikaw + 6 bots (TALON, KALAW, REAPER, BAGANI, SABER, DIABLO). Lahat laban sa lahat — pati bots ay bumabaril sa isa't isa. Live standings, timer, first to 20.
- **Tatlong difficulty levels** — Rookie, Regular, Veteran; binabago ang reaction time, accuracy, damage, at pacing ng bots.
- **Hit zones** — headshot ×1.72 (isang bala sa ulo ng 36-damage rifle = 62), torso ×1.0, legs ×0.67. May hit markers, headshot cue, kill banner at streak.
- **Fast-paced combat loop** — 3.0s respawn, spawn shield, health regen pagkatapos ng ilang segundong hindi tinatamaan, at +30 reserve ammo sa bawat kill.
- **FOUNDRY YARD // SECTOR 07** — orihinal na arena: containers, crates, concrete barriers, furnace, smokestacks, warehouse, skyline, sunset-to-night sky, volumetric-style fog, sparks, tracers, shell ejection, muzzle flash, at impact decals.
- **Original HUD** — radar, health, ammo, weapon card, live leaderboard, world-space nameplates, kill feed, at damage indicators.
- **Optimized for integrated graphics** — 3-pass compact bloom (instead of 13-pass UnrealBloom), static baked moon shadows na may murang blob shadow sa bots, 3 dynamic point lights lang (furnace + 2 lamps), lighter Lambert shading sa yard, naka-batch na characters (9 draw calls bawat bot), at adaptive resolution na agad nag-a-adjust sa lakas ng GPU. Ganito ang BAKAL para playable kahit sa Intel UHD / walang dedicated GPU.

---

## Tips

- Tumingin sa ulo: 2 headshots (o 1 headshot + 1 body shot) ay tapos na. Ang 3 body shots ay kill din.
- Huwag mag-sprint papasok sa gitna — mag-ADS bago sumilip sa corners.
- Ang bawat kill ay nagbibigay ng +30 reserve rounds. Mag-reload kapag safe.
- May spawn shield ka sandali pagka-respawn; gamitin ang oras na iyon para makahanap ng cover.
- Sa Veteran, mas mabilis at mas tumpak ang bots — mag-cover at mag-headshot.

---

## Troubleshooting

- **Walang tunog?** I-click muna ang DEPLOY (kailangan ng isang click bago payagan ng browser ang audio). Tingnan ang volume slider sa menu o pause, at ang volume ng Windows.
- **Hindi gumagalaw ang camera?** Kailangan naka-lock ang mouse. I-click ang game view para makuha ulit ang lock. Kung naka-`Esc` ka, nasa pause menu ka — click **Resume**.
- **Masyadong mabilis o mabagal ang pag-ikot ng camera?** I-adjust ang **MOUSE SENSITIVITY** sa menu o pause.
- **Mababa ang FPS?** Sa integrated GPU (hal. Intel UHD), sinisimulan na agad ang laro sa bahagyang lower internal resolution at awtomatiko itong nag-a-adjust para makaabot sa ~42+ FPS; bloom lang ang huling tinatanggal kapag sobrang bagal (below 20 FPS). Pwede ring bawasan ang laki ng browser window o isara ang ibang tabs. Sa Chrome/Edge, siguraduhing naka-enable ang hardware acceleration (`chrome://settings/system`).
- **Naka-block ang file?** Kung galing sa download/chat at may "Mark of the Web", right-click → Properties → tick **Unblock**, o buksan via `PLAY-BAKAL.bat`.
- **Fullscreen:** may fullscreen button sa menu; gumagana rin ang `F11` ng browser.

---

## Original assets / legal note

Ang BAKAL ay orihinal na gawa: lahat ng code, 3D models, textures, UI, pangalan, at tunog ay ginawa ng project na ito (procedural geometry, procedural canvas textures, at runtime Web Audio synthesis). **Walang anumang asset, logo, tunog, o copyrighted material mula sa PUBG o ibang laro** ang ginamit o kinopya. Ang KALASAG-47 ay isang orihinal na interpretasyon ng klasikong AKM-style rifle silhouette; ang "AKM-inspired" ay paglalarawan ng style, hindi ng brand o lisensya.

---

## Para sa developers

- Source: `bakal-ffa/` (Vite + Three.js, `vite-plugin-singlefile`).
- `cd bakal-ffa && npm install && npm run dev` para sa dev server; `npm run build` para i-rebuild ang `dist/index.html`; `npm test` para sa 47-check Playwright smoke test (kailangan ng Chrome).
- Ang `BAKAL-FFA.html` sa root ay ang production build na naka-copy mula sa `bakal-ffa/dist/index.html`.
- Performance notes: `src/bloom.js` (3-pass quarter-res bloom na idinadagdag sa grade shader), `src/perf.js` (Lambert conversion ng rough yard materials), `src/bake.js` (`mergeRigidMeshes` + `mergeTintedMeshes` vertex-color batching), static 1024px `PCFShadowMap` na pine-freeze pagkatapos mag-render, at adaptive scaler sa `src/main.js` (`tuneQuality`). Sa debug mode (`?debug=1`), may `window.__bakal.getQuality()` at GPU timer helpers sa `tests/` para i-profile ang mga changes.
