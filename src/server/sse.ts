import type { Response } from "express";

type Client = Response;

/**
 * Single global SSE fan-out. No per-topic server filtering — clients filter
 * by event type / payload themselves. 15s `: ping` keepalive per client.
 */
class SSEManager {
  private clients = new Set<Client>();

  addClient(res: Client): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");

    const keepalive = setInterval(() => {
      res.write(": ping\n\n");
    }, 15000);

    res.on("close", () => {
      clearInterval(keepalive);
      this.clients.delete(res);
    });

    this.clients.add(res);
  }

  removeClient(res: Client): void {
    this.clients.delete(res);
  }

  broadcast(type: string, payload: unknown): void {
    const data = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const c of this.clients) {
      try {
        c.write(data);
      } catch {
        // client gone — will be cleaned up on its 'close' event
        this.clients.delete(c);
      }
    }
  }

  get size(): number {
    return this.clients.size;
  }
}

export const sse = new SSEManager();
