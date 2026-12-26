// Owner: lot 1 (shell). The browser's offer to put the site on the home screen.
import { create } from 'zustand'

const useInstall = create(() => ({ offer: null }))

export default useInstall

/** Ask the browser's own question; its offer can be used once. */
export async function install() {
  const { offer } = useInstall.getState()
  if (!offer) return
  useInstall.setState({ offer: null })
  await offer.prompt()
}
