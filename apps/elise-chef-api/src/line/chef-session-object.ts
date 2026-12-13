import { DurableObject } from "cloudflare:workers";
import { createChangeSignal } from "./change-signal";

export class ChefSessionObject extends DurableObject {
  private readonly signal = createChangeSignal();

  override fetch(request: Request) {
    if (request.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  next(timeoutMs: number) {
    return this.signal.next(timeoutMs);
  }

  changed() {
    this.signal.fire();
    for (const socket of this.ctx.getWebSockets()) socket.send("changed");
  }

  override webSocketClose(socket: WebSocket) {
    socket.close();
  }
}
