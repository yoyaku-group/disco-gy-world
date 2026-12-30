import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/base.css'
import './time.css'
import TimePage from './TimePage'

createRoot(document.getElementById('root')).render(<TimePage />)
