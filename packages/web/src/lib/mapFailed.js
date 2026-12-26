import { clearNote, note } from './announce'
import { loadAgain } from './renew'
import { t } from './words'

/** Something of the map did not come: what is there stays, and the rest can be asked again. */
export const mapFailed = (again) => note(t('The map did not load.'), { label: t('Try again'), run: () => { clearNote(); again() } })

/** The code of the map itself did not come: only another load of the page brings it. */
export const mapMissing = () => mapFailed(async () => {
  note(t('Loading…'))
  if (!await loadAgain()) mapMissing()
})
