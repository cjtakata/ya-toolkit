import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { captureInstallPrompt } from './components/install.js'
import { blockEdgeSwipe } from './components/blockEdgeSwipe.js'

// Android/desktop fire the install prompt early; catch it before React mounts.
captureInstallPrompt()
// Turn off iPhone's swipe-from-the-edge back/forward; the Toolkit's own swipes cover it.
blockEdgeSwipe()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
