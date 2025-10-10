import * as Y from "yjs"

const MSG_SYNC_FULL = 0x01
const MSG_UPDATE = 0x02

function encodeMessage(kind: number, update: Uint8Array) {
  const out = new Uint8Array(1 + update.byteLength)
  out[0] = kind
  out.set(update, 1)
  return out.buffer // ArrayBuffer
}

function decodeMessage(
  data: ArrayBuffer | ArrayBufferLike | Blob | string,
): { kind: number; payload?: Uint8Array } | null {
  if (typeof data === "string") return null
  if (data instanceof Blob) {
    // Not expected in our flow; ignore.
    return null
  }
  const u8 = new Uint8Array(data as ArrayBuffer)
  if (u8.length < 1) return null
  const kind = u8[0]
  const payload = u8.subarray(1)
  return { kind, payload }
}

export class YDocRTCProvider {
  private doc: Y.Doc
  private channels: Set<RTCDataChannel> = new Set()
  private onDocUpdate: (update: Uint8Array, origin: any) => void

  constructor(doc: Y.Doc) {
    this.doc = doc

    // Broadcast local updates to all peers
    this.onDocUpdate = (update, origin) => {
      if (origin === "remote") return // don't echo remote updates
      this.broadcast(MSG_UPDATE, update)
    }
    this.doc.on("update", this.onDocUpdate)
  }

  addChannel(channel: RTCDataChannel) {
    if (channel.readyState === "open") {
      this.attachChannel(channel)
    } else {
      channel.addEventListener("open", () => this.attachChannel(channel), { once: true })
    }
  }

  private attachChannel(channel: RTCDataChannel) {
    if (this.channels.has(channel)) return
    this.channels.add(channel)

    // Send full state to new peer
    const full = Y.encodeStateAsUpdate(this.doc)
    try {
      channel.send(encodeMessage(MSG_SYNC_FULL, full))
    } catch {
      // ignore
    }

    channel.addEventListener("message", (ev) => {
      const decoded = decodeMessage(ev.data)
      if (!decoded || !decoded.payload) return
      const { kind, payload } = decoded
      if (kind === MSG_SYNC_FULL || kind === MSG_UPDATE) {
        try {
          Y.applyUpdate(this.doc, payload, "remote")
        } catch {
          // ignore malformed
        }
      }
    })

    channel.addEventListener("close", () => {
      this.channels.delete(channel)
    })
    channel.addEventListener("error", () => {
      this.channels.delete(channel)
    })
  }

  private broadcast(kind: number, update: Uint8Array) {
    const buf = encodeMessage(kind, update)
    for (const ch of this.channels) {
      if (ch.readyState === "open") {
        try {
          ch.send(buf)
        } catch {
          // ignore send errors
        }
      }
    }
  }

  destroy() {
    this.doc.off("update", this.onDocUpdate)
    for (const ch of Array.from(this.channels)) {
      try {
        ch.close()
      } catch {}
    }
    this.channels.clear()
  }
}
