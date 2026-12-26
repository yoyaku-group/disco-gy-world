// Owner: lot 2 (shop). "Sent to yoyaku.io at 14:05.", from the next day "on 25 December.".
import { day, t, time } from '../lib/words'

export function sentWords(at, now = new Date()) {
  return new Date(at).toDateString() === now.toDateString()
    ? t('Sent to yoyaku.io at {time}.', { time: time(at) })
    : t('Sent to yoyaku.io on {date}.', { date: day(at) })
}
