# Lampa в Docker + свой прокси TMDB через SOCKS5

Всё, что относится к Docker, лежит в `docker/` и `.github/workflows/docker.yml`.
Исходники Lampa (`src/`, `gulpfile.js`, …) не меняются, поэтому обновления из
`yumata/lampa-source` вливаются без конфликтов.

## Как это работает

```
GitHub Actions (каждые 6 ч)
  ├─ fetch yumata/lampa-source → merge в main форка
  └─ если были изменения: build → ghcr.io/<owner>/lampa-web, ghcr.io/<owner>/lampa-tmdb-proxy
                                   (linux/amd64 + linux/arm64, теги latest и sha-xxxxxxx)

Целевой хост: docker compose pull && docker compose up -d

Браузер/ТВ ──► web (nginx :8080)
                 ├─ /            статика Lampa
                 ├─ /lampa-docker.js  runtime-конфиг: отключает прокси CUB, включает свой
                 └─ /tmdb/https://api.themoviedb.org/...  ─► tmdb-proxy ─► SOCKS5 ─► TMDB
                    /tmdb/https://image.tmdb.org/...     (постеры и ответы API кэшируются в nginx)
```

| Образ | Что внутри |
|---|---|
| `lampa-web` | Сборка как `gulp pack_github` (`docker/web/build.js`) + nginx unprivileged |
| `lampa-tmdb-proxy` | `docker/tmdb-proxy/server.js`: префиксный прокси, только `api.themoviedb.org` и `image.tmdb.org`, наружу через SOCKS5 |

`lampa-docker.js` при первом открытии прописывает в настройки клиента
(`localStorage`): `proxy_tmdb=true`, `tmdb_proxy_api` и `tmdb_proxy_image` = `<адрес страницы>/tmdb`,
и выставляет `lampa_settings.disable_features.install_proxy = true`, чтобы встроенный
прокси CUB (`apitmdb.cub.best`, `imagetmdb.com`) не перехватывал запросы.
При `LAMPA_TMDB_PROXY_LOCK=true` (по умолчанию) это делается при каждой загрузке,
а пункты прокси TMDB убираются из меню настроек — любой, кто открыл ваш адрес,
работает с TMDB только через ваш SOCKS5. При `false` ручные настройки клиента сохраняются.

Ещё `lampa-docker.js` (при `LAMPA_TORRENTS_UNLOCK=true`, по умолчанию) выставляет
`parser_use=true`, если на устройстве этот ключ ещё не задан. Android-клиент Lampa из RuStore
без этого ключа прячет разделы «Парсер» и «TorrServer» (`src/app.js`). Выбор, сделанный
пользователем в настройках, не перезаписывается.

## Разовая настройка GitHub

1. Создать свой репозиторий: **Fork** `yumata/lampa-source` (публичный) или пустой
   приватный репозиторий.
2. Перенаправить локальный клон:
   ```bash
   git remote rename origin upstream
   git remote add origin git@github.com:<you>/lampa-source.git
   git push -u origin main
   ```
3. В форке: вкладка **Actions** → включить workflows (в форках они выключены по умолчанию,
   расписание тоже нужно разрешить).
4. **Settings → Actions → General → Workflow permissions** → *Read and write permissions*.
5. Запустить workflow вручную: Actions → *Sync upstream and build Docker images* → *Run workflow*.
6. Образы появятся в **Packages** профиля. По умолчанию они приватные:
   либо сделать пакет публичным (Package settings → Change visibility),
   либо на целевом хосте выполнить `docker login ghcr.io` с PAT, у которого есть право `read:packages`.

## Целевой хост

```bash
mkdir lampa && cd lampa
# скопировать сюда docker/docker-compose.yml и docker/.env.example
cp .env.example .env && nano .env      # GHCR_OWNER, SOCKS_PROXY
docker compose pull
docker compose up -d
```

Обновление: `docker compose pull && docker compose up -d`
(можно повесить на cron или использовать watchtower).

Откат на конкретную сборку: `LAMPA_TAG=sha-xxxxxxx` в `.env`.

## Переменные

| Переменная | Сервис | По умолчанию | Описание |
|---|---|---|---|
| `SOCKS_PROXY` | tmdb-proxy | пусто | `socks5h://user:pass@host:port`; пусто — напрямую |
| `SOCKS_REMOTE_DNS` | tmdb-proxy | `true` | `socks5://` автоматически становится `socks5h://`: DNS резолвит SOCKS-сервер |
| `ALLOWED_HOSTS` | tmdb-proxy | `api.themoviedb.org,image.tmdb.org` | куда разрешено проксировать |
| `UPSTREAM_TIMEOUT_MS` | tmdb-proxy | `20000` | таймаут запроса к TMDB |
| `LOG_REQUESTS` | tmdb-proxy | `false` | лог каждого запроса |
| `LAMPA_TMDB_PROXY` | web | `true` | `false` — вернуть поведение оригинальной Lampa |
| `LAMPA_TMDB_PROXY_LOCK` | web | `true` | принудительный режим: каждый клиент всегда через ваш прокси, настройки прокси скрыты |
| `LAMPA_TMDB_PROXY_URL` | web | `<origin>/tmdb` | адрес прокси для клиентов |
| `TMDB_IMAGE_CACHE_SIZE` | web | `1g` | лимит кэша постеров |
| `TMDB_API_CACHE_TTL` | web | `30m` | сколько хранить ответы API TMDB (`10m`, `1h`, `1d`) |
| `TMDB_API_CACHE_SIZE` | web | `200m` | лимит кэша API |
| `TMDB_PROXY_UPSTREAM` | web | `tmdb-proxy:8080` | адрес сервиса прокси для nginx |

## Ограничения

- Через SOCKS идёт только TMDB. Остальные обращения Lampa (`cub.best`: аккаунт, гео,
  плагины, CUB-источник) остаются как в оригинале.
- `docker/web/build.js` повторяет пайплайн из `gulpfile.js`. Если upstream
  поменяет сборку (плагины rollup, плейсхолдеры), этот файл нужно поправить.
- Если upstream добавит свой `.github/workflows/*`, слияние через `GITHUB_TOKEN`
  упадёт (нужно право `workflows`) — тогда смержить вручную.
