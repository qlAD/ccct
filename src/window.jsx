import React, { useEffect, useState } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'

const current = () =>
  typeof window !== 'undefined' && window.__TAURI_INTERNALS__ ? getCurrentWindow() : null

export function WindowControls() {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const win = current()
    if (!win) return
    let active = true
    let unlisten
    const sync = () =>
      win
        .isMaximized()
        .then((value) => active && setMaximized(value))
        .catch(() => {})
    sync()
    win
      .onResized(sync)
      .then((stop) => (active ? (unlisten = stop) : stop()))
      .catch(() => {})
    return () => {
      active = false
      unlisten?.()
    }
  }, [])

  const run = (name) => () => {
    const win = current()
    if (win) win[name]().catch(() => {})
  }
  const maximizeLabel = maximized ? '还原' : '最大化'

  return (
    <div className="windowControls" role="group" aria-label="窗口控制">
      <button
        type="button"
        className="winBtn"
        title="最小化"
        aria-label="最小化"
        onClick={run('minimize')}
      >
        <Minus size={16} />
      </button>
      <button
        type="button"
        className="winBtn"
        title={maximizeLabel}
        aria-label={maximizeLabel}
        onClick={run('toggleMaximize')}
      >
        {maximized ? <Copy size={14} /> : <Square size={13} />}
      </button>
      <button
        type="button"
        className="winBtn winClose"
        title="关闭"
        aria-label="关闭"
        onClick={run('close')}
      >
        <X size={17} />
      </button>
    </div>
  )
}
