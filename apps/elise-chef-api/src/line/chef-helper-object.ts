import { CHEF_PROTOCOL_OLDEST } from "@repo/contracts/chef";
import { DurableObject } from "cloudflare:workers";
import { chefApp, type ChefEnv } from "#/chef-env";
import type { HelperLine } from "#/deps";
import { readHelperHello, type HelperRequest } from "#/modules/helper/helper-messages";

const SILENT_MS = 60_000;

type Attached = HelperLine & { openedAt: number; protocol: number };

export class ChefHelperObject extends DurableObject<ChefEnv> {
  constructor(ctx: DurableObjectState, env: ChefEnv) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private open(line: HelperLine) {
    this.drop();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ ...line, openedAt: Date.now(), protocol: CHEF_PROTOCOL_OLDEST } satisfies Attached);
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

  protocol() {
    const socket = this.live();
    // SAFETY: `open` is the only writer of the attachment, and `webSocketMessage` only changes its protocol.
    return socket ? (socket.deserializeAttachment() as Attached).protocol : CHEF_PROTOCOL_OLDEST;
  }

  send(request: HelperRequest) {
    const socket = this.live();
    socket?.send(JSON.stringify(request));
    return socket !== undefined;
  }

  drop() {
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "closed by Chef");
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    // SAFETY: `open` is the only writer of the attachment.
    const attached = socket.deserializeAttachment() as Attached;
    const protocol = readHelperHello(message);
    if (protocol !== undefined) {
      socket.serializeAttachment({ ...attached, protocol } satisfies Attached);
      return;
    }
    const { helperId, ownerPartyId } = attached;
    await chefApp(this.env).helperMessage({ helperId, ownerPartyId }, message);
  }

  override webSocketClose(socket: WebSocket) {
    socket.close();
  }
}
