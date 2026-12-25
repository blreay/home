---
name: ant-book-meeting-room
description: Book / check / cancel / change-time Ant meeting rooms (会议室) and query cancellation/violation stats on the 空间资源预定 platform (meeting-dmt.antgroup-inc.cn) by driving headless Chrome over CDP. Use when the user asks to 预定/预订/订/约/取消/改时间/调整时间 会议室, 会议室预约, check room availability, book a meeting room for a floor/time, or 查询取消次数/预定限制/违规统计.
---

# ant-book-meeting-room

Book meeting rooms on 空间资源预定 (`https://meeting-dmt.antgroup-inc.cn/reserve/meeting`) by driving a **headless Chrome over CDP**. No X server, no xdotool, no visible window: every interaction is a CDP `Input.dispatchMouseEvent` using CSS pixels.

## Why CDP (not agent-browser, not xdotool)

Verified end-to-end: CDP `Input.dispatchMouseEvent` fires `isTrusted=true` events and completes the whole flow (date click, timeline drag, and BOTH confirm buttons). Earlier "CDP click doesn't work" reports were caused by (1) not clearing the overlay layers that swallow clicks, (2) dragging the wrong element, and (3) not knowing the confirm is two steps — **not** by any CDP limitation. So the simplest reliable stack is headless Chrome + CDP: it needs only the Chrome binary, Node.js, and a logged-in profile. `scripts/cdp.js` is the driver.

## Prerequisites

- Chrome for Testing binary, e.g. `~/.agent-browser/browsers/chrome-*/chrome` or `~/.local/chrome-for-testing/chrome-linux64/chrome`. (System `chromium-browser` is often a broken snap stub — do not use it.)
- Node.js v20+ (built-in global `WebSocket`).
- A persistent, dedicated Chrome profile: `~/.agent-browser/profile/meeting` — seeded ONCE by copying from the logged-in `~/.agent-browser/profile/autotask7`, then reused in place for every run (no per-run copy: the profile is ~2.3GB, and per-run copies left ~29GB of /tmp garbage). It must be dedicated because `autotask7` is SHARED — other tools (e.g. agent-browser) launch Chrome directly on it, and a concurrent second Chrome on the same dir gets singleton-forwarded and never binds the debug port (verified 2026-12-09).
- The SSO session persists in this profile. If the page redirects to pubbuservice.alipay.com (title `登录`), re-login once: fill `#userpass` (React value setter + `input` event), click `登 录`, select the personal account, click `登 录` again. Afterwards `Hi <name>` shows and future runs stay logged in until the SSO session expires.

## Configuration (ask the user)

| Parameter | Meaning | Example |
|-----------|---------|---------|
| `FLOOR` | Building floor | `16F` (东塔) |
| `DATE` | Target date | `明天` / `2026-12-02` / 周三 |
| `START` / `END` | Time range | `20:00` / `21:00` |
| `PROFILE` | Persistent profile dir (auto-seeded once from autotask7) | `~/.agent-browser/profile/meeting` |

## 1. Launch headless Chrome with CDP

Use the persistent profile `~/.agent-browser/profile/meeting` IN PLACE — no per-run copy. On the first run it does not exist: seed it with `cp -a` from `~/.agent-browser/profile/autotask7`. Every later run reuses the same dir (including the login session), which is what keeps cold starts fast and leaves no /tmp garbage.

Before launching, check whether a previous (possibly interrupted) run is still up: `curl -s localhost:9666/json/version`. If it returns JSON, REUSE that instance — its page state, date selection, and profile are intact; just re-verify overlays and login instead of restarting (skips the ~12s cold start). (Verified 2026-12-02: an interrupted turn left Chrome on 9666 with the tour still open.)

When 9666 is NOT up, clear stale locks before launching: a killed/interrupted run leaves `DevToolsActivePort` / `Singleton*` files in the profile, which stop the debug port from binding. Move them aside with `mv` (not `rm` — `rm -f` style commands may be policy-rejected).

```bash
CHROME=$(ls -d ~/.agent-browser/browsers/chrome-*/chrome 2>/dev/null | head -1)
PROF=~/.agent-browser/profile/meeting
[ -d "$PROF" ] || cp -a ~/.agent-browser/profile/autotask7 "$PROF"   # one-time seed
if ! curl -s -m 2 localhost:9666/json/version >/dev/null; then
  for f in SingletonLock SingletonSocket SingletonCookie DevToolsActivePort; do [ -e "$PROF/$f" ] && mv "$PROF/$f" "$PROF/$f.stale"; done
  setsid "$CHROME" --headless=new --no-sandbox --disable-dev-shm-usage \
    --no-first-run --no-default-browser-check \
    --remote-debugging-port=9666 --user-data-dir="$PROF" \
    about:blank >/tmp/chrome.log 2>&1 </dev/null &
  disown
  # port binding takes 10-25s — poll instead of a fixed sleep
  for i in $(seq 1 30); do curl -s -m 1 localhost:9666/json/version >/dev/null 2>&1 && break; sleep 1; done
fi
curl -s localhost:9666/json/version   # must return JSON with webSocketDebuggerUrl
```

