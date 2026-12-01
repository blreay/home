---
name: ant-book-meeting-room
description: Book / check / cancel Ant meeting rooms (会议室) on the 空间资源预定 platform (meeting-dmt.antgroup-inc.cn) by driving headless Chrome over CDP. Use when the user asks to 预定/预订/订/约/取消 会议室, 会议室预约, check room availability, or book a meeting room for a floor/time.
---

# ant-book-meeting-room

Book meeting rooms on 空间资源预定 (`https://meeting-dmt.antgroup-inc.cn/reserve/meeting`) by driving a **headless Chrome over CDP**. No X server, no xdotool, no visible window: every interaction is a CDP `Input.dispatchMouseEvent` using CSS pixels.

## Why CDP (not agent-browser, not xdotool)

Verified end-to-end: CDP `Input.dispatchMouseEvent` fires `isTrusted=true` events and completes the whole flow (date click, timeline drag, and BOTH confirm buttons). Earlier "CDP click doesn't work" reports were caused by (1) not clearing the overlay layers that swallow clicks, (2) dragging the wrong element, and (3) not knowing the confirm is two steps — **not** by any CDP limitation. So the simplest reliable stack is headless Chrome + CDP: it needs only the Chrome binary, Node.js, and a logged-in profile. `scripts/cdp.js` is the driver.

## Prerequisites

- Chrome for Testing binary, e.g. `~/.agent-browser/browsers/chrome-*/chrome` or `~/.local/chrome-for-testing/chrome-linux64/chrome`. (System `chromium-browser` is often a broken snap stub — do not use it.)
- Node.js v20+ (built-in global `WebSocket`).
- A Chrome profile dir already logged in to meeting-dmt.antgroup-inc.cn. Default: `~/.agent-browser/profile/autotask7`.
- If not logged in, do a one-time login (agent-browser or manual) to populate the profile, then reuse it. The page shows `Hi <name>` when logged in.

## Configuration (ask the user)

| Parameter | Meaning | Example |
|-----------|---------|---------|
| `FLOOR` | Building floor | `16F` (东塔) |
| `DATE` | Target date | `明天` / `2026-12-02` / 周三 |
| `START` / `END` | Time range | `20:00` / `21:00` |
| `PROFILE` | Logged-in profile dir | `~/.agent-browser/profile/autotask7` |

## 1. Launch headless Chrome with CDP

Copy the profile to a fresh dir first. Reusing the profile in place leaves a stale `DevToolsActivePort` / `Singleton*` lock that stops the debug port from binding.

```bash
CHROME=$(ls -d ~/.agent-browser/browsers/chrome-*/chrome 2>/dev/null | head -1)
DEST=/tmp/abprofile_$(date +%s)
cp -a "$PROFILE" "$DEST"
for f in SingletonLock SingletonSocket SingletonCookie DevToolsActivePort; do [ -e "$DEST/$f" ] && mv "$DEST/$f" "$DEST/$f.bak"; done
setsid "$CHROME" --headless=new --no-sandbox --disable-dev-shm-usage \
  --no-first-run --no-default-browser-check \
  --remote-debugging-port=9666 --user-data-dir="$DEST" \
  about:blank >/tmp/chrome.log 2>&1 </dev/null &
disown
sleep 10
curl -s localhost:9666/json/version   # must return JSON with webSocketDebuggerUrl
```

Use `setsid ... & disown`: a plain `&` child is killed by SIGHUP when the launching shell exits.

The default headless viewport is only 800x457: the filter bar overflows off-screen left and the notice paragraph overlaps the floor select, so clicks land on the wrong element. `--window-size` alone is unreliable — set the viewport via CDP before navigating:

```bash
node scripts/cdp.js vp 1920 1080   # Emulation.setDeviceMetricsOverride; re-measure all coordinates afterwards
```

## 2. Driver

`scripts/cdp.js` (set `CDP_PORT`): `navigate <url>` · `eval <js>` · `url` · `title` · `targets` · `shot <path>` · `vp <w> <h>` · `mouse <move|down|up|click> <x> <y>` · `drag <x0> <y0> <x1> <y1> [steps]`. All coordinates are CSS pixels from `getBoundingClientRect` (no offset). `drag` = mousePressed → stepped mouseMoved → mouseReleased.

## 3. Booking workflow

