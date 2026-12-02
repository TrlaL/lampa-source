/**
 * Мини-прокси TMDB в формате, который понимает Lampa (поле «свой прокси TMDB»):
 *
 *   GET /<что-угодно>/https://api.themoviedb.org/3/movie/550?api_key=...
 *   GET /https://image.tmdb.org/t/p/w300/abc.jpg
 *
 * Запрос уходит к TMDB по HTTPS через SOCKS5 (SOCKS_PROXY) или напрямую, если SOCKS_PROXY пуст.
 * Разрешены только хосты из ALLOWED_HOSTS, иначе это был бы открытый прокси.
 *
 * Переменные окружения:
 *   PORT                 порт (8080)
 *   SOCKS_PROXY          socks5h://user:pass@host:1080  (socks5h = DNS через прокси)
 *   SOCKS_REMOTE_DNS     true — socks5:// трактуется как socks5h:// (DNS на стороне прокси)
 *   ALLOWED_HOSTS        api.themoviedb.org,image.tmdb.org
 *   UPSTREAM_TIMEOUT_MS  таймаут запроса к TMDB (20000)
 *   LOG_REQUESTS         true — логировать каждый запрос
 */
'use strict'

const http  = require('http')
const https = require('https')
const { SocksProxyAgent } = require('socks-proxy-agent')

const PORT    = parseInt(process.env.PORT, 10) || 8080

// По умолчанию DNS резолвит SOCKS-сервер (socks5 -> socks5h, socks4 -> socks4a):
// локальный DNS может не знать или подменять адреса TMDB.
const REMOTE_DNS = !/^(0|false|no|off)$/i.test(process.env.SOCKS_REMOTE_DNS || 'true')
const SOCKS      = ((raw) => REMOTE_DNS
    ? raw.replace(/^socks5:\/\//i, 'socks5h://').replace(/^socks4:\/\//i, 'socks4a://')
    : raw
)((process.env.SOCKS_PROXY || '').trim())
const TIMEOUT = parseInt(process.env.UPSTREAM_TIMEOUT_MS, 10) || 20000
const LOG     = /^(1|true|yes|on)$/i.test(process.env.LOG_REQUESTS || '')
const ALLOWED = (process.env.ALLOWED_HOSTS || 'api.themoviedb.org,image.tmdb.org')
    .split(',')
    .map(h => h.trim().toLowerCase())
    .filter(Boolean)

const agent = SOCKS
    ? new SocksProxyAgent(SOCKS, { keepAlive: true, timeout: TIMEOUT })
    : new https.Agent({ keepAlive: true })

const REQUEST_HEADERS  = ['accept', 'accept-encoding', 'accept-language', 'if-none-match', 'if-modified-since', 'range']
const RESPONSE_HEADERS = ['content-type', 'content-length', 'content-encoding', 'content-range', 'accept-ranges',
                          'cache-control', 'expires', 'etag', 'last-modified', 'vary']

const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'access-control-allow-headers': '*',
    'access-control-max-age': '86400'
}

function redact(url){
    return url.replace(/\/\/[^@/]*@/, '//***@')
}

/** Достаём целевой URL из пути запроса; протокол к TMDB всегда https */
function parseTarget(rawUrl){
    const i = rawUrl.search(/https?:\//i)

    if(i < 0) return null

    const rest  = rawUrl.slice(i).replace(/^https?:\/+/i, '')
    const match = rest.match(/^([^/?#]+)([^#]*)/)

    if(!match) return null

    const host = match[1].toLowerCase()
    let   tail = match[2] || '/'

    if(tail[0] === '?') tail = '/' + tail

    if(ALLOWED.indexOf(host) === -1) return { host, forbidden: true }

    return { host, path: tail.replace(/^\/{2,}/, '/') }
}

function send(res, status, text){
    if(res.headersSent) return res.destroy()

    res.writeHead(status, Object.assign({ 'content-type': 'text/plain; charset=utf-8' }, CORS))
    res.end(text + '\n')
}

const server = http.createServer((req, res) => {
    if(req.url === '/health') return send(res, 200, 'ok')

    if(req.method === 'OPTIONS'){
        res.writeHead(204, CORS)
        return res.end()
    }

    if(req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed')

    const target = parseTarget(req.url)

    if(!target) return send(res, 400, 'expected /<prefix>/https://<host>/<path>')
    if(target.forbidden) return send(res, 403, 'host not allowed: ' + target.host)

    const headers = { 'user-agent': 'lampa-tmdb-proxy' }

    REQUEST_HEADERS.forEach(h => {
        if(req.headers[h]) headers[h] = req.headers[h]
    })

    const started = Date.now()

    const upstream = https.request({
        host: target.host,
        servername: target.host,
        port: 443,
        method: req.method,
        path: target.path,
        headers: headers,
        agent: agent,
        timeout: TIMEOUT
    }, (up) => {
        const out = Object.assign({}, CORS)

        RESPONSE_HEADERS.forEach(h => {
            if(up.headers[h] !== undefined) out[h] = up.headers[h]
        })

        res.writeHead(up.statusCode || 502, out)

        up.pipe(res)

        if(LOG) up.on('end', () => console.log(req.method, up.statusCode, target.host + target.path.split('?')[0], (Date.now() - started) + 'ms'))
    })

    upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')))

    upstream.on('error', (err) => {
        console.warn('upstream error', target.host, err.code || '', err.message)

        send(res, 502, 'upstream error')
    })

    // Клиент ушёл — обрываем запрос к TMDB
    res.on('close', () => {
        if(!res.writableFinished) upstream.destroy()
    })

    upstream.end()
})

server.keepAliveTimeout = 65000

server.listen(PORT, () => {
    console.log('lampa-tmdb-proxy listening on', PORT)
    console.log('upstream via', SOCKS ? redact(SOCKS) : 'direct connection (SOCKS_PROXY is empty)')
    console.log('allowed hosts', ALLOWED.join(', '))
})

function shutdown(){
    server.close(() => process.exit(0))

    setTimeout(() => process.exit(0), 5000).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