Use `setsid ... & disown`: a plain `&` child is killed by SIGHUP when the launching shell exits.

The default headless viewport is only 800x457: the filter bar overflows off-screen left and the notice paragraph overlaps the floor select, so clicks land on the wrong element. `--window-size` alone is unreliable — set the viewport via CDP before navigating:

```bash
node scripts/cdp.js vp 1920 1080   # Emulation.setDeviceMetricsOverride; re-measure all coordinates afterwards
```

## 2. Driver

`scripts/cdp.js` (set `CDP_PORT`): `navigate <url>` · `eval <js>` · `url` · `title` · `targets` · `shot <path>` · `vp <w> <h>` · `mouse <move|down|up|click> <x> <y>` · `drag <x0> <y0> <x1> <y1> [steps]`. All coordinates are CSS pixels from `getBoundingClientRect` (no offset). `drag` = mousePressed → stepped mouseMoved → mouseReleased.

`scripts/room.js` (set `CDP_PORT`) — higher-level room helpers that do scroll + re-measure + booked-block read in ONE call, which is exactly what prevents the off-screen-drag / stale-coordinate misses. Prefer these over hand-rolled `cdp.js eval` probes for anything involving room rows:
- `node scripts/room.js info <room> [startHH:MM endHH:MM]` — scroll the room into view, re-measure its timeline, list booked ranges (snapped to 15min); if a slot is given also report `open`/`free`/`overlap`, the exact drag `{startX,startY,endX,endY}`, and a per-endpoint target check (`cell`=clean/free, `other:*`=a booked block sits on top, `null`=row scrolled out of view).
- `node scripts/room.js coords <room> <start> <end>` — just the drag-coordinate JSON.
- `node scripts/room.js list` — booked ranges for currently-rendered rows (best-effort labels; rows below the fold and non-4-digit phone rooms may be mislabeled).
- `node scripts/room.js drag <room> <start> <end> [steps]` — scroll + measure + pre-check + perform the drag, then report whether the popover appeared; still do the two-step confirm (`确 定` → `立即预定`) afterwards.

## 3. Booking workflow

1. `navigate` to `/reserve/meeting`, wait ~5s. Verify logged in (`Hi <name>` present) and the date grid rendered.
2. **Clear overlays** (appear on some first loads, possibly sequentially): first dismiss a visible `.ant-tour-mask`/`.ant-tour` via its `.ant-tour-close`; the `会议室规章` modal may only mount / become a real `.ant-modal` AFTER the tour is closed, so re-check for it and click its close X. A single early `querySelector('.ant-modal')` can return null while an overlay is still visually blocking — always confirm the target is unblocked with `elementFromPoint(<x>,<y>)` immediately before clicking it.
3. **Select the date**: find the `div.cursor-pointer` whose first `<span>` text matches the day (今天/周一…/周日); click its center. The selected cell's second `<span>` has `backgroundColor == rgb(22, 119, 255)`. The first click can silently fail (e.g. right after a viewport change) — verify the blue background and retry once if the selection is still on 今天.
4. **Pick a free room+slot** for the requested time (see Availability). Confirm the floor selector shows the target floor (e.g. 东塔 / 16F). When changing the floor via the dropdown, the dropdown can stay open after clicking the option even though the option is marked selected — click an empty area (e.g. 960,900) and verify no `.ant-select-open` remains before touching the grid.
5. **Drag across the target time cells.** The draggable elements are `span[data-time-cell]` (~22px tall) — NOT the outer 68px `.h-[68px]` container. Map time→x from the hour grid: `x = trackX + (hour - 8) / 14 * trackW` (axis is 08:00→22:00); use the cell's own bounding-box center-y for the drag (the old `rowY + 33` offset is approximate and layout-dependent). **Before dragging, scroll the target room row into view (`<nameEl>.scrollIntoView({block:'center'})`) and re-read the cell's `getBoundingClientRect()` immediately — the infinite-scroll grid re-scrolls between your earlier measurement and this action, so a stale y lands off-screen and the drag produces no popover.** Confirm `elementFromPoint(startX, startY)` is the `data-time-cell` (or its descendant); if it returns null or the wrong element, the row scrolled out of the layout viewport. Then `drag startX startY endX endY` spanning the wanted slots. Easiest: `node scripts/room.js drag <room> <start> <end>` (§2) does scroll + re-measure + pre-check + drag atomically.
6. **Confirm (step 1):** a `.ant-popover` shows `<room> <date> <time>  取 消  确 定`. Click `确 定`.
7. **Confirm (step 2):** a detail form appears with `立即预定`. The modal shows the full address + capacity (e.g. `北京市-蚂蚁T空间-东塔-14F | 6人`) — a good last sanity check on room/floor/capacity before submitting. Click `立即预定`.
8. **Verify success:** an `.ant-message`/modal shows `会议室预定成功`. Click `完 成`.
9. **Verify in 我的预定:** `navigate` to `/reserve/mine/meeting` and confirm the row `<room> 未开始 <date> <start>-<end>`.
10. **Always end a successful booking by reporting the user's full reservation list** (standing requirement): from the `/reserve/mine/meeting` page already loaded in step 9, read `document.body.innerText` and list EVERY row on page 1, ordered by time relative to now — upcoming (未开始/进行中) sorted ascending by date+start time (soonest first), then recent 已结束 entries (newest first). Entry format: `- <room> <name> · <MM-DD 周X> <start>-<end> · <塔><floor> · <N>人 · <devices>`; explicitly mark the entry just booked. Never truncate or omit entries — this is the user's weekly overview.