1. `navigate` to `/reserve/meeting`, wait ~5s. Verify logged in (`Hi <name>` present) and the date grid rendered.
2. **Clear overlays** (appear on some first loads): if a visible `.ant-tour-mask` / `.ant-tour` exists, click its `.ant-tour-close`; if a visible `.ant-modal` containing `会议室规章` exists, click its close X. Confirm with `elementFromPoint(<x>,<y>)` that no overlay covers the target.
3. **Select the date**: find the `div.cursor-pointer` whose first `<span>` text matches the day (今天/周一…/周日); click its center. The selected cell's second `<span>` has `backgroundColor == rgb(22, 119, 255)`. The first click can silently fail (e.g. right after a viewport change) — verify the blue background and retry once if the selection is still on 今天.
4. **Pick a free room+slot** for the requested time (see Availability). Confirm the floor selector shows the target floor (e.g. 东塔 / 16F). When changing the floor via the dropdown, the dropdown can stay open after clicking the option even though the option is marked selected — click an empty area (e.g. 960,900) and verify no `.ant-select-open` remains before touching the grid.
5. **Drag across the target time cells.** The draggable elements are `span[data-time-cell]` (~22px tall, at about `rowY + 33`) — NOT the outer 68px `.h-[68px]` container. Map time→x from the hour grid: `x = trackX + (hour - 8) / 14 * trackW` (axis is 08:00→22:00). `drag startX startY endX endY` spanning the wanted slots.
6. **Confirm (step 1):** a `.ant-popover` shows `<room> <date> <time>  取 消  确 定`. Click `确 定`.
7. **Confirm (step 2):** a detail form appears with `立即预定`. Click `立即预定`.
8. **Verify success:** an `.ant-message`/modal shows `会议室预定成功`. Click `完 成`.
9. **Verify in 我的预定:** `navigate` to `/reserve/mine/meeting` and confirm the row `<room> 未开始 <date> <start>-<end>`.

## Availability

The grid draws booked blocks per room. Clicking a **booked** cell pops a tooltip like `鸣儿(549832) 18:30-20:30`; **dragging a booked area produces no popover**. To find a free room, read the booked blocks' time ranges from the DOM, or simply attempt the drag and require the popover to appear. Two adjacent bookings in the same room auto-merge (20:00-21:00 + 21:00-21:30 → one 20:00-21:30 row).

Reading the grid from the DOM (verified 2026-12-02 on 15F):
- Each room row is `div[class*=h-[68px]]`; its timeline strip holds 28 `span[data-time-cell]` (30-min cells, 08:00→22:00).
- Booked / not-opened blocks are extra `div.absolute` children at the end of the row with inline `left: Xpx; right: Ypx` (white bg). Time mapping: `start = 8 + left/trackW*14`, `end = 22 - right/trackW*14` (trackW = strip width). A block with `left:-1px; right:1px` covers the whole row = room not open yet (试运营, opens at a stated time).
- Room names live in a separate left column; match them to rows by y (name y ≈ row y − 32). The list is infinite-scroll — names below the viewport are not rendered until scrolled, so scroll or match by row index order.

## Pitfalls (踩坑)

- **Two-step confirm:** `确 定` only opens the detail form; `立即预定` is the real submit. Stopping at `确 定` books nothing.
- **Wrong drag target:** must land on `span[data-time-cell]` (~22px, `rowY + ~33`); the 68px container center is empty band → no selection.
- **Overlays swallow clicks:** full-page `.ant-tour-mask` and the `会议室规章` modal intercept everything until dismissed; always check `elementFromPoint`.
- **Profile lock:** launching with a reused profile dir may fail to bind the debug port (stale `DevToolsActivePort`/`Singleton*`) → copy to a fresh dir and remove those files.
- **Headless vs headed coordinates differ:** element x/y differ across window sizes and modes → always re-measure at runtime; never hardcode positions.
- **Trial rooms (【试运营】):** some rooms aren't bookable until a stated opening time; `立即预定` fails silently with that notice — pick another room/time.
- **`pkill -f <pattern>` kills the launching shell** whenever the pattern appears in the shell's own command line (e.g. `pkill -f chrome` or `pkill -f 'remote-debugging-port=9666'`) → kill by `comm` instead:
  ```sh
  for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = "chrome" ] && kill -9 ${p#/proc/}; done
  ```
  Note: `kill $p/pid` does NOT work — it passes the path `/proc/N/pid` instead of the numeric pid.
- **Child Chrome dies with the shell** → use `setsid ... & disown`.
- **Date resets to 今天 on reload** → re-select after any navigation.
- **`rm -rf` may be sandbox-blocked** → use fresh timestamped dirs.

## Cleanup / cancel

Kill Chrome by `comm`; remove the temp profile dir. To cancel: `/reserve/mine/meeting` → click `释 放` on the row → confirm.
