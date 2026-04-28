# mycodex

`mycodex` is a lightweight Codex-style workspace focused on one core idea: you can keep the same UI and switch the underlying large model whenever you want.

## What it does

- Chat-style coding workspace with multiple saved sessions
- Provider switching for `OpenAI`, `OpenRouter`, `DeepSeek`, `Anthropic`, `Gemini`, and `Ollama`
- Per-session conversation history stored locally in the browser
- System prompt and workspace brief fields for repo-specific instructions
- Local proxy server so browser requests do not need direct cross-origin access
- Streaming responses in the UI
- Provider connectivity test button
- Built-in workspace tools: inspect, read, write, search, shell, and project index

## Run

```bash
npm run dev
```

Then open `http://localhost:3010`.

## Architecture

- `server.js`: static file server plus provider adapters
- `public/app.js`: session state, tool actions, streaming UI logic, and request flow
- `public/styles.css`: layout and visual system

## Extending providers

To add another model vendor:

1. Add a new provider entry in `public/app.js`
2. Add a matching adapter function in `server.js`
3. Route it from `dispatchChat()`

This keeps the product UX stable while the model backend stays replaceable.
