# Wave

Минималистичный VPN-клиент для **VLESS / Xray-подписок**. Electron 32 + React + ядро sing-box 1.8.14.
Целевая платформа релиза — **macOS Catalina (10.15)**, Intel x64.

| Главная · отключено | Главная · подключено | Серверы |
| :---: | :---: | :---: |
| ![Главная, отключено](docs/screenshots/home-idle.png) | ![Главная, подключено](docs/screenshots/home-connected.png) | ![Серверы](docs/screenshots/servers.png) |

| Добавление подписки | Настройки | Тёмная тема |
| :---: | :---: | :---: |
| ![Добавление подписки](docs/screenshots/add-subscription.png) | ![Настройки](docs/screenshots/settings.png) | ![Тёмная тема](docs/screenshots/home-connected-dark.png) |

## Возможности

- **Подписки VLESS/Xray по ссылке.** Base64-список ссылок (стандартный и URL-safe base64, с переносами строк), обычный список ссылок, JSON-массив ссылок, Xray client config (`outbounds`). Имя подписки берётся из заголовка `profile-title` (включая `base64:…`), иначе из имени хоста.
- **Ручное добавление.** В одно поле можно вставить `http(s)://…` (подписка) или одну/несколько ссылок: `vless://`, `vmess://`, `trojan://`, `ss://`, `hysteria2://` / `hy2://`, `tuic://`.
- **VLESS.** TCP/RAW, WebSocket (включая early data `ed`/`eh`), gRPC, HTTP/2, HTTPUpgrade; TLS, REALITY (`pbk`, `sid`), uTLS (`fp`); `flow=xtls-rprx-vision`; переключение серверов без перезапуска конфигурации.
- **Живые данные.** Пинг через каждый сервер (Clash API delay), скорость и трафик за сессию, время подключения.
- **Подписки.** Обновление по кнопке, автообновление при запуске для подписок старше 12 часов, выбор User-Agent (v2rayNG, v2rayN, Happ, Clash Meta, Wave), аккуратное удаление с подтверждением.
- **macOS.** Подключение через системный прокси (`networksetup`: HTTP, HTTPS, SOCKS + авто-прокси); снимок прежних настроек сохраняется перед изменением и восстанавливается при отключении, выходе и даже после аварийного завершения (при следующем запуске). Одна авторизация администратора на подключение, одна на отключение.
- **Оформление.** Спокойный монохром с одним морским акцентом, светлая/тёмная/системная тема, RU-интерфейс, уважение `prefers-reduced-motion`.

## Скачать и установить (macOS Catalina, Intel)

