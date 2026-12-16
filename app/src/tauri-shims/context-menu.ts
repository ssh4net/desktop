import type { ISerializableMenuItem } from '../lib/menu-item'

let lastPointerX = 120
let lastPointerY = 120

if (typeof window !== 'undefined') {
  const track = (ev: MouseEvent) => {
    lastPointerX = ev.clientX
    lastPointerY = ev.clientY
  }
  window.addEventListener('contextmenu', track, true)
  window.addEventListener('mousedown', track, true)
}

let activeDismiss: (() => void) | null = null

function cleanLabel(label?: string): string {
  return (label ?? '').replace(/&([^&])/g, '$1').replace(/&&/g, '&')
}

function buildPanel(
  items: ReadonlyArray<ISerializableMenuItem>,
  prefix: ReadonlyArray<number>,
  onPick: (indices: ReadonlyArray<number>) => void,
  onOpenSubmenu: (
    panel: HTMLDivElement | null,
    anchorRect: DOMRect,
    subItems: ReadonlyArray<ISerializableMenuItem>,
    subPrefix: ReadonlyArray<number>
  ) => void
): HTMLDivElement {
  const panel = document.createElement('div')
  panel.setAttribute('role', 'menu')
  Object.assign(panel.style, {
    position: 'fixed',
    zIndex: '999999',
    minWidth: '200px',
    maxWidth: '340px',
    padding: '4px 0',
    background: 'var(--background-color, #ffffff)',
    color: 'var(--text-color, #24292f)',
    border: '1px solid var(--box-border-color, rgba(0, 0, 0, 0.18))',
    borderRadius: '6px',
    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.25)',
    fontFamily: 'var(--font-family-sans-serif, system-ui, sans-serif)',
    fontSize: 'var(--font-size, 12px)',
    userSelect: 'none',
  })

  items.forEach((item, index) => {
    if (item.type === 'separator') {
      const hr = document.createElement('div')
      Object.assign(hr.style, {
        height: '1px',
        margin: '4px 0',
        background: 'var(--box-border-color, rgba(0, 0, 0, 0.12))',
      })
      panel.appendChild(hr)
      return
    }

    const enabled = item.enabled !== false
    const hasSubmenu = Array.isArray(item.submenu) && item.submenu.length > 0
    const row = document.createElement('button')
    row.type = 'button'
    row.disabled = !enabled
    row.setAttribute('role', 'menuitem')
    Object.assign(row.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      width: '100%',
      padding: '5px 14px',
      border: 'none',
      background: 'transparent',
      color: enabled
        ? 'var(--text-color, #24292f)'
        : 'var(--text-secondary-color, #8c959f)',
      textAlign: 'left',
      cursor: enabled ? 'pointer' : 'default',
      fontSize: 'inherit',
      fontFamily: 'inherit',
    })

    const left = document.createElement('span')
    const checkPrefix =
      item.type === 'checkbox' ? (item.checked ? '✓ ' : '   ') : ''
    left.textContent = `${checkPrefix}${cleanLabel(item.label)}`
    row.appendChild(left)

    if (hasSubmenu) {
      const arrow = document.createElement('span')
      arrow.textContent = '▸'
      arrow.style.marginLeft = '12px'
      row.appendChild(arrow)
    }

    row.addEventListener('mouseenter', () => {
      if (enabled) {
        row.style.background =
          'var(--box-selected-active-background-color, #0969da)'
        row.style.color = 'var(--box-selected-active-text-color, #ffffff)'
      }
      if (enabled && hasSubmenu && item.submenu) {
        onOpenSubmenu(panel, row.getBoundingClientRect(), item.submenu, [
          ...prefix,
          index,
        ])
      } else {
        onOpenSubmenu(null, row.getBoundingClientRect(), [], [])
      }
    })

    row.addEventListener('mouseleave', () => {
      row.style.background = 'transparent'
      row.style.color = enabled
        ? 'var(--text-color, #24292f)'
        : 'var(--text-secondary-color, #8c959f)'
    })

    row.addEventListener('click', ev => {
      ev.stopPropagation()
      if (!enabled || hasSubmenu) {
        return
      }
      onPick([...prefix, index])
    })

    panel.appendChild(row)
  })

  return panel
}

function positionPanel(panel: HTMLDivElement, x: number, y: number): void {
  panel.style.left = `${x}px`
  panel.style.top = `${y}px`
  const rect = panel.getBoundingClientRect()
  const maxX = Math.max(4, window.innerWidth - rect.width - 6)
  const maxY = Math.max(4, window.innerHeight - rect.height - 6)
  panel.style.left = `${Math.min(Math.max(4, x), maxX)}px`
  panel.style.top = `${Math.min(Math.max(4, y), maxY)}px`
}

export function showDomContextMenu(
  items: ReadonlyArray<ISerializableMenuItem>
): Promise<ReadonlyArray<number> | null> {
  if (typeof document === 'undefined' || items.length === 0) {
    return Promise.resolve(null)
  }

  activeDismiss?.()

  return new Promise(resolve => {
    const backdrop = document.createElement('div')
    Object.assign(backdrop.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '999998',
      background: 'transparent',
    })

    let subPanel: HTMLDivElement | null = null
    let settled = false

    const cleanup = (result: ReadonlyArray<number> | null) => {
      if (settled) {
        return
      }
      settled = true
      activeDismiss = null
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
      subPanel?.remove()
      rootPanel.remove()
      backdrop.remove()
      resolve(result)
    }

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        cleanup(null)
      }
    }
    const onBlur = () => cleanup(null)

    const onOpenSubmenu = (
      _parent: HTMLDivElement | null,
      anchorRect: DOMRect,
      subItems: ReadonlyArray<ISerializableMenuItem>,
      subPrefix: ReadonlyArray<number>
    ) => {
      subPanel?.remove()
      subPanel = null
      if (subItems.length === 0) {
        return
      }
      subPanel = buildPanel(
        subItems,
        subPrefix,
        indices => cleanup(indices),
        () => {}
      )
      document.body.appendChild(subPanel)
      const x =
        anchorRect.right + 200 > window.innerWidth
          ? anchorRect.left - subPanel.getBoundingClientRect().width
          : anchorRect.right - 2
      positionPanel(subPanel, x, anchorRect.top)
    }

    const rootPanel = buildPanel(
      items,
      [],
      indices => cleanup(indices),
      onOpenSubmenu
    )

    backdrop.addEventListener('mousedown', () => cleanup(null))
    backdrop.addEventListener('contextmenu', ev => {
      ev.preventDefault()
      cleanup(null)
    })

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    activeDismiss = () => cleanup(null)

    document.body.appendChild(backdrop)
    document.body.appendChild(rootPanel)
    positionPanel(rootPanel, lastPointerX, lastPointerY)
  })
}
