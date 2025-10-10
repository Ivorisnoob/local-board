"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import * as Y from "yjs"
import { IndexeddbPersistence } from "y-indexeddb"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Download, Trash2, Palette, Paintbrush, Share2, Pencil, Minus, Square, Circle, ArrowRight, Eraser, Type, StickyNote } from "lucide-react"
import WhiteboardCanvas from "./whiteboard-canvas"

type Props = {
  boardId: string
}

type Tool = 'pen' | 'line' | 'rect' | 'ellipse' | 'arrow' | 'eraser'

export default function Board({ boardId }: Props) {
  const doc = useMemo(() => new Y.Doc(), [boardId])
  const strokes = useMemo(() => doc.getArray<any>("strokes"), [doc])
  const [tool, setTool] = useState<Tool>('pen')
  const [opacity, setOpacity] = useState(0.95)
  const [fill, setFill] = useState(false)
  const [snap, setSnap] = useState(false)
  const [gridSize, setGridSize] = useState(24)
  const [userName, setUserName] = useState('Guest')

  // Undo/Redo stacks for local user
  const redoStackRef = useRef<any[]>([])
  const [connected, setConnected] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)

  // Persist to IndexedDB so it works offline and restores on reload.
  const [persistReady, setPersistReady] = useState(false)
  useEffect(() => {
    const persistence = new IndexeddbPersistence(`localboard-${boardId}`, doc)
    persistence.once("synced", () => setPersistReady(true))
    return () => {
      persistence.destroy()
    }
  }, [boardId, doc])

  // WebSocket sync
  useEffect(() => {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(`${wsProtocol}//${window.location.host}/yjs?room=${boardId}`)
    wsRef.current = ws
    let synced = false

    ws.onopen = () => {
      console.log('WebSocket connected')
      setConnected(true)
    }

    ws.onmessage = async (event) => {
      try {
        // Handle Blob data (convert to text first)
        let data = event.data
        if (data instanceof Blob) {
          data = await data.text()
        }
        const message = JSON.parse(data)
        
        if (message.type === 'sync') {
          // Initial sync from server - don't trigger update event
          const state = Uint8Array.from(atob(message.state), c => c.charCodeAt(0))
          Y.applyUpdate(doc, state, 'server')
          synced = true
        } else if (message.type === 'update') {
          // Update from another client - don't trigger update event
          const update = Uint8Array.from(atob(message.update), c => c.charCodeAt(0))
          Y.applyUpdate(doc, update, 'server')
        }
      } catch (err) {
        console.error('Error handling message:', err)
      }
    }

    ws.onclose = (event) => {
      console.log(`WebSocket disconnected. Code: ${event.code}, Reason: ${event.reason || 'No reason provided'}`)
      setConnected(false)
    }

    ws.onerror = (err) => {
      console.error('WebSocket error:', err)
      // Don't try to close here - let the close event handle it
      setConnected(false)
    }

    // Send updates to server (only local changes, not server updates)
    const updateHandler = (update: Uint8Array, origin: any) => {
      if (origin === 'server') return // Don't echo server updates
      if (ws.readyState === WebSocket.OPEN && synced) {
        try {
          ws.send(JSON.stringify({
            type: 'update',
            update: btoa(String.fromCharCode(...update))
          }))
        } catch (err) {
          console.error('Error sending update:', err)
          // Close with proper code on send error
          ws.close(1011, 'Send error')
        }
      }
    }
    doc.on('update', updateHandler)
    
    // Also listen for subdoc updates (awareness map)
    const subdocUpdateHandler = (subdoc: any) => {
      // Trigger update when subdocuments change
      if (ws.readyState === WebSocket.OPEN && synced) {
        try {
          const update = Y.encodeStateAsUpdate(doc)
          ws.send(JSON.stringify({
            type: 'update',
            update: btoa(String.fromCharCode(...update))
          }))
        } catch (err) {
          console.error('Error sending subdoc update:', err)
        }
      }
    }
    doc.on('subdocs', subdocUpdateHandler)

    return () => {
      doc.off('update', updateHandler)
      doc.off('subdocs', subdocUpdateHandler)
      // Safely close WebSocket during cleanup
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1000, 'Component unmounting')
        } else if (ws.readyState === WebSocket.CONNECTING) {
          // If still connecting, close when connection opens or add a timeout
          const closeTimeout = setTimeout(() => {
            try {
              if (ws.readyState === WebSocket.CONNECTING) {
                ws.close(1000, 'Component unmounting')
              }
            } catch (e) {
              // Ignore close errors during cleanup
            }
          }, 1000)
          ws.addEventListener('open', () => {
            clearTimeout(closeTimeout)
            try {
              ws.close(1000, 'Component unmounting')
            } catch (e) {
              // Ignore close errors during cleanup
            }
          }, { once: true })
        }
        // For other states (CLOSING, CLOSED), do nothing
      } catch (err) {
        // Ignore any errors during cleanup - WebSocket might already be in invalid state
        console.warn('WebSocket cleanup error (expected):', err)
      }
    }
  }, [boardId, doc])

  // Drawing state
  const [color, setColor] = useState("#2563eb") // blue-600
  const [size, setSize] = useState(4)

  const palette = [
    "#0ea5e9", // sky-500
    "#22c55e", // green-500
    "#ef4444", // red-500
    "#a855f7", // purple-500
    "#f59e0b", // amber-500
    "#64748b", // slate-500
  ]

  // Export image
  const canvasRef = useRef<HTMLCanvasElement>(null!)
  const downloadPNG = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const url = canvas.toDataURL("image/png")
    const a = document.createElement("a")
    a.href = url
    a.download = `localboard-${boardId}.png`
    a.click()
  }

  // Clear board
  const clearBoard = () => {
    if (strokes.length > 0) strokes.delete(0, strokes.length)
  }

  // Export: PNG already exists. Add SVG and PDF helpers.
  const downloadSVG = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const width = Math.max(1, Math.floor(rect.width))
    const height = Math.max(1, Math.floor(rect.height))
    const items = strokes.toArray() as any[]

    const pathFor = (pts: Array<{x:number;y:number}>) => {
      if (!pts || pts.length === 0) return ''
      const d = [`M ${pts[0].x} ${pts[0].y}`]
      for (let i = 1; i < pts.length; i++) d.push(`L ${pts[i].x} ${pts[i].y}`)
      return d.join(' ')
    }

    const arrowHead = (a: any, b: any, size: number) => {
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const headLen = Math.max(8, size * 3)
      const left = { x: b.x - headLen * Math.cos(angle - Math.PI / 6), y: b.y - headLen * Math.sin(angle - Math.PI / 6) }
      const right = { x: b.x - headLen * Math.cos(angle + Math.PI / 6), y: b.y - headLen * Math.sin(angle + Math.PI / 6) }
      return `<path d="M ${b.x} ${b.y} L ${left.x} ${left.y} M ${b.x} ${b.y} L ${right.x} ${right.y}" stroke="currentColor" fill="none" />`
    }

    const svgParts: string[] = []
    svgParts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`)

    for (const s of items) {
      const pts = s.points as Array<{x:number;y:number}>
      const stroke = s.tool === 'eraser' ? 'white' : s.color || '#000'
      const strokeWidth = s.size || 3
      const opacity = typeof s.opacity === 'number' ? s.opacity : 1

      if (s.tool === 'text' && pts.length) {
        const x = pts[0].x, y = pts[0].y
        const fontSize = Math.max(12, (s.size || 4) * 4 + 12)
        svgParts.push(`<text x="${x}" y="${y}" fill="${stroke}" opacity="${opacity}" font-family="Geist, Arial, sans-serif" font-size="${fontSize}">${(s.text || '').replace(/&/g,'&amp;').replace(/</g,'&lt;')}</text>`)
        continue
      }

      if (s.tool === 'note' && pts.length >= 2) {
        const x1 = pts[0].x, y1 = pts[0].y
        const x2 = pts[pts.length - 1].x, y2 = pts[pts.length - 1].y
        const left = Math.min(x1, x2)
        const top = Math.min(y1, y2)
        const w = Math.abs(x2 - x1)
        const h = Math.abs(y2 - y1)
        svgParts.push(`<rect x="${left}" y="${top}" width="${w}" height="${h}" fill="${stroke}" fill-opacity="${opacity}" stroke="rgba(0,0,0,0.2)"/>`)
        if (s.text) {
          // Basic text placed at padding
          const pad = 8
          const fontSize = 14
          svgParts.push(`<text x="${left+pad}" y="${top+pad}" fill="#111" font-family="Geist, Arial, sans-serif" font-size="${fontSize}">${(s.text||'').replace(/&/g,'&amp;').replace(/</g,'&lt;')}</text>`)
        }
        continue
      }

      if (s.tool === 'arrow' && pts.length >= 2) {
        const a = pts[0], b = pts[pts.length-1]
        svgParts.push(`<path d="M ${a.x} ${a.y} L ${b.x} ${b.y}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}" fill="none" stroke-linecap="round" stroke-linejoin="round" />`)
        svgParts.push(arrowHead(a,b,strokeWidth).replace('currentColor', stroke))
        continue
      }

      const d = pathFor(pts)
      if (!d) continue
      if ((s.tool === 'rect' || s.tool === 'ellipse') && s.fill) {
        svgParts.push(`<path d="${d}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}" fill="${stroke}" />`)
      } else {
        svgParts.push(`<path d="${d}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}" fill="none" stroke-linecap="round" stroke-linejoin="round" />`)
      }
    }

    svgParts.push(`</svg>`)
    const blob = new Blob([svgParts.join('\n')], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `localboard-${boardId}.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  const downloadPDF = () => {
    // Practical approach without extra deps: open PNG in new tab -> user can Save as PDF
    const canvas = canvasRef.current
    if (!canvas) return
    const url = canvas.toDataURL('image/png')
    const w = window.open('about:blank', 'export')
    if (!w) return
    w.document.write(`<img src="${url}" style="max-width:100%" />`)
    w.document.close()
  }

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target && (e.target as HTMLElement).tagName === 'INPUT') return
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === 'z') {
          e.preventDefault()
          // Undo
          for (let i = strokes.length - 1; i >= 0; i--) {
            const removed = strokes.get(i)
            strokes.delete(i, 1)
            ;(redoStackRef.current as any[]).push(removed)
            break
          }
          return
        }
        if (e.shiftKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
          e.preventDefault()
          const item = (redoStackRef.current as any[]).pop()
          if (item) strokes.push([item])
          return
        }
      }
      // Tool numbers
      if (e.key === '1') setTool('pen')
      if (e.key === '2') setTool('line')
      if (e.key === '3') setTool('rect')
      if (e.key === '4') setTool('ellipse')
      if (e.key === '5') setTool('arrow')
      if (e.key === '6') setTool('eraser')
      if (e.key === '7') setTool('text')
      if (e.key === '8') setTool('note')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [strokes])

  return (
    <div className="flex h-full">
      {/* Sidebar Tools */}
      <aside className="hidden md:flex w-72 shrink-0 flex-col border-r bg-card/50 backdrop-blur-sm">
        <div className="p-4 flex items-center gap-2">
          <div className="size-8 rounded-md bg-primary/15 grid place-items-center">
            <Paintbrush className="size-4 text-primary" />
          </div>
          <div>
            <h2 className="font-semibold leading-tight">Board: {boardId}</h2>
            <p className="text-xs text-muted-foreground">Offline-first. Local sync</p>
          </div>
        </div>
        <Separator />

        {/* Tools */}
        <div className="p-4">
          <div className="flex items-center gap-2 mb-3">
            <Paintbrush className="size-4 text-muted-foreground" />
            <span className="text-sm font-medium">Tools</span>
          </div>
          <div className="grid grid-cols-8 gap-2">
            <Button variant={tool==='pen'?'default':'outline'} size="icon" aria-label="Pen" onClick={()=>setTool('pen')}>
              <Pencil className="size-4" />
            </Button>
            <Button variant={tool==='line'?'default':'outline'} size="icon" aria-label="Line" onClick={()=>setTool('line')}>
              <Minus className="size-4" />
            </Button>
            <Button variant={tool==='rect'?'default':'outline'} size="icon" aria-label="Rectangle" onClick={()=>setTool('rect')}>
              <Square className="size-4" />
            </Button>
            <Button variant={tool==='ellipse'?'default':'outline'} size="icon" aria-label="Ellipse" onClick={()=>setTool('ellipse')}>
              <Circle className="size-4" />
            </Button>
            <Button variant={tool==='arrow'?'default':'outline'} size="icon" aria-label="Arrow" onClick={()=>setTool('arrow')}>
              <ArrowRight className="size-4" />
            </Button>
            <Button variant={tool==='eraser'?'default':'outline'} size="icon" aria-label="Eraser" onClick={()=>setTool('eraser')}>
              <Eraser className="size-4" />
            </Button>
            <Button variant={tool==='text'?'default':'outline'} size="icon" aria-label="Text" onClick={()=>setTool('text')}>
              <Type className="size-4" />
            </Button>
            <Button variant={tool==='note'?'default':'outline'} size="icon" aria-label="Note" onClick={()=>setTool('note')}>
              <StickyNote className="size-4" />
            </Button>
          </div>
        </div>

        <Separator />

        {/* Appearance */}
        <div className="p-4">
          <div className="flex items-center gap-2 mb-3">
            <Palette className="size-4 text-muted-foreground" />
            <span className="text-sm font-medium">Appearance</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {palette.map((c) => (
              <button
                key={c}
                className={`h-7 w-7 rounded-full border shadow-sm transition-transform hover:scale-105 ${
                  color === c ? 'ring-2 ring-offset-2 ring-primary ring-offset-background' : ''
                }`}
                style={{ backgroundColor: c }}
                onClick={() => setColor(c)}
                aria-label={`Choose ${c}`}
              />
            ))}
            <label className="h-7 w-7 rounded-full border grid place-items-center cursor-pointer bg-background">
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="sr-only"
                aria-label="Custom color"
              />
              <div className="h-4 w-4 rounded-full border" style={{ backgroundColor: color }} />
            </label>
          </div>
        </div>

        {/* Size & Opacity */}
        <div className="px-4 pb-2">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Brush Size</span>
            <span className="text-xs text-muted-foreground">{size}px</span>
          </div>
          <div className="flex items-center gap-3 mb-3">
            <div className="h-4 w-4 rounded-full" style={{ backgroundColor: color, opacity: 0.6 }} />
            <Slider min={1} max={24} value={[size]} onValueChange={(v) => setSize(v[0] ?? 4)} />
          </div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Opacity</span>
            <span className="text-xs text-muted-foreground">{Math.round(opacity * 100)}%</span>
          </div>
          <Slider min={20} max={100} value={[Math.round(opacity*100)]} onValueChange={(v)=> setOpacity((v[0] ?? 95)/100)} />
        </div>

        {/* Fill toggle */}
        <div className="px-4 pb-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={fill} onChange={(e)=>setFill(e.target.checked)} />
            Fill shapes (rect/ellipse)
          </label>
        </div>

        <Separator />

        {/* Grid & Snap */}
        <div className="px-4 pb-4">
          <div className="flex items-center justify-between mb-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={snap} onChange={(e)=>setSnap(e.target.checked)} />
              Snap to grid
            </label>
            <span className="text-xs text-muted-foreground">{gridSize}px</span>
          </div>
          <Slider min={8} max={64} value={[gridSize]} onValueChange={(v)=> setGridSize(v[0] ?? 24)} />
        </div>

        <Separator />

        {/* Identity */}
        <div className="px-4 pb-2">
          <div className="text-sm font-medium mb-2">Your name</div>
          <Input value={userName} onChange={(e)=>setUserName(e.target.value)} placeholder="Enter display name" />
        </div>

        <Separator />

        {/* Actions */}
        <div className="p-4 mt-auto flex flex-col gap-2">
          <div className="flex gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" className="flex-1" onClick={downloadPNG}>
                  <Download className="size-4" />
                  Export PNG
                </Button>
              </TooltipTrigger>
              <TooltipContent>Download a PNG snapshot</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="destructive" size="sm" className="flex-1" onClick={clearBoard}>
                  <Trash2 className="size-4" />
                  Clear
                </Button>
              </TooltipTrigger>
              <TooltipContent>Clear all strokes</TooltipContent>
            </Tooltip>
          </div>
          <div className="flex gap-2 mt-2">
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => {
              // Undo: remove last stroke
              for (let i = strokes.length - 1; i >= 0; i--) {
                const removed = strokes.get(i)
                strokes.delete(i, 1)
                redoStackRef.current.push(removed)
                break
              }
            }}>
              Undo
            </Button>
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => {
              const item = redoStackRef.current.pop()
              if (item) strokes.push([item])
            }}>
              Redo
            </Button>
          </div>
          <div className="flex gap-2 mt-2">
            <Button variant="outline" size="sm" className="flex-1" onClick={() => downloadSVG()}>
              Export SVG
            </Button>
            <Button variant="outline" size="sm" className="flex-1" onClick={() => downloadPDF()}>
              Export PDF
            </Button>
          </div>
          <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" disabled>
            <Share2 className="size-4" />
            Share (coming soon)
          </Button>
          <Card className="p-3 mt-2">
            <h3 className="font-medium mb-1">Connection</h3>
            <p className="text-sm text-muted-foreground">
              Server: {connected ? '🟢 Connected' : '🔴 Disconnected'}
            </p>
            {!persistReady ? (
              <p className="text-xs text-muted-foreground mt-2">Loading local data…</p>
            ) : (
              <p className="text-xs text-muted-foreground mt-2">Local data ready.</p>
            )}
          </Card>
        </div>
      </aside>

      {/* Canvas Area */}
      <section className="flex-1 relative dot-grid">
        <WhiteboardCanvas doc={doc} strokes={strokes} color={color} size={size} tool={tool} opacity={opacity} fill={fill} snap={snap} gridSize={gridSize} userName={userName} canvasRef={canvasRef} />

        {/* Floating actions for mobile */}
        <div className="md:hidden absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-2 bg-background/80 backdrop-blur px-2 py-1 rounded-md border shadow-sm">
          <Button variant="outline" size="sm" onClick={downloadPNG}>
            <Download className="size-4" />
          </Button>
          <Button variant="destructive" size="sm" onClick={clearBoard}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </section>

      {/* Right info panel (optional for future) */}
      <div className="hidden lg:block w-6" />
    </div>
  )
}
