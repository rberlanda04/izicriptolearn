import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// Analytics carrega fora do caminho crítico: o SDK do Firebase (~100kB) não
// bloqueia a primeira pintura — só métricas, nada funcional depende dele.
import('./firebase.js').catch(() => {})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
