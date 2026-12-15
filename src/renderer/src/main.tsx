// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import './assets/main.css'
import './assets/ide.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { markIdleWindow } from './components/idle-window'

// For the page's lifetime: animations pause while the window is hidden or not focused.
markIdleWindow(document, window)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
