# UnlockedBrowser

**LockDown Browser locks the computer down. UnlockedBrowser unlocks it.**

UnlockedBrowser is an open-source, cross-platform take on the Respondus
LockDown Browser idea. It comes in two halves:

- **A kiosk exam shell** — a stock-Chromium, fullscreen, allowlist-gated exam
  browser that does the job a lockdown browser does: no address bar, no tabs,
  no menus, navigation restricted to an allowlist.
- **An inverse unlock controller** — the opposite philosophy. Instead of
  locking the machine down for one exam, it unlocks free web access, detects and
  runs the applications a lockdown browser would block, and can re-assert the
  kiosk if it dies.

The honest conclusion behind the project (full writeup in
[`docs/RESEARCH.md`](docs/RESEARCH.md)): there is no supported public API for a
third-party LockDown client, and the community injection/VM workarounds are
detected or stale. So rather than fight a patched Chromium fork and a kernel
driver, UnlockedBrowser replaces its *job* with stock Chromium and inverts the
lockdown philosophy with a plain controller.

## Quickstart

```sh
node bin/unlocked kiosk <url>     # locked fullscreen exam kiosk
node bin/unlocked unlocked <url>  # fully unlocked, free browser (inverse)
node bin/unlocked unlock all      # unlock the whole computer (state + hints)
node bin/unlocked test            # run the test suite
```

## What lives where

- `app/` — the Electron kiosk: a stock-Chromium exam shell plus a system tray
  and a settings page.
- `unlock/` — the inverse controller engine: the free-unlock / unlock-everything
  logic and its per-platform helpers.
- `bin/unlocked` — the single CLI entry point that ties it together.
- `test/` — the verification suite (`node test/run.js`).

## Architecture, honestly

The core that ships publicly is a small, readable Node/Electron codebase: an
Electron kiosk app and a JS controller. The faster hot paths were also
re-implemented in other languages — a Rust enforcement core, a hand-rolled C
DevTools-Protocol bridge, a C HTTP proxy, and Go/Python tiers proving the
allowlist semantics travel across languages unchanged — but those speed lanes
live in the private full repo, not here. This public repo is the clean,
human-facing surface: one entry point (`bin/unlocked`), the research, and the
tests.

## Research

See [`docs/RESEARCH.md`](docs/RESEARCH.md) for the findings behind the design:
what LockDown Browser actually is under the hood, why there is no public
third-party client, and why replacing its job is more reliable than fighting it.

## License

MIT. See [LICENSE](LICENSE).