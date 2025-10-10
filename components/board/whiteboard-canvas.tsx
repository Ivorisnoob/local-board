"use client"

import type React from "react"

import { useCallback, useEffect, useRef, useState } from "react"
import type * as Y from "yjs"

type Tool = 'pen' | 'line' | 'rect' | 'ellipse' | 'arrow' | 'eraser' | 'text' | 'note'

type Props = {
  doc: Y.Doc
  strokes: Y.Array<any>
  color: string
  size: number
  tool: Tool
  opacity: number
  fill: boolean
  snap: boolean
  gridSize: number
  userName?: string
  canvasRef: React.RefObject<HTMLCanvasElement>
}

type RemoteCursor = {
  x: number
  y: number
  color: string
  name: string
  lastUpdate: number
}

type RemoteStroke = {
  points: Array<{ x: number; y: number }>
  color: string
  size: number
  userId: string
  tool?: Tool
  opacity?: number
  fill?: boolean
}

export default function WhiteboardCanvas({ doc, strokes, color, size, tool, opacity, fill, snap, gridSize, userName, canvasRef }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const isDrawingRef = useRef(false)
  const pointsRef = useRef<Array<{ x: number; y: number }>>([])
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null)
  const userIdRef = useRef(`user-${Math.random().toString(36).substr(2, 9)}`)
  
  // Track remote cursors and live strokes
  const [remoteCursors, setRemoteCursors] = useState<Map<string, RemoteCursor>>(new Map())
  const [remoteStrokes, setRemoteStrokes] = useState<Map<string, RemoteStroke>>(new Map())
  const animationFrameRef = useRef<number>()
  const lastCursorBroadcast = useRef<number>(0)
  const lastStrokeBroadcast = useRef<number>(0)
  const throttleMs = 50 // Throttle broadcasts to 20fps
  
  // Get or create awareness map for cursor sharing
  const awarenessRef = useRef<Y.Map<any>>()
  useEffect(() => {
    const awareness = doc.getMap('awareness')
    awarenessRef.current = awareness
    
    // Listen for awareness updates (cursors and live strokes)
    const onAwarenessUpdate = () => {
      const cursors = new Map<string, RemoteCursor>()
      const strokes = new Map<string, RemoteStroke>()
      const now = Date.now()
      
      awareness.forEach((data: any, userId: string) => {
        if (userId === userIdRef.current) return // Skip own cursor
        
        // Update cursors (only show recent ones)
        if (data.cursor && now - data.cursor.lastUpdate < 5000) {
          cursors.set(userId, data.cursor)
        }
        
        // Update live strokes
        if (data.liveStroke && data.liveStroke.points.length > 0) {
          strokes.set(userId, data.liveStroke)
        }
      })
      
      setRemoteCursors(cursors)
      setRemoteStrokes(strokes)
    }
    
    // Observe the awareness map specifically
    awareness.observe(onAwarenessUpdate)
    doc.on('update', onAwarenessUpdate)
    
    return () => {
      awareness.unobserve(onAwarenessUpdate)
      doc.off('update', onAwarenessUpdate)
    }
  }, [doc])

  // Resize canvas to device pixel ratio and container size
  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current
    const parent = containerRef.current
    if (!canvas || !parent) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const rect = parent.getBoundingClientRect()
    const width = Math.max(1, Math.floor(rect.width))
    const height = Math.max(1, Math.floor(rect.height))
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    const ctx = canvas.getContext("2d")
    if (ctx) {
      // Transform is set during renderAll based on DPR and pan/zoom
      renderAll(ctx)
    }
  }, [canvasRef, remoteStrokes])

  useEffect(() => {
    resizeCanvas()
    window.addEventListener("resize", resizeCanvas)
    return () => window.removeEventListener("resize", resizeCanvas)
  }, [resizeCanvas])

  // Helpers
  const drawStroke = (context: CanvasRenderingContext2D, pts: Array<{x:number;y:number}>, strokeColor: string, strokeSize: number, alpha = 1, smooth = true, composite?: GlobalCompositeOperation) => {
    if (!pts || pts.length < 2) return
    context.save()
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.strokeStyle = strokeColor
    context.lineWidth = strokeSize
    context.globalAlpha = alpha
    if (composite) context.globalCompositeOperation = composite

    const drawPoints = smooth ? smoothStroke(pts) : pts

    context.beginPath()
    context.moveTo(drawPoints[0].x, drawPoints[0].y)
    for (let i = 1; i < drawPoints.length; i++) {
      context.lineTo(drawPoints[i].x, drawPoints[i].y)
    }
    context.stroke()
    context.restore()
  }

  const smoothStroke = (pts: Array<{x:number;y:number}>): Array<{x:number;y:number}> => {
    if (pts.length < 3) return pts
    const smoothed: Array<{x:number;y:number}> = []
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i]
      const p1 = pts[i + 1]
      const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }
      if (i === 0) smoothed.push(p0)
      smoothed.push(mid)
    }
    smoothed.push(pts[pts.length - 1])
    return smoothed
  }

  const rectPoints = (a: {x:number;y:number}, b: {x:number;y:number}): Array<{x:number;y:number}> => {
    const x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y
    return [ {x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2},{x:x1,y:y1} ]
  }

  const ellipsePoints = (a: {x:number;y:number}, b: {x:number;y:number}, segments = 48): Array<{x:number;y:number}> => {
    const cx = (a.x + b.x) / 2
    const cy = (a.y + b.y) / 2
    const rx = Math.abs(b.x - a.x) / 2
    const ry = Math.abs(b.y - a.y) / 2
    const pts: Array<{x:number;y:number}> = []
    for (let i = 0; i <= segments; i++) {
      const t = (i / segments) * Math.PI * 2
      pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) })
    }
    return pts
  }

  const arrowPoints = (a: {x:number;y:number}, b: {x:number;y:number}): Array<{x:number;y:number}> => {
    // Only shaft points; arrowhead drawn separately for correctness
    return [a, b]
  }

  const drawArrow = (context: CanvasRenderingContext2D, a: {x:number;y:number}, b: {x:number;y:number}, strokeColor: string, strokeSize: number, alpha = 1) => {
    context.save()
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.strokeStyle = strokeColor
    context.lineWidth = strokeSize
    context.globalAlpha = alpha

    // Shaft
    context.beginPath()
    context.moveTo(a.x, a.y)
    context.lineTo(b.x, b.y)
    context.stroke()

    // Arrowhead
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    const headLen = Math.max(8, strokeSize * 3)
    const left = { x: b.x - headLen * Math.cos(angle - Math.PI / 6), y: b.y - headLen * Math.sin(angle - Math.PI / 6) }
    const right = { x: b.x - headLen * Math.cos(angle + Math.PI / 6), y: b.y - headLen * Math.sin(angle + Math.PI / 6) }

    context.beginPath()
    context.moveTo(b.x, b.y)
    context.lineTo(left.x, left.y)
    context.moveTo(b.x, b.y)
    context.lineTo(right.x, right.y)
    context.stroke()

    context.restore()
  }

  const drawPath = (context: CanvasRenderingContext2D, pts: Array<{x:number;y:number}>) => {
    context.beginPath()
    context.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i++) {
      context.lineTo(pts[i].x, pts[i].y)
    }
  }

  // Pan/Zoom state
  const zoomRef = useRef(1)
  const panRef = useRef({ x: 0, y: 0 })
  const isPanningRef = useRef(false)
  const spacePressedRef = useRef(false)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spacePressedRef.current = true
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spacePressedRef.current = false
        isPanningRef.current = false
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  // Render helper (single source of truth render)
  const renderAll = (ctx?: CanvasRenderingContext2D | null) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = ctx || canvas.getContext('2d')
    if (!context) return

    const dpr = Math.max(1, window.devicePixelRatio || 1)
    // Reset and clear
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    // Apply DPR + pan/zoom
    context.setTransform(dpr * zoomRef.current, 0, 0, dpr * zoomRef.current, panRef.current.x * dpr, panRef.current.y * dpr)

    // Draw completed strokes
    strokes.toArray().forEach((s: any) => {
      const pts = s.points as Array<{ x: number; y: number }>
      const kind = (s.tool as Tool) || 'pen'
      const alpha = typeof s.opacity === 'number' ? s.opacity : 1
      if (kind === 'arrow' && pts.length >= 2) {
        drawArrow(context, pts[0], pts[pts.length - 1], s.color || '#000', s.size || 3, alpha)
      } else if (kind === 'eraser') {
        drawStroke(context, pts, '#000', s.size || 16, alpha, false, 'destination-out')
      } else if (kind === 'text' && pts.length >= 1 && s.text) {
        context.save()
        context.globalAlpha = alpha
        context.fillStyle = s.color || '#000'
        context.textBaseline = 'top'
        context.font = `${Math.max(12, (s.size || 4) * 4 + 12)}px Geist, Arial, sans-serif`
        context.fillText(s.text, pts[0].x, pts[0].y)
        context.restore()
      } else if (kind === 'note' && pts.length >= 2 && s.text) {
        // Render sticky note as filled rect with text
        context.save()
        context.globalAlpha = alpha
        const x1 = pts[0].x, y1 = pts[0].y
        const x2 = pts[pts.length - 1].x, y2 = pts[pts.length - 1].y
        const left = Math.min(x1, x2)
        const top = Math.min(y1, y2)
        const w = Math.abs(x2 - x1)
        const h = Math.abs(y2 - y1)
        context.fillStyle = s.color || '#f5d90a'
        context.strokeStyle = 'rgba(0,0,0,0.2)'
        context.lineWidth = 1
        context.fillRect(left, top, w, h)
        context.strokeRect(left, top, w, h)
        // Text wrapping
        const padding = 8
        const maxWidth = w - padding * 2
        context.fillStyle = '#111'
        context.font = `14px Geist, Arial, sans-serif`
        context.textBaseline = 'top'
        wrapAndDrawText(context, s.text, left + padding, top + padding, maxWidth, 18)
        context.restore()
      } else {
        const smooth = kind === 'pen'
        if ((kind === 'rect' || kind === 'ellipse') && s.fill) {
          context.save()
          context.lineJoin = 'round'
          context.lineCap = 'round'
          context.strokeStyle = s.color || '#000'
          context.lineWidth = s.size || 3
          context.globalAlpha = alpha
          drawPath(context, pts)
          context.fillStyle = s.color || '#000'
          context.fill()
          context.stroke()
          context.restore()
        } else {
          drawStroke(context, pts, s.color || '#000', s.size || 3, alpha, smooth)
        }
      }
    })

    // Draw live strokes from remote users with slight transparency
    remoteStrokes.forEach((stroke) => {
      const kind = (stroke.tool as Tool) || 'pen'
      const alpha = typeof stroke.opacity === 'number' ? stroke.opacity : 0.7
      if (kind === 'arrow' && stroke.points.length >= 2) {
        drawArrow(context, stroke.points[0], stroke.points[stroke.points.length - 1], stroke.color, stroke.size, alpha)
      } else if (kind === 'eraser') {
        drawStroke(context, stroke.points, '#000', stroke.size, alpha, false, 'destination-out')
      } else if ((kind === 'rect' || kind === 'ellipse') && stroke.fill) {
        context.save()
        context.lineJoin = 'round'
        context.lineCap = 'round'
        context.strokeStyle = stroke.color
        context.lineWidth = stroke.size
        context.globalAlpha = alpha
        drawPath(context, stroke.points)
        context.fillStyle = stroke.color
        context.fill()
        context.stroke()
        context.restore()
      } else {
        const smooth = kind === 'pen'
        drawStroke(context, stroke.points, stroke.color, stroke.size, alpha, smooth)
      }
    })

    // Draw local live preview (no mutation yet)
    if (isDrawingRef.current && pointsRef.current.length > 0) {
      if (tool === 'arrow' && pointsRef.current.length >= 2) {
        drawArrow(context, pointsRef.current[0], pointsRef.current[pointsRef.current.length - 1], color, size, opacity)
      } else if (tool === 'eraser') {
        drawStroke(context, pointsRef.current, '#000', size, opacity, false, 'destination-out')
      } else if ((tool === 'rect' || tool === 'ellipse') && fill) {
        context.save()
        context.lineJoin = 'round'
        context.lineCap = 'round'
        context.strokeStyle = color
        context.lineWidth = size
        context.globalAlpha = opacity
        drawPath(context, pointsRef.current)
        context.fillStyle = color
        context.fill()
        context.stroke()
        context.restore()
      } else if (tool === 'text') {
        context.save()
        context.globalAlpha = opacity
        context.fillStyle = color
        context.textBaseline = 'top'
        context.font = `${Math.max(12, size * 4 + 12)}px Geist, Arial, sans-serif`
        context.fillText('(text)', pointsRef.current[0].x, pointsRef.current[0].y)
        context.restore()
      } else if (tool === 'note') {
        context.save()
        const a = pointsRef.current[0]
        const b = pointsRef.current[pointsRef.current.length-1]
        const left = Math.min(a.x, b.x)
        const top = Math.min(a.y, b.y)
        const w = Math.abs(b.x - a.x)
        const h = Math.abs(b.y - a.y)
        context.globalAlpha = opacity
        context.fillStyle = color
        context.fillRect(left, top, w, h)
        context.restore()
      } else {
        const smooth = tool === 'pen'
        const pts = pointsRef.current
        drawStroke(context, pts, color, size, opacity, smooth)
      }
    }
  }

  // Observe Yjs updates for re-render
  useEffect(() => {
    const onUpdate = () => {
      const ctx = canvasRef.current?.getContext("2d")
      if (ctx) renderAll(ctx)
    }
    const unsub = (doc as any).on("update", onUpdate)
    onUpdate()
    return () => {
      ;(doc as any).off("update", onUpdate)
      if (typeof unsub === "function") unsub()
    }
  }, [doc])
  
  // Re-render when remote strokes or cursors change
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d")
    if (ctx) renderAll(ctx)
  }, [remoteStrokes])
  
  // Broadcast cursor position (throttled)
  const broadcastCursor = useCallback((x: number, y: number) => {
    const now = Date.now()
    if (now - lastCursorBroadcast.current < throttleMs) return
    lastCursorBroadcast.current = now
    
    const awareness = awarenessRef.current
    if (!awareness) return
    
    const myData = awareness.get(userIdRef.current) || {}
    awareness.set(userIdRef.current, {
      ...myData,
      cursor: { x, y, color, name: userName || userIdRef.current, lastUpdate: now }
    })
  }, [color, throttleMs])
  
  // Broadcast live stroke (throttled)
  const broadcastLiveStroke = useCallback((points: Array<{ x: number; y: number }>) => {
    const now = Date.now()
    if (now - lastStrokeBroadcast.current < throttleMs) return
    lastStrokeBroadcast.current = now
    
    const awareness = awarenessRef.current
    if (!awareness) return
    
    const myData = awareness.get(userIdRef.current) || {}
    awareness.set(userIdRef.current, {
      ...myData,
      liveStroke: { points, color, size, userId: userIdRef.current, tool, opacity, fill }
    })
  }, [color, size, throttleMs, tool])
  
  // Clear live stroke
  const clearLiveStroke = useCallback(() => {
    const awareness = awarenessRef.current
    if (!awareness) return
    
    const myData = awareness.get(userIdRef.current) || {}
    awareness.set(userIdRef.current, {
      ...myData,
      liveStroke: null
    })
  }, [])

  // Pointer drawing
  const toLocal = (e: PointerEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    let x = e.clientX - rect.left
    let y = e.clientY - rect.top
    if (snap && gridSize > 1) {
      x = Math.round(x / gridSize) * gridSize
      y = Math.round(y / gridSize) * gridSize
    }
    return { x, y }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)

    // Middle click or space-drag pans
    if (e.button === 1 || spacePressedRef.current) {
      isPanningRef.current = true
      lastPointerPosRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY }
      return
    }

    isDrawingRef.current = true
    const point = toLocal(e.nativeEvent)
    startRef.current = point
    lastPointerPosRef.current = point
    pointsRef.current = [point]
    broadcastCursor(point.x, point.y)
    broadcastLiveStroke([point])
    const ctx = canvasRef.current?.getContext('2d')
    if (ctx) renderAll(ctx)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Handle panning
    if (isPanningRef.current && lastPointerPosRef.current) {
      const dx = e.nativeEvent.clientX - lastPointerPosRef.current.x
      const dy = e.nativeEvent.clientY - lastPointerPosRef.current.y
      panRef.current = { x: panRef.current.x + dx, y: panRef.current.y + dy }
      lastPointerPosRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY }
      const ctx = canvasRef.current?.getContext('2d')
      if (ctx) renderAll(ctx)
      return
    }

    const p = toLocal(e.nativeEvent)
    lastPointerPosRef.current = p

    // Always broadcast cursor position for remote users
    broadcastCursor(p.x, p.y)

    if (!isDrawingRef.current) {
      const ctx = canvasRef.current?.getContext('2d')
      if (ctx) renderAll(ctx)
      return
    }

    // Update local preview points based on tool
    const start = startRef.current || p
    let previewPts: Array<{x:number;y:number}>

    switch (tool) {
      case 'line':
        previewPts = [start, p]
        break
      case 'rect':
        previewPts = rectPoints(start, p)
        break
      case 'ellipse':
        previewPts = ellipsePoints(start, p)
        break
      case 'arrow':
        previewPts = arrowPoints(start, p)
        break
      case 'text':
        previewPts = [start]
        break
      case 'note':
        // Default size during drag unless user drags to size
        previewPts = rectPoints(start, p)
        break
      case 'pen':
      default:
        // Freehand pen: append new point
        const last = pointsRef.current.at(-1)
        if (!last || last.x !== p.x || last.y !== p.y) {
          pointsRef.current.push(p)
        }
        previewPts = pointsRef.current
        break
    }

    pointsRef.current = previewPts

    // Broadcast live stroke progress
    broadcastLiveStroke(pointsRef.current)

    // Re-render
    const ctx = canvasRef.current?.getContext('2d')
    if (ctx) renderAll(ctx)
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPanningRef.current) {
      isPanningRef.current = false
      return
    }
    if (!isDrawingRef.current) return
    isDrawingRef.current = false
    const p = toLocal(e.nativeEvent)

    // Special handling for text/note tools: prompt for text
    if (tool === 'text') {
      const text = window.prompt('Enter text')
      if (text && text.trim().length > 0) {
        const stroke: any = { color, size, points: [p], tool: 'text', opacity, fill: false, text, createdBy: userIdRef.current }
        strokes.push([stroke])
      }
      clearLiveStroke()
      const ctx = canvasRef.current?.getContext('2d')
      if (ctx) renderAll(ctx)
      return
    }
    if (tool === 'note') {
      const text = window.prompt('Enter note') || ''
      const start = startRef.current || p
      const end = p
      const pts = [start, end]
      const stroke: any = { color, size, points: pts, tool: 'note', opacity, fill: true, text, createdBy: userIdRef.current }
      strokes.push([stroke])
      clearLiveStroke()
      const ctx = canvasRef.current?.getContext('2d')
      if (ctx) renderAll(ctx)
      startRef.current = null
      pointsRef.current = []
      return
    }

    // Finalize points for shape tools
    if (startRef.current) {
      switch (tool) {
        case 'line':
          pointsRef.current = [startRef.current, p]
          break
        case 'rect':
          pointsRef.current = rectPoints(startRef.current, p)
          break
        case 'ellipse':
          pointsRef.current = ellipsePoints(startRef.current, p)
          break
        case 'arrow':
          pointsRef.current = arrowPoints(startRef.current, p)
          break
        case 'pen':
        default:
          // keep pointsRef as-is
          break
      }
    }

    const pts = pointsRef.current.slice()
    pointsRef.current = []
    startRef.current = null

    // Clear live stroke broadcast but keep cursor
    clearLiveStroke()

    // Update cursor position one last time
    const awareness = awarenessRef.current
    if (awareness) {
      const myData = awareness.get(userIdRef.current) || {}
      awareness.set(userIdRef.current, {
        ...myData,
        cursor: { x: p.x, y: p.y, color, name: userName || userIdRef.current, lastUpdate: Date.now() },
        liveStroke: null
      })
    }

    if (pts.length >= 2) {
      const stroke = { color, size, points: pts, tool, opacity, fill, createdBy: userIdRef.current }
      strokes.push([stroke])
    }

    const ctx = canvasRef.current?.getContext('2d')
    if (ctx) renderAll(ctx)
  }

  function wrapAndDrawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
    const words = text.split(/\s+/)
    let line = ''
    let cy = y
    for (let n = 0; n < words.length; n++) {
      const testLine = line + (line ? ' ' : '') + words[n]
      const metrics = ctx.measureText(testLine)
      const testWidth = metrics.width
      if (testWidth > maxWidth && n > 0) {
        ctx.fillText(line, x, cy)
        line = words[n]
        cy += lineHeight
      } else {
        line = testLine
      }
    }
    if (line) ctx.fillText(line, x, cy)
  }

  const onPointerLeave = () => {
    // Clear cursor when leaving canvas
    const awareness = awarenessRef.current
    if (awareness) {
      const myData = awareness.get(userIdRef.current) || {}
      awareness.set(userIdRef.current, {
        ...myData,
        cursor: null
      })
    }
  }

  // Wheel zoom/pan
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top }

    if (e.ctrlKey || e.metaKey) {
      const zoomFactor = Math.exp(-e.deltaY * 0.001)
      const newZoom = Math.min(4, Math.max(0.2, zoomRef.current * zoomFactor))
      // Keep pointer position stable under zoom
      const sceneX = (pointer.x - panRef.current.x) / zoomRef.current
      const sceneY = (pointer.y - panRef.current.y) / zoomRef.current
      panRef.current = {
        x: pointer.x - sceneX * newZoom,
        y: pointer.y - sceneY * newZoom,
      }
      zoomRef.current = newZoom
    } else {
      // Trackpad scroll pans
      panRef.current = { x: panRef.current.x - e.deltaX, y: panRef.current.y - e.deltaY }
    }
    const ctx = canvas.getContext('2d')
    if (ctx) renderAll(ctx)
  }

  return (
    <div ref={containerRef} className="h-full w-full relative">
      <canvas
        ref={canvasRef}
        className="touch-none select-none block w-full h-full"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerLeave}
        onWheel={onWheel}
      />

      {/* Zoom controls */}
      <div className="absolute bottom-3 right-3 flex flex-col gap-2 bg-background/80 backdrop-blur rounded-md border shadow-sm p-1">
        <button className="px-2 py-1 text-sm" onClick={() => { zoomRef.current = Math.min(4, zoomRef.current * 1.2); const ctx = canvasRef.current?.getContext('2d'); if (ctx) renderAll(ctx) }}>+
        </button>
        <button className="px-2 py-1 text-sm" onClick={() => { zoomRef.current = Math.max(0.2, zoomRef.current / 1.2); const ctx = canvasRef.current?.getContext('2d'); if (ctx) renderAll(ctx) }}>-
        </button>
        <button className="px-2 py-1 text-xs" onClick={() => { zoomRef.current = 1; panRef.current = {x:0,y:0}; const ctx = canvasRef.current?.getContext('2d'); if (ctx) renderAll(ctx) }}>Reset
        </button>
      </div>
      
      {/* Remote cursors */}
      {Array.from(remoteCursors.entries()).map(([userId, cursor]) => (
        <div
          key={userId}
          className="absolute pointer-events-none transition-all duration-75 ease-out"
          style={{
            left: cursor.x,
            top: cursor.y,
            transform: 'translate(-50%, -50%)'
          }}
        >
          <div 
            className="w-4 h-4 rounded-full border-2 border-white shadow-lg animate-pulse"
            style={{ backgroundColor: cursor.color }}
          />
          <div className="mt-1 px-2 py-0.5 bg-black/75 text-white text-xs rounded whitespace-nowrap">
            {cursor.name.slice(0, 8)}
          </div>
        </div>
      ))}
    </div>
  )
}
