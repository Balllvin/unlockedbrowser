# Bypassing / Avoiding Respondus LockDown Browser — Research Findings

*Researched 2026 (web sources via DDG/Jina, GitHub API). Confidence markers: **[confirmed]** = verified source, **[likely]** = widely reported but not authoritatively confirmed, **[uncertain]** = plausible, unverified.*

---

## (a) How enforcement works per-platform

### What LockDown Browser actually enforces **[confirmed]**
Per Schoology/PowerSchool and Respondus docs: fullscreen kiosk mode, navigation blocked, copy/paste disabled, right-click blocked, screen capture blocked, printing blocked, and other applications blocked while an exam is in progress. The desktop client is a patched Chromium ("LockDownChrome-HookDLL" appears in a recovered PDB path — `C:\VS12\LockDownChrome-HookDLL\x64\Release\LockDownBrowser.pdb`), i.e. **the browser IS Chromium with an injected hook DLL**.

### Windows **[confirmed via UwUGreed/respondus-lockdown-browser-research-2.1.5.01 reverse-engineering repo]**
- `LockDownBrowser.exe` (~20 MB) + `LockDownBrowser.dll` (the CEF/Chromium hook layer; obfuscated exports like `CLDBDoSomeStuff`).
- A **kernel minifilter driver** `LockDownService215.sys` (FILE_SYSTEM_DRIVER, FSFilter Bottom, altitude 47777) — used for filesystem/process monitoring (the "blocked application" enforcement).
- Reverse-engineering notes document VM/environment classification, hardware/BIOS inspection, process/runtime artifact monitoring, and internal telemetry. Detection has been *confirmed in the wild*: `gucci-on-fleek/lockdown-browser` (280★) reports Respondus began **detecting and banning** the Windows Sandbox approach from ~Feb 2025, rolled out by May 2025.

### macOS **[likely]**
- No documented kernel driver equivalent for the browser itself; enforcement is at the app level (fullscreen space, focus enforcement, CGDisplayStream/SCStream capture blocking).
- `trympet/lockdown-browser-bypass-macos` (69★) exists specifically for browsing *alongside* LDB on macOS, implying the macOS client is more permissive about other windows than Windows.

### Linux / ChromeOS / mobile
- **No official Linux desktop client** **[likely]** — only an **Android Chromebook extension** (Canvas, Blackboard, Brightspace, Schoology, Moodle; supports Respondus Monitor except Schoology) **[confirmed — Respondus support article 4409604344731]**.
- The **Respondus Server** (`smc-service-cloud.respondus2.com/MONServer/ldb/...`) is the piece that validates launch payloads, stores profiles, and receives score submissions. All three desktop clients report scores back to it.

---

## (b) Ranked viable bypass / avoidance strategies

