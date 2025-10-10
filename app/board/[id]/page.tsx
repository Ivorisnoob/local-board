import { notFound } from "next/navigation"
import Board from "@/components/board/board"

export default async function BoardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!id) return notFound()

  return (
    <main className="h-svh flex flex-col">
      <Board boardId={id} />
    </main>
  )
}
