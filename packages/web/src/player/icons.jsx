// Owner: lot 3 (player). The signs of the player, drawn here: no file, no request.
const Icon = ({ d, filled = false }) => (
  <svg viewBox="0 0 24 24" className={filled ? 'icon icon-filled' : 'icon'} aria-hidden="true" focusable="false">
    <path d={d} />
  </svg>
)

export const PlayIcon = () => <Icon filled d="M7 4.5l13 7.5-13 7.5z" />
export const PauseIcon = () => <Icon filled d="M6 4h4v16H6zM14 4h4v16h-4z" />
export const NextIcon = () => <Icon d="M9 5l7 7-7 7" />
export const CloseIcon = () => <Icon d="M6 6l12 12M18 6L6 18" />
export const OutIcon = () => <Icon d="M8 16L17 7M9 7h8v8" />
export const HeartIcon = () => (
  <Icon d="M12 20C5 15 3.5 11.5 3.5 9A4.3 4.3 0 0 1 12 7.5 4.3 4.3 0 0 1 20.5 9c0 2.500-1.500 6-8.500 11z" />
)
export const Spinner = () => <span className="spinner" aria-hidden="true" />
