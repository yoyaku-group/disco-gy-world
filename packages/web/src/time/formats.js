// The formats as Discogs writes them, in the language of the visitor; a rare one stays as it is.
import { t } from '../lib/words'

const KNOWN = ['Vinyl', 'File', 'Cassette', 'Shellac', 'Lathe Cut', 'Flexi-disc', 'Acetate', 'Box Set', 'Memory Stick', 'All Media']

export const formatName = (name) => (KNOWN.includes(name) ? t(name) : name)