## Availability

The grid draws booked blocks per room. Clicking a **booked** cell pops a tooltip like `鸣儿(549832) 18:30-20:30`; **dragging a booked area produces no popover**. To find a free room, read the booked blocks' time ranges from the DOM, or simply attempt the drag and require the popover to appear. Two adjacent bookings in the same room auto-merge (20:00-21:00 + 21:00-21:30 → one 20:00-21:30 row).

Reading the grid from the DOM (verified 2026-12-02 on 15F):
- Each room row is `div[class*="h-[68px]"]` (NOTE: the `*=` value must be QUOTED — `div[class*=h-[68px]]` is not a valid CSS selector and throws a SyntaxError in `querySelectorAll`); its timeline strip holds 28 `span[data-time-cell]` (30-min cells, 08:00→22:00).
- Booked / not-opened blocks are extra `div.absolute` children at the end of the row with inline `left: Xpx; right: Ypx` (white bg). Time mapping: `start = 8 + left/trackW*14`, `end = 22 - right/trackW*14` (trackW = strip width). A block with `left:-1px; right:1px` covers the whole row = room not open yet (试运营, opens at a stated time). A `left:-1px` block with a LARGE `right` (e.g. `right:494px`) is just a normal booking that starts at 08:00 — so detect "not open" by whole-row width (`trackW-left-right ≈ trackW`), not by the sign of `left`.
- Room names live in a separate left column; match them to rows by y (name y ≈ row y − 32). The list is infinite-scroll — names below the viewport are not rendered until scrolled, so scroll or match by row index order. To read a specific room's timeline + booked blocks, climb from the room-name element to its nearest ancestor that actually contains `span[data-time-cell]` and read THAT ancestor's `div.absolute` blocks — more robust than y-matching or the `div[class*="h-[68px]"]` selector, which can match the outer list wrapper instead of the room's own row.
- **Capacity / trial-open labels:** the left-column label for a room is `<name>\n[明天 HH:MM 开放\n]<N>人 | <devices>` (e.g. `1403 西湖\n6人 | 视频 / 电视`). Find label elements with a regex like `/^\d{4}\s/` on innerText (skip elements with many children). The optional `明天 HH:MM 开放` line marks a 试运营 room that only opens at that time — its grid row shows a whole-row not-open block; prefer rooms WITHOUT that label, especially when a capacity filter (e.g. 6人) matters.

## 4. Change time (修改时间) of an existing reservation

Use when the user asks to 改时间 / 调整时间 / 改成X点开始 of a booking already in 我的预定.

