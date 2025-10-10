"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

function randomBoardId() {
  // Simple, readable board id
  return Math.random().toString(36).slice(2, 8)
}

export default function HomePage() {
  const router = useRouter()
  const [joinId, setJoinId] = useState("")

  return (
    <main className="mx-auto max-w-2xl p-6 flex flex-col gap-6">
      <header className="text-center">
        <h1 className="text-3xl font-semibold text-balance">LocalBoard</h1>
        <p className="text-muted-foreground mt-2 text-pretty">
          Offline-first collaborative whiteboard. Works over local Wi‑Fi. No cloud.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Start a new board</CardTitle>
          <CardDescription>Create a fresh canvas and invite peers over local network.</CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <Button
            className="shrink-0"
            onClick={() => {
              const id = randomBoardId()
              router.push(`/board/${id}`)
            }}
          >
            Create Board
          </Button>
          <p className="text-sm text-muted-foreground">Generates a short ID like "a1b2c3".</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Join an existing board</CardTitle>
          <CardDescription>Enter a board ID to open its canvas.</CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Input
            placeholder="Enter board id (e.g. a1b2c3)"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value.trim())}
          />
          <Button
            onClick={() => {
              if (joinId) router.push(`/board/${joinId}`)
            }}
          >
            Join
          </Button>
        </CardContent>
      </Card>

      <section className="text-sm text-muted-foreground">
        <p className="leading-relaxed">
          Tip: For P2P sync, exchange offers/answers by copy/paste in the board screen. Works offline on the same
          network.
        </p>
      </section>
    </main>
  )
}
