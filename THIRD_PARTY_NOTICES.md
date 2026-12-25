# Сторонние компоненты

## sing-box

Wave запускает немодифицированный бинарник **sing-box v1.8.14** (https://github.com/SagerNet/sing-box/releases/tag/v1.8.14), распространяемый под лицензией **GPL-3.0-or-later**. Исходный код ядра доступен в репозитории проекта: https://github.com/SagerNet/sing-box (тег `v1.8.14`).

Бинарник скачивается скриптом `scripts/fetch-core.mjs` из официального релиза на GitHub и упаковывается в приложение без изменений.

## Electron

Wave использует Electron 32.3.3 (https://github.com/electron/electron), лицензия MIT. Electron включает Chromium (BSD-стиль) и Node.js (MIT).

## React

React 19 (https://github.com/facebook/react), лицензия MIT.

## Инструменты сборки

Vite, esbuild, TypeScript, Vitest, electron-builder, Playwright — только на этапе разработки и сборки; в состав приложения не входят.
