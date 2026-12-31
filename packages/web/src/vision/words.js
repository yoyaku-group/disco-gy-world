import { t, useLanguage } from '../lib/words'

export function useCopy() {
  useLanguage()
  return t
}
