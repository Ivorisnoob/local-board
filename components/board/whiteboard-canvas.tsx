"use client"

import type React from "react"

import { useCallback, useEffect, useRef } from "react"
import type * as Y from "yjs"

type Props = {
  doc: Y.Doc
  strokes: Y.Array<any>
  color: string
  size: number
  canvasRef: React.RefObject<HTMLCanvasElement>
}

export default function WhiteboardCanvas({ doc, strokes, color, size, canvasRef }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const isDrawingRef = useRef(false)
  const pointsRef = useRef<Array<{ x: number; y: number }>>([])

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
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      renderAll(ctx)
    }
  }, [canvasRef])

  useEffect(() => {
    resizeCanvas()
    window.addEventListener("resize", resizeCanvas)
    return () => window.removeEventListener("resize", resizeCanvas)
  }, [resizeCanvas])

  // Render helper
  const renderAll = (ctx?: CanvasRenderingContext2D | null) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = ctx || canvas.getContext("2d")
    if (!context) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    // draw each stroke
    strokes.toArray().forEach((s: any) => {
      const pts = s.points as Array<{ x: number; y: number }>
      if (!pts || pts.length < 2) return
      context.lineJoin = "round"
      context.lineCap = "round"
      context.strokeStyle = s.color || "#000"
      context.lineWidth = s.size || 3
      context.beginPath()
      context.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i++) {
        context.lineTo(pts[i].x, pts[i].y)
      }
      context.stroke()
    })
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

  // Pointer drawing
  const toLocal = (e: PointerEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    isDrawingRef.current = true
    pointsRef.current = [toLocal(e.nativeEvent)]
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return
    const p = toLocal(e.nativeEvent)
    const last = pointsRef.current.at(-1)
    if (!last || last.x !== p.x || last.y !== p.y) {
      pointsRef.current.push(p)
      // draw incremental for responsiveness
      const ctx = canvasRef.current?.getContext("2d")
      if (ctx && pointsRef.current.length > 1) {
        const prev = pointsRef.current[pointsRef.current.length - 2]
        ctx.lineJoin = "round"
        ctx.lineCap = "round"
        ctx.strokeStyle = color
        ctx.lineWidth = size
        ctx.beginPath()
        ctx.moveTo(prev.x, prev.y)
        ctx.lineTo(p.x, p.y)
        ctx.stroke()
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return
    isDrawingRef.current = false
    const pts = pointsRef.current.slice()
    pointsRef.current = []
    if (pts.length >= 2) {
      strokes.push([{ color, size, points: pts }])
    }
  }

  return (
    <div ref={containerRef} className="h-full w-full">
      <canvas
        ref={canvasRef}
        className="touch-none select-none block w-full h-full"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
    </div>
  )
}
