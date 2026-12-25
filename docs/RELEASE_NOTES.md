# Wave 1.0.0

Первый публичный релиз: VPN-клиент для VLESS/Xray-подписок на macOS Catalina (Intel x64).

## Файл

- `Wave-1.0.0-mac-x64.dmg` — Intel (x64), macOS 10.15 Catalina и новее.

## Установка

1. Скачайте DMG и откройте его.
2. Перетащите `Wave.app` в папку `Applications`.
3. Сборка подписана ad-hoc (без Apple Developer ID). При первом запуске: правый клик по `Wave.app` → «Открыть» → «Открыть», либо в «Системных настройках → Конфиденциальность и безопасность» нажмите «Всё равно открыть». Альтернатива из Терминала: `xattr -dr com.apple.quarantine /Applications/Wave.app`.

## Что внутри

- Подписки VLESS/Xray по URL: base64-список ссылок, обычный список ссылок, JSON-массив ссылок, Xray client config (`outbounds`).
- Ручное добавление: `vless://`, `vmess://`, `trojan://`, `ss://`, `hysteria2://` / `hy2://`, `tuic://` (по одной ссылке в строке).
- VLESS: TCP/RAW, WebSocket, gRPC, HTTP/2, HTTPUpgrade; TLS, REALITY, uTLS; `flow=xtls-rprx-vision`; early data для WebSocket.
- Ядро sing-box 1.8.14 (последний релиз, чьи macOS-бинарники собраны под macOS 10.13).
- Режим подключения на macOS — системный прокси (`networksetup`, HTTP/HTTPS/SOCKS на 127.0.0.1). При подключении и отключении macOS может запросить пароль администратора.
- Переключение серверов на лету, реальный пинг через выбранный сервер, скорость и трафик за сессию, автообновление подписок, RU-интерфейс, светлая/тёмная/системная тема.

## Ограничения

- Нет TUN-режима: приложения, игнорирующие системный прокси, и UDP-трафик идут мимо туннеля.
- Ядро sing-box 1.8.14 не умеет XHTTP, mKCP, QUIC-транспорт, VLESS `encryption` (ML-KEM) и `headerType=http` — такие серверы пропускаются с указанием причины.
- Сборка только под Intel x64; Apple Silicon запускает её через Rosetta, если она установлена.
