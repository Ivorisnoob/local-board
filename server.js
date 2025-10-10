const { createServer } = require('http')
const { parse } = require('url')
const next = require('next')
const { WebSocketServer } = require('ws')
const Y = require('yjs')

// Handle uncaught exceptions to prevent server crashes from WebSocket issues
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err)
  // Don't exit the process, just log the error
  // This prevents WebSocket protocol errors from crashing the server
})

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason)
  // Don't exit the process for unhandled rejections either
})

// Monkey patch the WebSocket close method to sanitize invalid close codes
const originalWebSocket = require('ws').WebSocket
const originalClose = originalWebSocket.prototype.close

originalWebSocket.prototype.close = function(code, reason) {
  // Sanitize the close code to prevent invalid code errors
  if (code != null && (code < 1000 || code > 4999)) {
    console.warn(`Invalid WebSocket close code ${code}, using 1000 instead`)
    code = 1000 // Normal closure
  }

  // Call the original close method
  return originalClose.call(this, code, reason)
}

const dev = process.env.NODE_ENV !== 'production'
const hostname = process.env.HOST || '0.0.0.0'
const port = parseInt(process.env.PORT) || 3000

const app = next({ dev, hostname, port })
const handle = app.getRequestHandler()

// Store Yjs documents per room
const docs = new Map()

function getYDoc(docName) {
  if (!docs.has(docName)) {
    const doc = new Y.Doc()
    docs.set(docName, doc)
  }
  return docs.get(docName)
}

app.prepare().then(() => {
  const server = createServer(async (req, res) => {
    try {
      const parsedUrl = parse(req.url, true)
      await handle(req, res, parsedUrl)
    } catch (err) {
      console.error('Error occurred handling', req.url, err)
      res.statusCode = 500
      res.end('internal server error')
    }
  })

  const wss = new WebSocketServer({ noServer: true })
  const rooms = new Map() // docName -> Set of WebSocket clients

  // Handle WebSocket upgrade manually to filter by path
  server.on('upgrade', (req, socket, head) => {
    const { pathname } = parse(req.url, true)

    // Only handle /yjs WebSocket connections
    // Let Next.js handle its own HMR WebSocket connections
    if (pathname === '/yjs') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req)
      })
    } else {
      // For other paths (like /_next/webpack-hmr), let Next.js handle it
      // We do nothing here and the connection will be handled by Next.js
    }
  })

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`)
      const docName = url.searchParams.get('room') || 'default'

      console.log(`Client connected to room: ${docName}`)

      if (!rooms.has(docName)) {
        rooms.set(docName, new Set())
      }
      rooms.get(docName).add(ws)

      const doc = getYDoc(docName)

      // Send initial state to new client with error handling
      try {
        ws.send(JSON.stringify({
          type: 'sync',
          state: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
        }))
      } catch (err) {
        console.error('Error sending initial state:', err)
        // Close with proper code if send fails
        try {
          ws.close(1011, 'Server error during sync')
        } catch (closeErr) {
          console.error('Error closing WebSocket after send failure:', closeErr)
        }
        return
      }

    // Handle incoming messages with better validation
    ws.on('message', (data) => {
      try {
        // Validate data is a string
        if (typeof data !== 'string' && !(data instanceof Buffer)) {
          console.error('Invalid message data type:', typeof data)
          return
        }

        const messageString = data.toString()
        if (!messageString || messageString.length === 0) {
          console.error('Empty message received')
          return
        }

        const message = JSON.parse(messageString)

        // Validate message structure
        if (!message || typeof message !== 'object') {
          console.error('Invalid message structure:', message)
          return
        }

        if (message.type === 'update') {
          if (!message.update || typeof message.update !== 'string') {
            console.error('Invalid update message:', message)
            return
          }

          try {
            // Apply update to server doc
            const update = Buffer.from(message.update, 'base64')
            Y.applyUpdate(doc, update)

            // Broadcast to all other clients in the room with error handling
            rooms.get(docName).forEach((client) => {
              if (client !== ws && client.readyState === 1) {
                try {
                  client.send(data)
                } catch (err) {
                  console.error('Error broadcasting to client:', err)
                  // Close problematic client with proper code
                  client.close(1011, 'Broadcast error')
                }
              }
            })
          } catch (updateErr) {
            console.error('Error applying update:', updateErr)
            // Close client with proper code on update error
            ws.close(1003, 'Invalid update data')
          }
        } else if (message.type === 'awareness') {
          // Just broadcast awareness to others with error handling
          rooms.get(docName).forEach((client) => {
            if (client !== ws && client.readyState === 1) {
              try {
                client.send(data)
              } catch (err) {
                console.error('Error broadcasting awareness to client:', err)
                // Close problematic client with proper code
                client.close(1011, 'Awareness broadcast error')
              }
            }
          })
        } else {
          console.log('Unknown message type:', message.type)
        }
      } catch (err) {
        console.error('Error handling message:', err)
        // Close client with proper code on message parsing error
        ws.close(1003, 'Invalid message format')
      }
    })

    ws.on('close', (code, reason) => {
      try {
        if (rooms.has(docName)) {
          rooms.get(docName).delete(ws)
          if (rooms.get(docName).size === 0) {
            rooms.delete(docName)
          }
        }

        // Handle potentially invalid close codes gracefully
        let cleanReason = 'No reason provided'
        if (reason) {
          try {
            // Try to decode the reason as UTF-8, but handle invalid sequences
            cleanReason = Buffer.from(reason).toString('utf8', 0, 125) // Limit to 125 chars
          } catch (decodeErr) {
            cleanReason = 'Invalid reason encoding'
          }
        }

        console.log(`Client disconnected from room: ${docName}, code: ${code}, reason: ${cleanReason}`)
      } catch (err) {
        console.error('Error handling WebSocket close event:', err)
        // Ensure cleanup happens even if logging fails
        try {
          if (rooms.has(docName)) {
            rooms.get(docName).delete(ws)
            if (rooms.get(docName).size === 0) {
              rooms.delete(docName)
            }
          }
        } catch (cleanupErr) {
          console.error('Error during WebSocket cleanup:', cleanupErr)
        }
      }
    })

    ws.on('error', (err) => {
      console.error('WebSocket error:', err)
      // Ensure proper closure with valid status code
      if (ws.readyState === ws.OPEN) {
        try {
          ws.close(1000, 'Internal server error')
        } catch (closeErr) {
          console.error('Error closing WebSocket in error handler:', closeErr)
        }
      }
    })
    } catch (connectionErr) {
      console.error('Error in WebSocket connection handler:', connectionErr)
      // Try to close the WebSocket if it's still open
      try {
        if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
          ws.close(1011, 'Connection handler error')
        }
      } catch (closeErr) {
        console.error('Error closing WebSocket after connection handler error:', closeErr)
      }
    }
  })

  server.listen(port, (err) => {
    if (err) throw err
    console.log(`> Ready on http://${hostname}:${port}`)
    console.log(`> WebSocket server ready for Yjs sync`)
  })
})