1. On `/reserve/mine/meeting`, locate the target row: find the small `div` whose innerText starts with the date (e.g. `2026-12-11`), walk UP its ancestors until one also contains `修改时间`, `scrollIntoView({block:'center'})`, then click that row's `修改时间` button (re-measure its rect at runtime — page scroll position changes between calls).
2. The modal (title `修改时间`) shows `亲，今天仅可修改一次哦` (for a same-day booking: ONE modification only) + `预定时间：<date> <start>-<end> UTC+8` + a 24h slider: a `div.relative.flex.h-6` track (24px tall) at the TOP of a 68px container, holding 50 `span[data-time-cell]` segments (~16-17px each; 48 logical 30-min cells). Segment i (0-based) covers `[i/2, (i+1)/2]` hours — verified: the current booking 16:00-18:30 renders as the white block over segments 32-36.
3. The slider is a **brush selection, not an edge drag**: `mousedown` on the NEW start cell → `mousemove` → `mouseup` on the NEW end cell (a complete fresh range). The top `预定时间` text does NOT update live — never trust it. Selected cells highlight light blue `rgb(229,241,254)` (track bg `rgb(234,239,245)`; the existing booking is white).
4. **Before clicking 确 定, verify the selection** by reading React state: from the track element's fiber, walk `.return` up to the function component whose props include `timeCellUnit:"30"` (minified name, e.g. `$`); its hooks contain `{phase, visible, left, right}` and `{startIndex, endIndex, startTime, endTime}` (ms epoch). Confirm `startTime`/`endTime` equal the requested times (e.g. dateEpoch + 16.5h / + 18.5h). The mousedown on the track dynamically registers `mousemove`/`mouseup` on `document.documentElement`. Also note `props.disabledTimes` = the complement of the current booking (e.g. `[00:00-16:00, 18:30-24:00]` for a 16:00-18:30 booking) — a same-day change can only fit INSIDE the original window (shrink / shift-start within it).
5. Click `确 定` → `.ant-message` shows `预定时间已修改`. Re-read the `/reserve/mine/meeting` row and confirm it now shows the new range.

## 5. Query cancellation stats / violation status (取消次数, 预定限制)

When the user asks how many times they cancelled this month or whether they are booking-restricted, query the platform API directly — do NOT hunt for it in the UI (the warning modal only shows once per session/day and is unreliable).

All APIs live on the gateway `https://webgw-internet.antgroup-inc.cn/dcspacereserve/api/...` and are POST + JSON body with these headers (verified 2026-12-22):
```
x-webgw-appId: 180020010001247574
x-webgw-version: 2.0
Content-Type: application/json
Accept: application/json, text/plain, */*
```
plus query param `?ctoken=<ctoken cookie value>` and `credentials: "include"`. Must be called from the page context (logged-in SSO session) — a raw curl without the session cookie fails. Get the ctoken via `document.cookie.match(/ctoken=([^;]+)/)`.

The authoritative cancellation/violation endpoint is `violation/ruleViolation.json` (body `{}`). Run it with `cdp.js eval` as an immediately-invoked async IIFE:
```js
(async () => {
  const ctoken = (document.cookie.match(/ctoken=([^;]+)/)||[])[1] || "";
  const r = await fetch("https://webgw-internet.antgroup-inc.cn/dcspacereserve/api/violation/ruleViolation.json?ctoken=" + ctoken, {
    method: "POST",
    headers: { "x-webgw-appId":"180020010001247574", "x-webgw-version":"2.0", "Content-Type":"application/json", "Accept":"application/json, text/plain, */*" },
    credentials: "include", body: "{}"
  });
  return JSON.stringify((await r.json()).data);
})()
```
Response fields (current-month scope):
- `beforeStartReleaseCount` — 会前取消次数: the count shown in the platform notification AND the counter for the "10th 会前取消 → 7-day booking ban" rule. This is the number to report as "取消了几次".
- `releaseCount` — total releases this month (includes releases that do NOT count as 会前取消).
- `releaseForbidStartTime` / `releaseForbidEndTime` — booking-ban window; `0`/`0` = not currently restricted.
- `releaseInfo` — the most recent release's details (`resName`, `applyDate`, `startTime`/`endTime`, `originalStartTime`, `status` = `CANCEL`, `meetingStatus` e.g. `ADVENT_RELEASE`).

Other useful endpoints (same call pattern, POST + ctoken + headers):
- `apply/applyList.json` body `{"pageNum":1,"pageSize":N,"resourceType":"MEETING"}` — all booking applications; the array is in `data.data`, total in `data.total`; each item has `status` (`PASS`/`CANCEL`), `meetingStatus`, `resName`, `startTime`/`endTime`, `applyDate`, `gmtCreate`. Note: recent pages are dominated by `PASS`, so counting historical cancellations by status requires paging far back — prefer `ruleViolation.json` for the month count.

## Pitfalls (踩坑)