Готовый DMG — в [GitHub Releases](https://github.com/doctorBax/wave/releases/latest):

`Wave-1.0.0-mac-x64.dmg` — только Intel x64, macOS 10.15 Catalina и новее.

1. Откройте DMG и перетащите `Wave.app` в `Applications`.
2. Сборка **не подписана Apple Developer ID** (подпись ad-hoc). При первом запуске: правый клик по `Wave.app` → **Открыть** → **Открыть**, либо «Системные настройки → Конфиденциальность и безопасность → Всё равно открыть». Из Терминала: `xattr -dr com.apple.quarantine /Applications/Wave.app`.
3. Вставьте ссылку на подписку (кнопка **+** на экране «Серверы») и нажмите большую кнопку питания.

## Как это работает

```
┌──────────────────────────── Wave.app (Electron 32, React) ─────────────────────────────┐
│  Renderer (React)  ──IPC──▶  Controller (main process)                                  │
│                              ├─ подписки: fetch → base64/JSON/ссылки → outbounds        │
│                              ├─ Engine: sing-box 1.8.14 (config.json, Clash API)        │
│                              └─ системный прокси: networksetup ↔ снимок/восстановление  │
└──────────────────────────────────────────────────────────────────────────────────────────┘
       │ 127.0.0.1:<mixed> (HTTP+SOCKS inbound)
       ▼
  sing-box 1.8.14 ── selector «proxy» ──▶ VLESS/Trojan/… outbound ──▶ сервер
       ▲ Clash API 127.0.0.1:<api>: выбор сервера (PUT /proxies/proxy),
         пинг (GET /proxies/<tag>/delay?url=…), счётчики трафика (GET /connections)
```

- Ядро sing-box запускается при старте приложения, если есть хотя бы один сервер; системный прокси на него переключается только по кнопке «Подключить». Поэтому пинг и переключение серверов работают и до подключения, а порты ядра не меняются при перезагрузке конфигурации.
- `config.json`: один inbound `mixed` на `127.0.0.1:<порт>`, selector `proxy` со всеми серверами, `route.final = proxy`, `experimental.clash_api` на `127.0.0.1:<api-порт>` со случайным секретом.
- Перед запуском ядра конфигурация проверяется `sing-box check -c config.json`.
- Доменные имена в VLESS уходят на сервер как есть (DNS решает сервер), локального DNS-хака нет.
- Все данные хранятся локально в `~/Library/Application Support/Wave/` (`state.json`, `proxy-backup.json`, `core/config.json`). Телеметрии нет.

### Почему именно эти версии

| Компонент | Версия | Причина |
| --- | --- | --- |
| Electron | **32.3.3** | Последняя ветка Electron, официально поддерживающая macOS Catalina («Catalina and up»); 33+ требуют Big Sur. Chromium 128. |
| sing-box | **1.8.14** | Последний релиз, чьи macOS-бинарники собраны с `minos 10.13` (проверено по `LC_BUILD_VERSION`). В 1.9+ минимум — macOS 11, в 1.14.9 — macOS 26. |
| electron-builder | 26.x | Сборка DMG на `macos-15-intel` в GitHub Actions; ad-hoc подпись `Wave.app` и вложенного `bin/sing-box` в `scripts/after-pack-mac.cjs`. |

## Поддерживаемые форматы и ограничения

| Формат / протокол | Поддержка |
| --- | --- |
| VLESS TCP/RAW, WS, gRPC, HTTP/2, HTTPUpgrade | ✅ |
| VLESS TLS / REALITY / uTLS / `flow=xtls-rprx-vision` | ✅ |
| VMess (WS, gRPC, HTTP/2, HTTPUpgrade, TLS) | ✅ |
| Trojan (WS, gRPC, TCP + TLS) | ✅ |
| Shadowsocks (SIP002, legacy, плагины `obfs-local`, `v2ray-plugin`) | ✅ |
| Hysteria2 (`hy2://`), TUIC v5 | ✅ |
| Xray JSON-подписка (`outbounds` с vless/vmess/trojan/shadowsocks) | ✅ |
| WireGuard | ❌ |
| VLESS `type=xhttp` / `splithttp`, mKCP, QUIC-транспорт | ❌ пропускается с причиной |
| VLESS `encryption` (ML-KEM), `headerType=http` | ❌ пропускается с причиной |
| Другие плагины Shadowsocks | ❌ пропускается с причиной |

Неподдерживаемые серверы не ломают подписку: они пропускаются, а их количество показывается в сообщении «… · пропущено: N».

**Ограничения режима подключения на macOS.** Wave использует системный прокси (HTTP/HTTPS/SOCKS на `127.0.0.1`), а не TUN-интерфейс: TUN требует привилегированного helper-а и подписи Apple Developer ID. Следствие: трафик приложений, которые уважают системный прокси (браузеры, Electron-приложения, большинство утилит), идёт через VPN; приложения, игнорирующие системный прокси, и UDP-трафик (например, QUIC/HTTP3 в браузерах — они откатываются на TCP, если UDP недоступен) идут напрямую. При подключении и отключении macOS показывает запрос пароля администратора.

**Иконка/флаги.** Названия серверов отображаются как есть; флаги-эмодзи из названий показываются на macOS.

## Проверка

Что реально прогнано в этой среде (Windows 11, Node 24):

- `npm run typecheck` — чисто (renderer + electron + tests).
- `npm test` — **28 тестов в 5 файлах**, все зелёные:
  - `links.test.ts` — разбор `vless://` (REALITY, WS+TLS+early data, gRPC, HTTPUpgrade, HTTP/2, IPv6), `vmess://`, `trojan://`, `ss://`, `hysteria2://`, `tuic://` и отказы для неподдерживаемых вариантов;
  - `subscription.test.ts` — base64 (обычный/URL-safe/без паддинга), обычный список, JSON-массив, Xray JSON, `fetchSubscription` с редиректом и `profile-title`;
  - `config.test.ts` — сборка конфига sing-box и `sing-box check` для **всех** поддерживаемых протоколов на реальном бинарнике 1.8.14;
  - `engine.e2e.test.ts` — реальный сквозной трафик: локальный HTTP-сервер подписки → разбор → `Engine` → `sing-box run` (клиент) → VLESS → локальный `sing-box`-сервер → HTTP-источник; плюс пинг через Clash API, переключение сервера на лету, перезагрузка конфига, счётчики трафика;
  - `controller.test.ts` — импорт ссылок и подписок, дедупликация одинаковых серверов из разных групп, сохранение/восстановление состояния, удаление подписки, ошибка подключения на неподдерживаемой платформе.
- `node scripts/smoke-electron.mjs` — запуск **настоящего** собранного Electron-приложения (preload, IPC, контроллер, ядро): окно открывается, прелоад-мост на месте, ссылка `vless://` добавляется через UI, ядро стартует и пишет `config.json`, состояние сохраняется, приложение чисто завершается по закрытию окна.
- `scripts/shots.mjs` — скриншоты выше сняты с реального рендера (Vite + headless Chrome).

Что **не проверено вживую** в этой среде (честно):

- Запуск DMG на реальной macOS Catalina и работа `networksetup`/запроса пароля администратора: код системного прокси macOS портирован из проверенного рабочего модуля (Dizo), но сама сборка и её запуск на Catalina требуют проверки на устройстве.
- Сборка DMG выполняется в GitHub Actions на `macos-15-intel`: workflow проверяет `LSMinimumSystemVersion=10.15`, `minos 10.13` у sing-box и минимальную ОС Electron Framework, ad-hoc подпись, содержимое DMG.
- Живой VLESS-сервер из интернета и REALITY-рукопожатие (в e2e проверен VLESS TCP без TLS на локальном сервере; конфиги с REALITY/TLS/gRPC проходят `sing-box check`).

## Разработка

Нужен Node.js 20+ (проверялось на Node 24; CI — Node 22).

```bash
npm install                 # если postinstall Electron заблокирован: node node_modules/electron/install.js
node scripts/fetch-core.mjs # скачать sing-box 1.8.14 под текущую платформу в resources/core/<plat>-<arch>/
npm start                   # собрать и запустить Electron
npm run dev:web             # превью интерфейса с demo-данными: http://127.0.0.1:5188/?demo=connected / ?demo=empty
npm test                    # vitest: юнит + e2e через настоящий sing-box
npm run typecheck
npm run build               # main + preload (esbuild) и renderer (Vite) в dist/
npm run dist:mac:x64        # только на macOS: DMG → release/Wave-<версия>-mac-x64.dmg
npm run icons               # перегенерировать build/icon.png и build/icon.icns
npm run shots               # переснять docs/screenshots/*.png (нужен Chrome; CHROME_PATH)
node scripts/smoke-electron.mjs  # смоук настоящего Electron-приложения под Windows/macOS
```

### Структура

```
electron/
  main.ts               окно, меню, IPC, жизненный цикл приложения
  preload.ts            contextBridge → window.wave
  controller.ts         состояние, подписки, подключение/отключение, пинги, автообновление
  core/config.ts        генерация config.json для sing-box 1.8.14
  core/engine.ts        запуск sing-box, Clash API: switch / delay / connections, трафик
  profiles/links.ts     парсеры share-ссылок → outbounds sing-box
  profiles/subscription.ts  разбор тела подписки (base64 / список / JSON / Xray config)
  net/fetch-sub.ts      загрузка подписки (Node fetch, напрямую, без системного прокси)
  net/sysproxy-mac.ts   networksetup: снимок / включение / восстановление + один admin-запрос
  net/sysproxy-win.ts   HKCU Internet Settings (для dev-сборки на Windows)
shared/types.ts         общие типы main ↔ renderer
src/                    React: экраны Главная / Серверы / Настройки, sheet добавления, мост, mock
tests/                  vitest: links, subscription, config (+sing-box check), engine e2e, controller
scripts/                build-main, fetch-core, make-icons, after-pack-mac, shots, smoke-electron
.github/workflows/      ci.yml (тесты) и release-macos.yml (DMG + GitHub Release по тегу v*)
```

### Релиз

```bash
git tag v1.0.0 && git push origin v1.0.0
```

Workflow `Release macOS DMG` прогоняет тесты, собирает DMG на `macos-15-intel`, проверяет минимальные версии ОС и подпись, монтирует DMG и создаёт публичный GitHub Release с вложенным `Wave-<версия>-mac-x64.dmg` (заметки — `docs/RELEASE_NOTES.md`).

## Приватность

Wave не отправляет телеметрию и не имеет серверов. Наружу уходят только: запросы подписок по указанным вами URL (напрямую, с выбранным User-Agent) и трафик через выбранный вами VPN-сервер. Настройки и серверы лежат локально в `~/Library/Application Support/Wave/`.

## Лицензия

MIT (см. [LICENSE](LICENSE)). В состав входит немодифицированный бинарник sing-box 1.8.14 под GPL-3.0-or-later — подробности в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
