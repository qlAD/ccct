import React, { useEffect, useState } from 'react'
import {
  BookOpen,
  Command,
  FileCog,
  Layers3,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  SquareTerminal,
  Webhook,
} from 'lucide-react'
import { buildSearchIndex, searchItems } from './search.mjs'
import { Modal } from './ui.jsx'
import { navIcons } from './navIcons.jsx'

const INDEX = buildSearchIndex()

const TYPE_ICONS = {
  设置: SlidersHorizontal,
  变量: FileCog,
  文档: BookOpen,
  会话命令: Command,
  终端命令: SquareTerminal,
  'CLI 参数': SquareTerminal,
  'Hook 事件': Webhook,
}

function iconFor(item) {
  if (item.type === '功能') return navIcons[item.action.page] || LayoutGrid
  if (item.type === '操作') return navIcons[item.action.action] || Layers3
  return TYPE_ICONS[item.type] || SlidersHorizontal
}

export function SearchDialog({ close, run }) {
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState(0)
  const results = searchItems(INDEX, query)

  useEffect(() => {
    document.getElementById('search-res-' + pos)?.scrollIntoView({ block: 'nearest' })
  }, [pos, query])

  function pick(item) {
    if (!item) return
    close()
    run(item.action)
  }

  function keys(e) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!results.length) return
      setPos((pos + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
    } else if (e.key === 'Enter') {
      pick(results[pos])
    }
  }

  return (
    <Modal title="搜索设置、命令和文档" close={close}>
      <div className="find-box">
        <Search />
        <input
          type="text"
          autoFocus
          aria-label="搜索设置、命令和文档"
          placeholder="输入功能名称、设置键或命令…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setPos(0)
          }}
          onKeyDown={keys}
        />
      </div>
      <div className="results">
        {results.map((item, i) => {
          const Icon = iconFor(item)
          return (
            <button
              key={item.type + item.label + item.detail + i}
              type="button"
              id={'search-res-' + i}
              data-selected={pos === i}
              onMouseEnter={() => setPos(i)}
              onClick={() => pick(item)}
            >
              <Icon />
              <span>
                {item.label}
                {item.detail && <small>{item.detail}</small>}
              </span>
              <em>{item.type}</em>
            </button>
          )
        })}
        {!results.length && <p className="note">没有匹配项，试试「模型」或 permissions。</p>}
      </div>
    </Modal>
  )
}
