// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import './assets/main.css'
import './assets/ide.css'
import './assets/looks.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { markIdleWindow } from './components/idle-window'
import { startLook } from './looks/look-state'
import { dirtyFiles, saveAllUnsaved, unsavedPaths } from './ide/open-buffers'
import { reportUnsaved } from './ide/unsaved-report'
import { errText } from './ide/types'
import { watchWindow } from './failure-report'

watchWindow(window) // first, so it hears everything below

// For the page's lifetime: animations pause while the window is hidden or not focused.
markIdleWindow(document, window)
// For the page's lifetime: main knows which files are unsaved, for its question on close and quit.
reportUnsaved(window.api.unsaved, { subscribe: dirtyFiles.subscribe, paths: unsavedPaths, saveAll: saveAllUnsaved }, errText)

// The look is on before the first paint (one local call to the main process); startLook never rejects.
void startLook().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
