import { DurableObject } from "cloudflare:workers";
import { chefApp, type ChefEnv } from "#/chef-env";
import type { HelperLine } from "#/deps";
import type { HelperJob } from "#/modules/helper/helper-messages";

// The helper pings every 20s; a Mac that slept stops, and its socket is not noticed closing.
const SILENT_MS = 60_000;

type Attached = HelperLine & { openedAt: number };

// -----
// One per helper (per Mac). It holds that Mac's only WebSocket, so
// a job can be handed over before any Session's object exists.
// -----
export class ChefHelperObject extends DurableObject<ChefEnv> {
  constructor(ctx: DurableObjectState, env: ChefEnv) {
    super(ctx, env);
    // Answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private open(line: HelperLine) {
    this.drop();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ ...line, openedAt: Date.now() } satisfies Attached);
    return client;
  }

  override fetch(request: Request) {
    const helperId = request.headers.get("x-chef-helper");
    const ownerPartyId = request.headers.get("x-chef-owner");
    if (request.headers.get("upgrade") !== "websocket" || !helperId || !ownerPartyId) {
      return new Response("Expected a WebSocket", { status: 426 });
    }
    return new Response(null, { status: 101, webSocket: this.open({ helperId, ownerPartyId }) });
  }

  private live() {
    return this.ctx.getWebSockets().find((socket) => {
      const seen = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime();
      // SAFETY: `open` is the only writer of the attachment.
      const { openedAt } = socket.deserializeAttachment() as Attached;
      return socket.readyState === WebSocket.OPEN && Date.now() - (seen ?? openedAt) < SILENT_MS;
    });
  }

  connected() {
    return this.live() !== undefined;
  }

  send(job: HelperJob) {
    const socket = this.live();
    socket?.send(JSON.stringify(job));
    return socket !== undefined;
  }

  drop() {
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "closed by Chef");
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    // SAFETY: `open` is the only writer of the attachment.
    const { helperId, ownerPartyId } = socket.deserializeAttachment() as Attached;
    await chefApp(this.env).helperMessage({ helperId, ownerPartyId }, message);
  }

  override webSocketClose(socket: WebSocket) {
    socket.close();
  }
}
