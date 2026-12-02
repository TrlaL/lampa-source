/**
 * Сборка веб-версии Lampa для Docker-образа.
 *
 * Повторяет то, что делают gulp-задачи (merge + sass_task + lang_task + pack_github),
 * но последовательно и с честным ожиданием завершения каждого шага: в gulpfile.js
 * задача merge вызывает done() до окончания rollup, поэтому `gulp pack_github`
 * на чистом клоне собирает пустоту.
 *
 * Запуск из корня репозитория:  node docker/web/build.js <out_dir>
 *
 * Если upstream поменяет пайплайн в gulpfile.js (плагины rollup, замены и т.п.),
 * этот файл нужно синхронизировать вручную.
 */
'use strict'

const fs     = require('fs')
const path   = require('path')
const crypto = require('crypto')

const ROOT = process.cwd()
const OUT  = path.resolve(process.argv[2] || 'docker-dist')
const r    = (...p) => path.join(ROOT, ...p)

// Те же браузеры, что и в gulpfile.js (sass_task)
const BROWSERS = ['last 100 versions', '> 1%', 'ie 8', 'ie 7', 'ios 6', 'android 4']

// Файлы из index/github, которые не нужны на веб-сервере
const INDEX_SKIP = ['Dockerfile', 'README.md', 'LICENSE', 'SECURITY.md']

function md5(data){
    return crypto.createHash('md5').update(data).digest('hex')
}

function buildDate(){
    const d   = new Date()
    const pad = (n) => ('0' + n).slice(-2)

    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

/** src/sass/*.scss -> public/css/*.css (аналог sass_task) */
async function css(){
    const sass         = require('sass')
    const postcss      = require('postcss')
    const autoprefixer = require('autoprefixer')

    const dir   = r('src/sass')
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.scss') && !f.startsWith('_'))

    for(const file of files){
        const compiled = sass.compile(path.join(dir, file))
        const result   = await postcss([autoprefixer({ overrideBrowserslist: BROWSERS, cascade: true })]).process(compiled.css, { from: undefined })

        fs.writeFileSync(r('public/css', file.replace(/\.scss$/, '.css')), result.css)

        console.log('[css]', file)
    }
}

/** src/lang/*.js -> public/lang (аналог lang_task) */
function lang(){
    fs.mkdirSync(r('public/lang'), { recursive: true })

    fs.readdirSync(r('src/lang')).filter(f => f.endsWith('.js')).forEach(file => {
        fs.copyFileSync(r('src/lang', file), r('public/lang', file))
    })

    console.log('[lang] copied')
}

/** src/app.js -> бандл (аналог merge) */
async function app(){
    const { rollup }      = require('rollup')
    const { babel }       = require('@rollup/plugin-babel')
    const commonjs        = require('@rollup/plugin-commonjs')
    const { nodeResolve } = require('@rollup/plugin-node-resolve')
    const worker          = require('rollup-plugin-web-worker-loader')

    const bundle = await rollup({
        input: r('src/app.js'),
        plugins: [
            babel({ babelHelpers: 'bundled', presets: ['@babel/preset-env'] }),
            commonjs(),
            nodeResolve(),
            worker()
        ],
        onwarn: () => {}
    })

    const { output } = await bundle.generate({ format: 'iife', sourcemap: false })

    await bundle.close()

    const entry = output.find(chunk => chunk.type === 'chunk' && chunk.isEntry)

    if(!entry) throw new Error('rollup: entry chunk not found')

    const code = entry.code.replace(/return kIsNodeJS/g, 'return false')

    console.log('[app] bundled', Math.round(code.length / 1024), 'KB')

    return code
}

function assemble(code){
    const hash = md5(code)

    fs.rmSync(OUT, { recursive: true, force: true })

    // public/** (аналог sync_github)
    fs.cpSync(r('public'), OUT, { recursive: true })

    // app.min.js (аналог uglify_task + public_github)
    const min = code.replace(/\{__APP_HASH__\}/g, hash).replace(/\{__APP_BUILD__\}/g, buildDate())

    fs.writeFileSync(path.join(OUT, 'app.min.js'), min)

    // index/github/** (аналог index_github), перекрывает public/index.html
    const idx = r('index/github')

    fs.cpSync(idx, OUT, {
        recursive: true,
        filter: (src) => !(path.dirname(src) === idx && INDEX_SKIP.includes(path.basename(src)))
    })

    // assembly.json (аналог write_manifest)
    const manifest = fs.readFileSync(r('src/core/manifest.js'), 'utf8')
    const app_ver  = (manifest.match(/app_version: '(.*?)',/) || [])[1] || '0.0.0'
    const css_ver  = (manifest.match(/css_version: '(.*?)',/) || [])[1] || '0.0.0'

    fs.writeFileSync(path.join(OUT, 'assembly.json'), JSON.stringify({
        app_version: app_ver,
        css_version: css_ver,
        css_digital: parseInt(css_ver.replace(/\./g, '')),
        app_digital: parseInt(app_ver.replace(/\./g, '')),
        time: Date.now(),
        hash: hash
    }, null, 4))

    // Подключаем runtime-конфиг контейнера раньше всех остальных скриптов
    const indexFile = path.join(OUT, 'index.html')
    const html      = fs.readFileSync(indexFile, 'utf8')

    if(!/<head>/i.test(html)) throw new Error('index.html: <head> not found, cannot inject lampa-docker.js')

    fs.writeFileSync(indexFile, html.replace(/<head>/i, '<head>\n    <script src="lampa-docker.js"></script>'))

    console.log('[assemble]', OUT, 'app', app_ver, 'hash', hash)
}

async function main(){
    await css()

    lang()

    const code = await app()

    assemble(code)
}

main().catch(err => {
    console.error(err)

    process.exit(1)
})
