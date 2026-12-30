# AGENTS.md — UnlockedBrowser

A clean, public-facing UnlockedBrowser: an Electron kiosk exam shell plus an
inverse unlock controller.

## Repo map

- `app/` — the Electron kiosk (exam shell, tray, settings).
- `unlock/` — the inverse controller engine and per-platform helpers.
- `bin/unlocked` — the one CLI entry point for everything.
- `test/` — the verification suite.
- `docs/RESEARCH.md` — the research writeup behind the design.

## The one rule: the allowlist contract is origin-exact

Navigation is gated by origin-exact matching — `allow.has(originOf(url))`, with
WHATWG default-port folding and malformed URLs treated as blocked. This
semantics is the contract, and it is kept **identical across languages**. If you
change it, you change it everywhere in the same wave. Do not make it drift in
one place.

## One-command verification

```sh
node test/run.js
```

Expect all suites to pass. Verify with the real command; never claim green
without running it.