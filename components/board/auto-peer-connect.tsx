"use client"

import { useEffect, useRef, useState } from "react"

type Props = {
  boardId: string
  onChannel: (channel: RTCDataChannel) => void
}

export default function AutoPeerConnect({ boardId, onChannel }: Props) {
  const [peerCount, setPeerCount] = useState(0)
  const wsRef = useRef<WebSocket | null>(null)
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map())

  useEffect(() => {
    const ws = new WebSocket(`ws://${window.location.host}/ws`)
    wsRef.current = ws

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join', boardId }))
    }

    ws.onmessage = async (event) => {
      const msg = JSON.parse(event.data)
      
      if (msg.type === 'signal') {
        const { from, signal } = msg

        if (signal.type === 'offer') {
          // Received offer, create answer
          const pc = new RTCPeerConnection({ iceServers: [] })
          pcsRef.current.set(from, pc)

          pc.ondatachannel = (ev) => {
            if (ev.channel.label === 'board') {
              ev.channel.onopen = () => {
                setPeerCount(prev => prev + 1)
                onChannel(ev.channel)
              }
              ev.channel.onclose = () => {
                setPeerCount(prev => Math.max(0, prev - 1))
              }
            }
          }

          await pc.setRemoteDescription(signal)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)

          ws.send(JSON.stringify({
            type: 'signal',
            from: ws.url,
            to: from,
            signal: pc.localDescription
          }))

        } else if (signal.type === 'answer') {
          // Received answer to our offer
          const pc = pcsRef.current.get(from)
          if (pc) {
            await pc.setRemoteDescription(signal)
          }
        } else if (signal.candidate) {
          // ICE candidate
          const pc = pcsRef.current.get(from)
          if (pc) {
            await pc.addIceCandidate(signal)
          }
        }
      } else if (msg.type === 'peer-joined') {
        // New peer joined, create offer
        const peerId = msg.peerId
        const pc = new RTCPeerConnection({ iceServers: [] })
        pcsRef.current.set(peerId, pc)

        const dc = pc.createDataChannel('board', { ordered: true })
        dc.onopen = () => {
          setPeerCount(prev => prev + 1)
          onChannel(dc)
        }
        dc.onclose = () => {
          setPeerCount(prev => Math.max(0, prev - 1))
        }

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            ws.send(JSON.stringify({
              type: 'signal',
              from: ws.url,
              to: peerId,
              signal: event.candidate
            }))
          }
        }

        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)

        ws.send(JSON.stringify({
          type: 'signal',
          from: ws.url,
          to: peerId,
          signal: pc.localDescription
        }))
      }
    }

    return () => {
      ws.close()
      pcsRef.current.forEach(pc => pc.close())
      pcsRef.current.clear()
    }
  }, [boardId, onChannel])

  return (
    <div className="text-xs text-muted-foreground">
      Connected peers: {peerCount}
    </div>
  )
}
