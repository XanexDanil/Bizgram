# tg-custom-client

Десктопный Telegram-клиент на базе **Rust + Tauri v2 + React/TypeScript** с изолированными сессиями **TDLib**, локальным прокси-ядром **sing-box** и встроенной панелью **Bot Studio** (Bot API + ИИ-роутер на Gemini).

## Требования перед запуском

1. **Rust** (`rustup`), **Node.js** (18+) и системные зависимости Tauri v2 (WebView2 на Windows, WebKitGTK на Linux, Xcode CLT на macOS).
2. **Бинарники в `src-tauri/binaries/`**:
   - **TDLib**: скомпилируйте `tdlib/td` в режиме Release и положите `tdjson.dll` (Windows), `libtdjson.so` (Linux) или `libtdjson.dylib` (macOS) в `src-tauri/binaries/`.
   - **sing-box**: скачайте релиз `sing-box` и положите с суффиксом целевой платформы (для `externalBin` в Tauri v2), например:
     - Windows: `src-tauri/binaries/sing-box-x86_64-pc-windows-msvc.exe`
     - Linux: `src-tauri/binaries/sing-box-x86_64-unknown-linux-gnu`
     - macOS (Apple Silicon): `src-tauri/binaries/sing-box-aarch64-apple-darwin`

## Запуск в режиме разработки

```bash
npm install
npm run tauri dev
```

## Сборка релиза

```bash
npm run tauri build
```
