# UnlockedBrowser — unlock controller

> **LockDown Browser locks the computer; UnlockedBrowser unlocks it.**
> The controller (`unlock/controller.js`) is the **unlock engine**; the kiosk
> (`app/main.js`, Electron) is the **lock**.

Respondus LockDown Browser's entire job is to take a general-purpose computer
and turn it into a locked-down exam appliance: fullscreen, no other apps, no
free browsing, no escape hatches. UnlockedBrowser runs that idea in **reverse**:
the default state of the machine is *unlocked* — free web access, any app you
want — and the kiosk lockdown is something you opt into (per exam) and can
opt back out of at any time.

## The inverse philosophy

| Respondus LockDown Browser | UnlockedBrowser |
|---|---|
| Installs a patched Chromium + kernel minifilter | Stock Electron (real Chromium), zero patches |
| Locks the machine for the exam | Unlocks the machine by default; locks only when you ask |
| Blocklist of "forbidden" apps (enforced by kernel) | Curated "allowed here" app list (enforced by *you*, not a driver) |
| No way out until the exam ends | `unlock all` clears every restriction we manage, instantly |
| Vendor lock-in (Respondus account, cloud score reporting) | MIT, local state file, no account, no telemetry |

The `unlock/` directory is the controller that drives both directions:

- **Unlock direction** (`unlock all`, `unlock apps`): record that the system is
  unlocked, and show which of the apps LDB *would* have blocked are actually
  running here (they're allowed).
- **Lock direction** (`unlock lock <url>`, `unlock relock`, `unlock watch`):
  spawn the Electron kiosk (`app/main.js`) as a child process and keep it
  alive, so the machine behaves like LDB during an exam.

## Usage

Everything is pure Node stdlib — no npm deps, no build step.

```sh
# Report current state (unmanaged / unlocked / locked)
node unlock/controller.js status

# Clear every restriction the controller manages (write unlocked state)
node unlock/controller.js unlock all

# Start the kiosk lockdown for an exam URL (spawns Electron child)
node unlock/controller.js unlock lock "https://quiz.mycourse.edu/exam/123"

# Re-assert the kiosk lock with the last exam URL from the state file
node unlock/controller.js unlock relock

# List the curated "blocked by LDB but allowed here" apps + which are running
node unlock/controller.js unlock apps

# Reliability loop: poll state, respawn the kiosk if it dies
node unlock/controller.js unlock watch --interval 10
```

The controller also accepts the shorthand form (`controller.js status` without
the leading `unlock`).

## State file

The shared source of truth between the controller and the `watch` loop:

```
~/.local/state/unlockedbrowser/system.json
```

Unlocked shape:

```json
{ "unlocked": true, "ts": "2026-05-02T12:00:00.000Z", "platform": "linux" }
```

Locked shape:

```json
{ "unlocked": false, "ts": "...", "examUrl": "https://...", "pid": 1234 }
```

On macOS the controller reads/writes
`~/Library/Application Support/UnlockedBrowser/system.json`; on Windows
`%LOCALAPPDATA%\UnlockedBrowser\system.json` (both are structurally complete
stubs — see below).

## Platform modules

- `platform-linux.js` — **real** on a headless Linux box: real `ps`-based
  process detection for the curated app list, real state-file management. With
  no desktop session, GUI-level "unlock" actions are printed as honest hints,
  not faked.
- `platform-darwin.js` — structurally complete stub (same state-file API, same
  curated app list). The real macOS wiring (`ps -Aco comm=`, Dock defaults,
  Stage Manager) is marked TODO and needs a GUI session.
- `platform-win32.js` — structurally complete stub. The real Windows unlock is
  removing the kiosk group policies / LockDownService minifilter; exact
  commands are printed by `systemHints()`.

The controller picks the module via `process.platform` — no config needed.

## Honesty notes

The kiosk *cannot* fully replicate LDB without a kernel driver: on Linux a
plain Electron window can't force-reacquire focus when you Alt-Tab out, and
can't kill sibling processes. That's a documented limitation (see
`../README.md` and `docs/RESEARCH.md`), not a bug in the controller. The
practical answer for strictly proctored exams is still a second machine or
Moodle + Safe Exam Browser.

## Layout

- `unlock/controller.js` — the unlock engine CLI (this directory)
- `unlock/platform-linux.js` — Linux platform module (real ps detection)
- `unlock/platform-darwin.js` — macOS platform module (stub)
- `unlock/platform-win32.js` — Windows platform module (stub)
- `app/main.js` — the Electron kiosk (the lock)