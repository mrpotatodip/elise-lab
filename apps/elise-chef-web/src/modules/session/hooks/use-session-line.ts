import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, useSyncExternalStore } from "react";
import { sessionKeys } from "./session-queries";

const RECONNECT_MS = 1_000;

export function useSessionLine(sessionId: string) {
  const queryClient = useQueryClient();
  const [state] = useState(() => ({ connected: true }));

  const subscribe = useCallback(
    (onChange: () => void) => {
      let socket: WebSocket;
      let retry: ReturnType<typeof setTimeout>;
      let closed = false;
      const reload = () => void queryClient.invalidateQueries({ queryKey: sessionKeys.one(sessionId) });
      const open = () => {
        const url = new URL(`/sessions/${sessionId}/line`, window.location.href);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        socket = new WebSocket(url);
        socket.addEventListener("open", () => {
          state.connected = true;
          onChange();
          reload();
        });
        socket.addEventListener("message", reload);
        socket.addEventListener("close", () => {
          state.connected = false;
          onChange();
          if (!closed) retry = setTimeout(open, RECONNECT_MS);
        });
      };
      open();
      return () => {
        closed = true;
        clearTimeout(retry);
        socket.close();
      };
    },
    [sessionId, queryClient, state],
  );

  return useSyncExternalStore(
    subscribe,
    () => state.connected,
    () => true,
  );
}
