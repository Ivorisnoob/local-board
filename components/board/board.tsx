"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import * as Y from "yjs"
import { IndexeddbPersistence } from "y-indexeddb"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import WhiteboardCanvas from "./whiteboard-canvas"

type Props = {
  boardId: string
}

export default function Board({ boardId }: Props) {
  const doc = useMemo(() => new Y.Doc(), [boardId])
  const strokes = useMemo(() => doc.getArray<any>("strokes"), [doc])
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

    return () => {
      doc.off('update', updateHandler)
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

  return (
    <div className="flex flex-col md:flex-row h-full">
      <header className="w-full md:w-72 border-b md:border-b-0 md:border-r p-4 flex md:flex-col items-center md:items-start gap-3">
        <div className="flex-1">
          <h2 className="font-semibold">Board: {boardId}</h2>
          <p className="text-xs text-muted-foreground">Offline-first. Local P2P sync.</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            aria-label="Stroke color"
            type="color"
            className="h-9 w-9 rounded-md border"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
          <Input
            aria-label="Stroke size"
            type="number"
            className="w-20"
            min={1}
            max={24}
            value={size}
            onChange={(e) => setSize(Number.parseInt(e.target.value || "1"))}
          />
        </div>
      </header>

      <section className="flex-1 relative bg-background">
        <WhiteboardCanvas doc={doc} strokes={strokes} color={color} size={size} canvasRef={canvasRef} />

        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-2">
          <Button variant="secondary" onClick={downloadPNG}>
            Download PNG
          </Button>
          <Button variant="destructive" onClick={clearBoard}>
            Clear Board
          </Button>
        </div>
      </section>

      <aside className="w-full md:w-96 border-t md:border-t-0 md:border-l p-4">
        <Card className="p-3">
          <h3 className="font-medium mb-2">Connection Status</h3>
          <p className="text-sm text-muted-foreground">
            Server: {connected ? '🟢 Connected' : '🔴 Disconnected'}
          </p>
          {!persistReady ? (
            <p className="text-xs text-muted-foreground mt-2">Loading local data…</p>
          ) : (
            <p className="text-xs text-muted-foreground mt-2">Local data ready.</p>
          )}
        </Card>
      </aside>
    </div>
  )
}
