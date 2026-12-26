// Owner: lot 1 (shell). The drawn marks of the bars. Always beside words or an aria-label.
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M15.5 15.5L20 20',
  bag: 'M5.5 8h13l1 12h-15zM9 8V7a3 3 0 0 1 6 0v1',
  map: 'M3 17c3-7 6-7 9 0M9.5 12.5c3-9 7-9 11.5 4.5M3 20h18',
  crate: 'M4 9h16v11H4zM6.5 9V5.5h11V9M4 13h16',
  minus: 'M5 12h14',
  plus: 'M12 5v14M5 12h14',
  play: 'M8 5.5l11 6.5-11 6.5z',
}

export default function Icon({ name }) {
  return (
    <svg className={name === 'play' ? 'icon icon-full' : 'icon'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  )
}