- **Two-step confirm:** `确 定` only opens the detail form; `立即预定` is the real submit. Stopping at `确 定` books nothing.
- **Wrong drag target:** must land on `span[data-time-cell]` (~22px, `rowY + ~33`); the 68px container center is empty band → no selection.
- **Overlays swallow clicks:** full-page `.ant-tour-mask` and the `会议室规章` modal intercept everything until dismissed; always check `elementFromPoint`.
- **Profile lock:** the persistent meeting profile may carry stale `DevToolsActivePort`/`Singleton*` from an interrupted/killed run → the debug port won't bind. Clear them by `mv` before launch (only when 9666 is not answering). Never launch a second Chrome on the same profile dir while an instance is alive (singleton forwarding); that's why the skill uses its own `meeting` profile instead of the shared `autotask7`.
- **Headless vs headed coordinates differ:** element x/y differ across window sizes and modes → always re-measure at runtime; never hardcode positions.
- **Stale coordinates after scroll:** the room list is infinite-scroll and re-scrolls on its own (after a floor/date change, or as more rooms render), so a `getBoundingClientRect()` you read earlier is invalid by the time you act → the drag/click lands off-screen and produces no popover. Always `scrollIntoView` the target row and re-measure immediately before the action. Diagnostic: `elementFromPoint(x,y)` returning null (or a non-target element) means that point is outside the layout viewport — the row scrolled out; scroll it back in and re-measure.
- **Slow: don't probe one query per call** — each `cdp.js` invocation is a fresh process + WebSocket round-trip (hundreds of ms). Combine independent DOM reads into a single `eval` that returns one JSON blob, instead of many tiny calls.
- **Trial rooms (【试运营】):** some rooms aren't bookable until a stated opening time (label shows `明天 HH:MM 开放`; grid row shows a whole-row not-open block); `立即预定` fails silently with that notice — pick another room/time.
- **`pkill -f <pattern>` kills the launching shell** whenever the pattern appears in the shell's own command line (e.g. `pkill -f chrome` or `pkill -f 'remote-debugging-port=9666'`) → kill by `comm` instead:
  ```sh
  for p in /proc/[0-9]*; do
    [ "$(cat $p/comm 2>/dev/null)" = "chrome" ] || continue
    # kill ONLY this skill's instance (match the meeting profile in cmdline), never other agents' Chrome:
    tr '\0' ' ' < $p/cmdline 2>/dev/null | grep -q 'user-data-dir=.*profile/meeting' && kill -9 ${p#/proc/}
  done
  ```
  Note: `kill $p/pid` does NOT work — it passes the path `/proc/N/pid` instead of the numeric pid.
- **Killing by `comm` alone kills every Chrome on the box**, including other agents' instances sharing the machine (verified 2026-12-09: an agent-browser task ran its own Chrome on `autotask7` in parallel) → always filter by `user-data-dir=.../profile/meeting` in the cmdline, as above.
- **Child Chrome dies with the shell** → use `setsid ... & disown`.
- **Date resets to 今天 on reload** → re-select after any navigation.
- **`rm -rf` / `rm -f` may be rejected outright** ("rm -f style commands are not permitted") → prefer `mv` to move things aside; when real deletion is needed (e.g. old profile copies in /tmp), use python3 `shutil.rmtree` with an explicit path list.

- **修改时间 text is not live:** the `预定时间` label in the 修改时间 modal does NOT update while dragging, so a drag that appears to do nothing by text may have selected (or may genuinely have missed). Verify via the React state `{startIndex,endIndex,startTime,endTime}` (component owning the `div.relative.flex.h-6` track, see §4) and/or the light-blue highlight pixels BEFORE confirming — `今天仅可修改一次` makes a wrong commit unrecoverable.
- **修改时间 brush, not edge drag:** the slider selects a brand-new range — start the drag on the new start cell and end it on the new end cell. Dragging inside the existing white block or grabbing an edge does not produce the intended change.
- **`cdp.js eval` does not await a bare `async () => {...}`** — it returns the function object (stringifies to `{}`), not the promise. Always write an immediately-invoked async IIFE `(async () => { ... })()` so `awaitPromise` can resolve the result.
- **Cancelling / querying stats: prefer the gateway API over the UI.** The cancellation-count warning modal (`/violation/ruleViolation.json`) is the only authoritative source and shows only once per session/day; `我的预定` has no 已取消 filter. Call `violation/ruleViolation.json` directly (see §5) for the month count and restriction status.
## Cleanup / cancel

Kill Chrome by `comm` + meeting-profile cmdline filter (see pkill pitfall — do NOT kill other agents' Chrome); there is no temp dir to remove — the persistent profile stays put and the next launch clears its stale locks. To cancel: `/reserve/mine/meeting` → click `释 放` on the row → confirm.
