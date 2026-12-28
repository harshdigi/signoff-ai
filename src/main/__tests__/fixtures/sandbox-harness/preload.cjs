// Test only. The bridge of the sandbox test's window: the add-on calls the app's page really makes, answered by the
// test's main process, and a canary for everything else the real bridge can do. Only the top frame gets it.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload is CommonJS
const { contextBridge, ipcRenderer } = require('electron')
const canary = (name) => (...a) => ipcRenderer.invoke('canary', name, a.length)
contextBridge.exposeInMainWorld('api', {
  addons: {
    list: () => ipcRenderer.invoke('addons:list'),
    call: (id, method, args) => ipcRenderer.invoke('addons:call', id, method, args),
    loaded: (id, hash) => ipcRenderer.invoke('addons:loaded', id, hash),
    crashed: (id, message, phase) => ipcRenderer.invoke('addons:crashed', id, message, phase),
    approve: canary('addons.approve'), review: canary('addons.review')
  },
  terminal: { spawnShell: canary('terminal.spawnShell'), write: canary('terminal.write') },
  chat: { answer: canary('chat.answer') },
  board: { answer: canary('board.answer') },
  code: { read: canary('code.read'), write: canary('code.write') }
})
contextBridge.exposeInMainWorld('harness', { done: (result) => ipcRenderer.send('done', result), log: (line) => ipcRenderer.send('log', line) })
