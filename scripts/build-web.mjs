import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const upstream = resolve(root, 'upstream/kettu')
const fromKettu = createRequire(resolve(upstream, 'package.json'))
const { build } = await import(pathToFileURL(fromKettu.resolve('vite')).href)
const release = JSON.parse(readFileSync(resolve(root, '.kettu-release.json'), 'utf8'))
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
process.chdir(upstream)
if (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== release.commit)
  throw new Error('Kettu revision mismatch. Run git submodule update --init upstream/kettu.')

// Fail on upstream drift instead of shipping a Webview that dials its own origin.
function replace(source, before, after) {
  if (!source.includes(before))
    throw new Error(`Kettu integration point missing: ${before}`)
  return source.replaceAll(before, after)
}

await build({
  configFile: resolve(upstream, 'vite.web.config.mts'),
  base: './',
  logLevel: 'warn',
  define: { __KETTU_VERSION__: JSON.stringify(release.tag.slice(1)) },
  resolve: { alias: { '@vscode-bridge': resolve(root, 'web/bridge.ts') } },
  plugins: [{
    name: 'kettu-vscode',
    enforce: 'pre',
    transform(code, id) {
      const path = id.replaceAll('\\', '/')
      // A Webview cannot construct Worker directly from the cross-origin resource URL.
      // Vite's inline worker wrapper creates a same-origin Blob for each worker instead.
      if (path.includes('/renderer/src/') && /\.[jt]sx?$/.test(path))
        code = code.replaceAll('?worker\'', '?worker&inline\'')
      if (path.endsWith('/renderer/src/web/launch.ts')) {
        // VS Code owns the Webview service worker. Use Kettu's built-in Blob fallback.
        return replace(code, 'startMediaWorker(mediaWorker)', '')
      }
      if (path.endsWith('/renderer/src/web/lock-screen.tsx')) {
        return `import { resetDevice } from '@vscode-bridge'\n${replace(code, 'location.replace(\'/\')', 'resetDevice()')}`
      }
      if (!path.endsWith('/renderer/src/web/main.tsx'))
        return code
      const substitutions = [
        ['keepStorage, loadDevice, saveDevice, type WebDevice', 'keepStorage, type WebDevice'],
        // Don't generate a second, unsaved identity if the secret store is unavailable.
        ['const key = device?.key ?? (await generateKeyPair())', 'if (!device) return false; const key = device.key'],
        ['dialWebSocket(channelUrl(location), signal)', 'dialVSCode(signal)'],
        ['dialWebSocket(channelUrl(location))', 'dialVSCode()'],
        ['pageAddress(location)', 'localAddress'],
        ['const name = deviceName(browser)', 'const name = \'VS Code · \' + deviceName(browser)'],
        ['const pluginShell = hasPluginShell()', 'const pluginShell = Promise.resolve(false)'],
        ['history.replaceState(null, \'\', \'/\')', ''],
        ['location.replace(\'/\')', 'reloadView()'],
        ['location.reload()', 'reloadView()'],
        ['installStaleChunkReload()', ''],
      ]
      for (const [before, after] of substitutions)
        code = replace(code, before, after)
      return `import { dialVSCode, localAddress, reloadView, loadDevice, saveDevice } from '@vscode-bridge'\n${code}`
    },
  }],
  build: {
    outDir: resolve(root, 'dist/web'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 10000,
  },
})

writeFileSync(resolve(root, 'dist/web/upstream.json'), JSON.stringify({
  extensionVersion: version,
  ...release,
}, null, 2))
