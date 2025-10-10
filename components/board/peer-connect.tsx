"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Label } from "@/components/ui/label"

type Props = {
  onChannel: (channel: RTCDataChannel) => void
}

function waitForIce(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve()
    const check = () => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", check)
        resolve()
      }
    }
    pc.addEventListener("icegatheringstatechange", check)
  })
}

export default function PeerConnect({ onChannel }: Props) {
  // Host state
  const hostPcRef = useRef<RTCPeerConnection | null>(null)
  const hostDcRef = useRef<RTCDataChannel | null>(null)
  const [hostOffer, setHostOffer] = useState("")
  const [hostAnswerInput, setHostAnswerInput] = useState("")
  const [hostConnected, setHostConnected] = useState(false)

  // Join state
  const joinPcRef = useRef<RTCPeerConnection | null>(null)
  const [joinOfferInput, setJoinOfferInput] = useState("")
  const [joinAnswer, setJoinAnswer] = useState("")
  const [joinConnected, setJoinConnected] = useState(false)

  const rtcConfig = useMemo<RTCConfiguration>(() => {
    return { iceServers: [] }
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      hostDcRef.current?.close()
      hostPcRef.current?.close()
      joinPcRef.current?.close()
    }
  }, [])

  const startHosting = async () => {
    // reset
    hostDcRef.current?.close()
    hostPcRef.current?.close()
    setHostOffer("")
    setHostConnected(false)

    const pc = new RTCPeerConnection(rtcConfig)
    hostPcRef.current = pc
    const dc = pc.createDataChannel("board", { ordered: true })
    hostDcRef.current = dc

    dc.onopen = () => {
      setHostConnected(true)
      onChannel(dc)
    }

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await waitForIce(pc)
    const sdp = pc.localDescription
    if (sdp) {
      setHostOffer(JSON.stringify(sdp))
    }
  }

  const acceptHostAnswer = async () => {
    try {
      const answer = JSON.parse(hostAnswerInput)
      await hostPcRef.current?.setRemoteDescription(answer)
    } catch {
      // ignore parse errors
    }
  }

  const joinFromOffer = async () => {
    // reset
    joinPcRef.current?.close()
    setJoinConnected(false)
    setJoinAnswer("")
    try {
      const offer = JSON.parse(joinOfferInput)
      const pc = new RTCPeerConnection(rtcConfig)
      joinPcRef.current = pc

      pc.ondatachannel = (ev) => {
        if (ev.channel.label === "board") {
          ev.channel.onopen = () => {
            setJoinConnected(true)
            onChannel(ev.channel)
          }
        }
      }

      await pc.setRemoteDescription(offer)
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      await waitForIce(pc)
      const sdp = pc.localDescription
      if (sdp) {
        setJoinAnswer(JSON.stringify(sdp))
      }
    } catch {
      // ignore parse errors
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">Peer-to-Peer Connect</h3>
      <p className="text-xs text-muted-foreground">
        Manual, offline signaling with copy/paste. Exchange Offer/Answer with your peer on the same Wi‑Fi.
      </p>

      <Tabs defaultValue="host">
        <TabsList className="grid grid-cols-2">
          <TabsTrigger value="host">Host</TabsTrigger>
          <TabsTrigger value="join">Join</TabsTrigger>
        </TabsList>

        <TabsContent value="host" className="space-y-3">
          <Button onClick={startHosting}>Create Offer</Button>
          <div className="space-y-1">
            <Label htmlFor="host-offer">Offer (send to peer)</Label>
            <Textarea id="host-offer" value={hostOffer} readOnly rows={6} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="host-answer">Answer (paste from peer)</Label>
            <Textarea
              id="host-answer"
              placeholder="Paste peer's Answer JSON"
              value={hostAnswerInput}
              onChange={(e) => setHostAnswerInput(e.target.value)}
              rows={6}
            />
          </div>
          <Button variant="secondary" onClick={acceptHostAnswer}>
            Accept Answer
          </Button>
          <p className="text-xs text-muted-foreground">Status: {hostConnected ? "Connected" : "Waiting…"}</p>
        </TabsContent>

        <TabsContent value="join" className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="join-offer">Offer (paste from host)</Label>
            <Textarea
              id="join-offer"
              placeholder="Paste host's Offer JSON"
              value={joinOfferInput}
              onChange={(e) => setJoinOfferInput(e.target.value)}
              rows={6}
            />
          </div>
          <Button onClick={joinFromOffer}>Create Answer</Button>
          <div className="space-y-1">
            <Label htmlFor="join-answer">Answer (send to host)</Label>
            <Textarea id="join-answer" value={joinAnswer} readOnly rows={6} />
          </div>
          <p className="text-xs text-muted-foreground">Status: {joinConnected ? "Connected" : "Waiting…"}</p>
        </TabsContent>
      </Tabs>
    </div>
  )
}
