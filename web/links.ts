import { rpc } from './channel'

export function installWebLinks(openLink: (url: string) => void) {
  // React handles Kettu links first. VS Code's window listener ignores preventDefault.
  function handle(event: MouseEvent) {
    if (event.button !== (event.type === 'click' ? 0 : 1))
      return
    const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement)
    if (!anchor || (anchor.protocol !== 'https:' && anchor.protocol !== 'http:'))
      return
    event.stopPropagation()
    if (event.defaultPrevented)
      return
    event.preventDefault()
    openLink(anchor.href)
  }
  document.addEventListener('click', handle)
  document.addEventListener('auxclick', handle)
}

export async function openExternal(url: string): Promise<boolean> {
  // Let the confirmation handler close the dialog before handing off focus.
  await Promise.resolve()
  return rpc.request('host.openExternal', { url }).catch(() => false)
}
