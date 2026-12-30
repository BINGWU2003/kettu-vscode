import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { strFromU8, unzipSync } from 'fflate'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const pin = JSON.parse(readFileSync('.kettu-release.json', 'utf8'))
const file = process.argv[2] ?? `${manifest.name}-${manifest.version}.vsix`
const zip = unzipSync(readFileSync(file))
function entry(path) {
  const data = zip[`extension/${path}`]
  assert(data?.length, `Empty or missing VSIX entry: ${path}`)
  return data
}

const pkg = JSON.parse(strFromU8(entry('package.json')))
assert.equal(`${pkg.publisher}.${pkg.name}`, 'BINGWU2003.kettu-vscode')
assert.equal(pkg.version, manifest.version)
assert.equal(pkg.license, 'AGPL-3.0-only')
assert.equal(pkg.main, './dist/index.cjs')
assert.equal(pkg.icon, 'res/icon.png')
assert.deepEqual(JSON.parse(strFromU8(entry('dist/web/upstream.json'))), {
  extensionVersion: pkg.version,
  ...pin,
})

for (const path of ['dist/index.cjs', 'dist/web/third-party-notices.txt', 'res/activity.svg', 'res/panel.svg', pkg.icon, 'LICENSE.md', 'LICENSE.kettu', 'LICENSE-EXCEPTION', 'README.zh-CN.md']) {
  entry(path)
}
// vsce normalizes the names of Marketplace documents.
for (const doc of ['readme.md', 'changelog.md'])
  assert(Object.keys(zip).some(path => path.toLowerCase() === `extension/${doc}` && zip[path].length), doc)

for (const name of ['workflow.gif', 'workflow.zh-CN.gif']) {
  const gif = entry(`docs/images/${name}`)
  assert.equal(strFromU8(gif.subarray(0, 6)), 'GIF89a', name)
}

const html = strFromU8(entry('dist/web/index.html'))
assert.match(html, /<script [^>]*src="\.\/assets\/[^"]+\.js"/)
for (const match of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g))
  entry(`dist/web/${match[1]}`)

for (const path of Object.keys(zip))
  assert(!/^extension\/(?:src|shared|web|test|upstream|node_modules|scripts|\.github)\//.test(path), path)

console.log(`Verified ${file} with Kettu ${pin.tag} (${pin.commit.slice(0, 8)})`)
