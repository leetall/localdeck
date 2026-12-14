# Contributing to LocalDeck

Thank you for your interest in contributing to **LocalDeck**!

## Guiding Principles

1. **Zero external runtime dependencies** — Keep LocalDeck pure Node.js built-ins so it stays instant, portable, and easy to audit.
2. **Cross-platform by default** — Changes to port probing, process management, or browser launching should work across Windows, macOS, and Linux.
3. **Never commit personal data** — `registry.json` and `.app-profile*` are git-ignored; keep all examples generic.

## Development Setup

```bash
git clone https://github.com/leetall/localdeck.git
cd localdeck
npm run check
npm run serve
```

Then open `http://localhost:3099`.

## Pull Requests

- Keep PRs focused and small.
- Run `npm run check` before opening a PR.
- If adding support for a new framework in `lib/registry.js`, describe how the framework is detected and tested.
