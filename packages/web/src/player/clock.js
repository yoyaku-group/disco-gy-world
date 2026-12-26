// Owner: lot 3 (player). "0:02".
export const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export const share = (time, length) => (length > 0 ? Math.min(100, (time / length) * 100) : 0)
