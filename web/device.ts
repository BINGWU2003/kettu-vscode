import { importKeyPair } from '../upstream/kettu/src/shared/remote/noise'
import { rpc, sendHost } from './channel'

export function reloadView() {
  sendHost({ type: 'reload' })
}

export function resetDevice() {
  sendHost({ type: 'device.reset' })
}

interface Host {
  hostKey: Uint8Array
  name: string
  deviceName: string
}

// Called by Kettu only after the Web lock has been unlocked. Import the device
// identity as a non-exportable key and keep it out of HTML and browser storage.
export async function loadDevice() {
  const { key, host } = await rpc.request('device.load', null)
  const bytes = new Uint8Array(key)
  try {
    return {
      key: await importKeyPair(bytes),
      host: host && { ...host, hostKey: Uint8Array.from(atob(host.hostKey), c => c.charCodeAt(0)) },
    }
  }
  finally {
    bytes.fill(0)
  }
}

export async function saveDevice({ host }: { host: Host | null }) {
  await rpc.request('device.save', host && { ...host, hostKey: btoa(String.fromCharCode(...host.hostKey)) })
}
