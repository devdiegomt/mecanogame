import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';

type Status = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** WebSocket con reconexión automática. */
export class Net {
  private ws: WebSocket | null = null;
  private wantOpen = false;
  private attempt = 0;
  private retryTimer: number | null = null;
  status: Status = 'closed';

  constructor(
    private readonly onMessage: (msg: ServerMessage) => void,
    /** Se llama en cada (re)conexión: es el momento de mandar `hello`. */
    private readonly onOpen: () => void,
    private readonly onStatus: (status: Status) => void,
  ) {}

  connect(): void {
    this.wantOpen = true;
    this.attempt = 0;
    this.open();
  }

  close(): void {
    this.wantOpen = false;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.setStatus('closed');
  }

  send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private open(): void {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');

    ws.onopen = () => {
      this.attempt = 0;
      this.setStatus('open');
      this.onOpen();
    };
    ws.onmessage = (ev) => {
      try {
        this.onMessage(JSON.parse(ev.data as string) as ServerMessage);
      } catch (err) {
        console.error('Mensaje del servidor no válido', err);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.wantOpen) return;
      this.attempt++;
      this.setStatus('reconnecting');
      const delay = Math.min(5000, 300 * 2 ** Math.min(this.attempt, 5));
      this.retryTimer = window.setTimeout(() => this.open(), delay);
    };
  }

  private setStatus(status: Status): void {
    this.status = status;
    this.onStatus(status);
  }
}