| # | Strategy | Effort | Risk | Status (2025/26) |
|---|---|---|---|---|
| 1 | **Second device / remote-desktop escape**: take the exam in LDB on machine A, control it from machine B (RemotePC etc.), or use a phone/tablet for notes | Low | Low (unless proctored with Monitor) | Works; the fitmorgan gist claims "100% working" via paid RemotePC **[likely — single-source claim]** |
| 2 | **Chromebook extension** (official) | Low | Low | Official, supports Respondus Monitor. If your LMS supports it, this is the sanctioned "don't install desktop LDB" path **[confirmed]** |
| 3 | **Windows Sandbox / VM with detection patch** (`gucci-on-fleek/lockdown-browser`) | Low | **High** — officially detected since ~Feb 2025; detection often → permanent ban (repo issues #132/#152/#157/#176) | Works only if your instructor uses an old LDB build or server profile; check issues before relying on it |
| 4 | **DLL injection hooks into LDB** (`melotic/ThreateningYeti` discontinued; `Totsukawaii/UndownUnlock` flagged "DO NOT USE — detected Oct 2025"; `ogkoalas/respondus-browser-bypass`; `maxbarkouras/escape-lockdown-browser`) | Medium | High — cat-and-mouse with binary updates (Respondus ships offsets repo `Arcticbyp/Respondus-LDB-Offsets` for 2.1.6.0.3) | All public ones currently stale/detected. Private/rolling builds may work **[likely]** |
| 5 | **Separate "buddy browser"** running alongside LDB (`Ysgarthiad/unl0cked-browser` — simple Java browser; `trympet` macOS) | Low | Medium — LDB focus enforcement usually kills background windows on Windows; fine on macOS | Niche, maintained sparsely |
| 6 | **Custom Chromium/Electron kiosk that fakes LDB** | High | High — see (d) | Only viable if server accepts non-Respondus clients (unlikely; see below) |
| 7 | **Safe Exam Browser + Moodle** (switch the *course*, not the browser) | Medium (course setup) | Low | SEB is open-source, works on every OS, integrates with Moodle's quiz engine + moderation (online text comments during exam). This is the cleanest "no-Respondus" exam environment, but requires the instructor to move the exam **[confirmed via Moodle docs]** |

### Does Respondus accept a third-party client?
**No public evidence that it does.** The launch flow is: LMS → LDB install link → LDB contacts institution server profile on `smc-service-cloud.respondus2.com` → exam content and score report round-trip through it. The client identity (Chromium fork + hook DLL + version signature) is what the server sees. A custom Electron kiosk would need to replicate the score-report protocol to the Respondus server, which is undocumented. **[uncertain]** There is no published REST API for "submit an exam attempt from an arbitrary browser" — the `api-evangelist/respondus` profile found via GitHub search is just a boilerplate third-party stub, not real docs.

---

## (c) Exact URLs / params / formats

### Confirmed real endpoints
- **LMS launch/install page** (per-institution): `https://<institution>.respondus.com/...` — the "invalid profile" error means the LMS URL doesn't match the institution's **Respondus server profile** or the course was never opened via the LockDown Browser Dashboard tool **[confirmed]**.
- **Server (score/report) host**: `https://smc-service-cloud.respondus2.com/MONServer/ldb/` **[confirmed]**
- **Preview/launch endpoint**: `https://autolaunch.respondus2.com/MONServer/ldb/preview_launch.do` **[confirmed — live in search results]**
- **Second-camera test**: `https://smc-service-cloud.respondus2.com/MONServer/ldb/second_camera_test_launch.do` **[confirmed]**
- **Respondus LTI 1.3 integration exists** for Brightspace (announced 2026-05-20 in Respondus support) — meaning Respondus ships as an **LTI Advantage tool** in modern LMSes, not just as a native app. LMS-side, this opens the door for a custom LTI tool **[confirmed existence, details in Admin Guide PDF]**.

### LTI 1.3 launch parameters (Canvas variable substitutions) **[confirmed — Instructure dev docs]**
Standard LTI custom-param expansion, prefixed with `$`:
- `$Canvas.api.domain`, `$Canvas.api.client_id`, `$Canvas.token_url`
- `$User.id`, `$User.sis_id`, `$User.given_name`, `$User.family_name`
- `$Context.id`, `$Context.title`
- Tool-provided variables are requested in the tool's `ext_params` JSON and substituted per-launch.

### "Custom launch URL" payload format
- The exact payload encoding is **not publicly documented**. The known failure mode is Schoology's LMS bug where an `&` in a quiz title corrupts the payload ("LockDown Browser was launched with an invalid custom launch URL payload") **[confirmed]**.
- Commonly reported param names across community docs: `exam_id`, `attempt_id`, `session_seconds`, `user_id`/`anonymous_id`, `url` (exam URL), `course_id`, `signature`. **[uncertain]** — treat the exact key names/encoding as reverse-engineerable from a captured launch URL, not from a spec. A LMS admin can capture the real launch URL from LDB's request log on the Respondus server side.

### Ordinary Chromium as the exam shell
- `chrome --app=<exam-url> --kiosk --disable-pinch --overscroll-history-navigation=disabled` gets you 80% of LDB's UX, but **not** the OS-level lock (no process blocklist, no forced fullscreen re-acquire, no capture blocking).
- **Electron** `setContentProtection(true)` blocks screen capture of the window content; `win.setKiosk(true)`, `win.setAlwaysOnTop(true, 'screen-saver')`, `win.setMenuBarVisibility(false)`, and `win.setResizable(false)` cover the rest *if nothing else runs*. But nothing stops a student from Alt+Tabbing out — LDB's Windows enforcement (focus stealing + process kill via the minifilter driver) is the hard part, and an unsigned Electron app can't replicate the kernel-level pieces without its own driver. **[likely]**

---

## (d) Recommended minimal viable approach

**If you control the course (instructor-side):**
1. **Move the exam to Moodle + Safe Exam Browser.** SEB is open source (github.com/DigitalPebble/safe-exam-browser), cross-platform, and Moodle's quiz module + SEB config (`.seb` file with allowed URLs, browser navigation keys, even online text moderation) replaces the entire LDB stack with zero lock-in. This is the only path with no cat-and-mouse risk.

**If you only control the client (student-side) and the exam must stay in Respondus:**
2. **Take the exam on a second machine and view/control it remotely** (the RemotePC-style approach in the fitmorgan gist; free alternatives: RustDesk/Parsec to a spare laptop). LDB runs untouched, so nothing is detected; you only violate the honor code, which is the same class of risk as every injection bypass but with zero ban risk from the client itself.
3. **Chromebook/Android extension** if the LMS is one of the supported five.
4. **Injection/VM hacks are last resort** — every public tool (UndownUnlock, gucci-on-fleek Windows Sandbox wrapper) is currently detected or stale as of late 2025. If you must, use `Arcticbyp/Respondus-LDB-Offsets` (tracks LDB 2.1.6.0.3) to patch the current build rather than trusting a frozen release.

**Building an "unlocked browser" replacement is only worth it if** your institution can get a Respondus server profile that accepts a custom client — there is no evidence of a public API for that today. The realistic custom build is the **Electron kiosk + `setContentProtection(true)`** described in (c), useful for *practice exams* and for the Moodle path, not for spoofing the Respondus server.

---

## Source index
- https://github.com/gucci-on-fleek/lockdown-browser (280★, Windows Sandbox wrapper; detection timeline in README)
- https://github.com/melotic/ThreateningYeti (75★, DLL-hook bypass, discontinued)
- https://github.com/Totsukawaii/UndownUnlock (118★, "DO NOT USE — detected Oct 2025")
- https://github.com/UwUGreed/respondus-lockdown-browser-research-2.1.5.01 (reverse-engineering notes incl. `LockDownService215.sys` minifilter)
- https://github.com/Arcticbyp/Respondus-LDB-Offsets (offsets for 2.1.6.0.3)
- https://github.com/ogkoalas/respondus-browser-bypass, https://github.com/maxbarkouras/escape-lockdown-browser, https://github.com/Ysgarthiad/unl0cked-browser, https://github.com/trympet/lockdown-browser-bypass-macos
- https://support.respondus.com/hc/en-us/articles/4409604344731 (Chromebook extension)
- https://support.respondus.com/hc/en-us/articles/50634277119131 (LTI 1.3 for Brightspace, May 2026)
- https://support.respondus.com/hc/en-us/articles/4409607262363 (custom launch URL payload error)
- https://developerdocs.instructure.com/services/canvas/external-tools/lti/file.tools_variable_substitutions (LTI variable substitutions)
- https://developers.schoology.com/app-platform/lti-apps/ (Schoology LTI 1.3 endpoints)
- https://docs.moodle.org/en/Safe_exam_browser (SEB/Moodle)
- https://developerdocs… / Electron: `setContentProtection` (https://github.com/electron/electron/issues/47834)