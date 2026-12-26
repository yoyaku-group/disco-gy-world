// Owner: lot 2 (shop). The drawings of the shop parts. Each is hidden from readers:
// the words beside it, or the label of its button, say what it does.
const Icon = ({ children }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">{children}</svg>
)

export const Out = () => <Icon><path d="M6 14 14 6M8 6h6v6" /></Icon>
export const Cross = () => <Icon><path d="m5 5 10 10M15 5 5 15" /></Icon>
