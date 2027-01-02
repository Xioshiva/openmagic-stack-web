#!/bin/sh
# Puts the whole interface, engine and real cards included, into one HTML file that
# opens without a web server: engine/crates/wasm/build.sh web && ./bundle.sh game.html
# A second file replaces start.js, for a page with players of your own.
set -eu
out=$(realpath "${1:?usage: bundle.sh OUTPUT.html [START.js]}")
start=$(realpath "${2:-$(dirname "$0")/start.js}")
cd "$(dirname "$0")"
script=$(mktemp)
trap 'rm -f "$script"' EXIT
npx --yes esbuild@0.25.0 "$start" --bundle --minify --format=esm --log-level=warning --outfile="$script" --allow-overwrite
SCRIPT=$script node - "$out" <<'JS'
const fs = require('node:fs')
const { gzipSync } = require('node:zlib')
const safe = js => js.replace(/<\/(script)/gi, '<\\/$1')
const pack = file => `unpack("${gzipSync(fs.readFileSync(file), { level: 9 }).toString('base64')}")`
const read = [...fs.readFileSync('packs/real.js', 'utf8').matchAll(/read\('([^']+)'\)/g)].map(([, file]) => file)
if (!read.includes('cards.jsonl')) throw new Error('packs/real.js reads no cards')
const cards = read
  .map(file => `${JSON.stringify(file)}: ${pack(`engine/crates/cards/data/magic/${file}`)}.text()`)
const page = fs.readFileSync('index.html', 'utf8')
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${fs.readFileSync('style.css', 'utf8')}</style>`)
  .replace('<script type="module" src="start.js"></script>', () => `<script>
const unpack = text => new Response(new Blob([Uint8Array.from(atob(text), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip')))
globalThis.RULES_WASM = ${pack('engine/crates/wasm/pkg/rules_wasm_bg.wasm')}.arrayBuffer()
globalThis.REAL_CARDS = { ${cards.join(', ')} }
</script>
<script type="module">${safe(fs.readFileSync(process.env.SCRIPT, 'utf8'))}</script>`)
fs.writeFileSync(process.argv[2], page)
console.log(`${process.argv[2]}: ${(page.length / 1e6).toFixed(1)} MB`)
JS
