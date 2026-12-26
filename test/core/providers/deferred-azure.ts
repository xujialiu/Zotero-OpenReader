/** Hold the WebSocket handshake separately from the service's response. */
export function deferredAzure() {
  const sockets: Socket[] = [];
  const ssml: string[] = [];
  class Socket {
    onopen?: () => void;
    onmessage?: (event: { data: string | ArrayBuffer }) => void;
    closed = false;
    constructor() { sockets.push(this); }
    close() { this.closed = true; }
    send(frame: string) {
      if (frame.startsWith('Path: ssml\r\n')) ssml.push(frame);
    }
    reply() {
      if (this.closed) return;
      const header = new TextEncoder().encode('Path: audio\r\n');
      this.onmessage?.({ data: Uint8Array.of(0, header.length, ...header, 97).buffer });
      this.onmessage?.({ data: 'Path: turn.end\r\n\r\n{}' });
    }
  }
  return { sockets, ssml, getWebSocket: () => Socket as unknown as typeof WebSocket };
}
