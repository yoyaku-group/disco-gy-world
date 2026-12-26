// "You left for yoyaku.io at 14:05.", from the next day "on 25 December.". What the shop
// did with it, this site cannot know: it may not even have answered.
// Props: at. Drawn again when the day changes.
import useShopStore from '../stores/useShopStore'
import { day, langOf, t, time, useLanguage } from '../lib/words'

export default function Sent({ at }) {
  useLanguage()
  useShopStore((s) => s.today)
  const today = new Date(at).toDateString() === new Date().toDateString()
  return (
    <span lang={langOf('You left for yoyaku.io at {time}.')}>
      {today ? t('You left for yoyaku.io at {time}.', { time: time(at) }) : t('You left for yoyaku.io on {date}.', { date: day(at) })}
    </span>
  )
}
