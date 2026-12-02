#!/bin/sh
# Генерирует /tmp/lampa/lampa-docker.js из переменных окружения.
# Скрипт подключается в index.html раньше приложения (см. docker/web/build.js).
#
#   LAMPA_TMDB_PROXY=true|false   включить свой прокси TMDB вместо встроенного прокси CUB
#   LAMPA_TMDB_PROXY_URL=...      адрес прокси; по умолчанию <origin страницы>/tmdb
#   LAMPA_TMDB_PROXY_LOCK=true    принудительно: настройки прокси скрыты и перезаписываются при каждой загрузке
#   LAMPA_TORRENTS_UNLOCK=true    включить парсер (parser_use=true) на устройствах, где он ещё не задан;
#                                 снимает скрытие «Парсер»/«TorrServer» в клиенте из RuStore
set -eu

OUT_DIR=/tmp/lampa
OUT_FILE="$OUT_DIR/lampa-docker.js"

mkdir -p "$OUT_DIR"

# src/app.js отключает торренты (torrents_use=false) в Android-клиенте из RuStore, пока в
# localStorage нет ключа parser_use. Скрипт грузится раньше app.js, поэтому достаточно задать
# ключ до старта приложения. Значение, выбранное пользователем, не трогаем.
append_torrents_unlock() {
    case "$(echo "${LAMPA_TORRENTS_UNLOCK:-true}" | tr '[:upper:]' '[:lower:]')" in
        1|true|yes|on) ;;
        *)
            echo "40-lampa-config: torrents unlock disabled"
            return 0
            ;;
    esac

    cat >> "$OUT_FILE" <<'EOF'
(function(){
    try {
        if(window.localStorage.getItem('parser_use') === null) window.localStorage.setItem('parser_use', 'true');
    }
    catch(e){
        console.warn('lampa-docker', e);
    }
})();
EOF

    echo "40-lampa-config: torrents unlock enabled"
}

case "$(echo "${LAMPA_TMDB_PROXY:-true}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) enabled=1 ;;
    *)             enabled=0 ;;
esac

if [ "$enabled" = 0 ]; then
    echo "/* lampa-docker: TMDB proxy disabled (LAMPA_TMDB_PROXY=${LAMPA_TMDB_PROXY:-}) */" > "$OUT_FILE"
    echo "40-lampa-config: TMDB proxy disabled"
    append_torrents_unlock
    exit 0
fi

url="${LAMPA_TMDB_PROXY_URL:-}"

case "$url" in
    *\"*|*\\*|*\'*|*"<"*|*">"*)
        echo "40-lampa-config: LAMPA_TMDB_PROXY_URL contains forbidden characters" >&2
        exit 1
        ;;
esac

if [ -n "$url" ]; then
    url_js="\"${url%/}\""
else
    url_js="location.protocol + '//' + location.host + '/tmdb'"
fi

case "$(echo "${LAMPA_TMDB_PROXY_LOCK:-true}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) lock=true ;;
    *)             lock=false ;;
esac

cat > "$OUT_FILE" <<EOF
/* lampa-docker: generated at container start */
(function(){
    var LOCK = $lock;
    var s    = window.lampa_settings = window.lampa_settings || {};

    // Не запускать встроенный прокси CUB (src/core/tmdb/proxy.js) — он перекрывает свой прокси
    s.disable_features = s.disable_features || {};
    s.disable_features.install_proxy = true;

    try {
        var base = $url_js;
        var ls   = window.localStorage;
        var mark = 'lampa_docker_tmdb_proxy';
        var prev = ls.getItem(mark);

        ['tmdb_proxy_api', 'tmdb_proxy_image'].forEach(function(key){
            var cur = ls.getItem(key);

            // LOCK: всегда наш адрес; иначе — только если пользователь не задал свой
            if(LOCK || !cur || cur === prev) ls.setItem(key, base);
        });

        if(LOCK || prev !== base) ls.setItem('proxy_tmdb', 'true');

        ls.setItem(mark, base);
    }
    catch(e){
        console.warn('lampa-docker', e);
    }

    // LOCK: прячем настройки прокси TMDB в меню, чтобы их нельзя было выключить
    if(LOCK){
        var tries = 0;
        var timer = setInterval(function(){
            var L = window.Lampa;

            if(L && L.Settings && L.Settings.listener){
                clearInterval(timer);

                L.Settings.listener.follow('open', function(e){
                    if(e.name == 'tmdb'){
                        e.body.find('[data-name="proxy_tmdb"], [data-name="proxy_tmdb_auto"], [data-parent="proxy"]').remove();
                    }
                });
            }
            else if(++tries > 600) clearInterval(timer);
        }, 100);
    }
})();
EOF

echo "40-lampa-config: TMDB proxy enabled (${url:-<origin>/tmdb}), lock=$lock"

append_torrents_unlock
