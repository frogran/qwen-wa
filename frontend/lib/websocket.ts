/**
 * WebSocket client for real-time updates from the FastAPI backend.
 * Reconnects automatically on disconnect.
 */

export type WsEventType =
  | 'new_message'
  | 'suggestions_ready'
  | 'suggestions_error'
  | 'profile_updated'
  | 'chat_selected'
  | 'chat_deselected'
  | 'status'
  | 'analysis_started'
  | 'analysis_ready'
  | 'analysis_error';

export interface WsEvent {
  event: WsEventType;
  data: Record<string, unknown>;
}

export type WsListener = (event: WsEvent) => void;

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:8000/ws';
const RECONNECT_DELAY_MS = 3000;
const PING_INTERVAL_MS = 25000;

class WsClient {
  private ws: WebSocket | null = null;
  private listeners: Set<WsListener> = new Set();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private manualClose = false;

  connect() {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    this.manualClose = false;

    try {
      this.ws = new WebSocket(WS_URL);

      this.ws.onopen = () => {
        console.log('[WS] Connected');
        this._startPing();
      };

      this.ws.onmessage = (e) => {
        if (e.data === 'pong') return;
        try {
          const event = JSON.parse(e.data) as WsEvent;
          this.listeners.forEach((l) => l(event));
        } catch {
          console.warn('[WS] Non-JSON message:', e.data);
        }
      };

      this.ws.onclose = () => {
        console.log('[WS] Disconnected');
        this._stopPing();
        if (!this.manualClose) {
          this.reconnectTimer = setTimeout(() => this.connect(), RECONNECT_DELAY_MS);
        }
      };

      this.ws.onerror = (e) => {
        console.error('[WS] Error:', e);
      };
    } catch (e) {
      console.error('[WS] Failed to connect:', e);
      this.reconnectTimer = setTimeout(() => this.connect(), RECONNECT_DELAY_MS);
    }
  }

  disconnect() {
    this.manualClose = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this._stopPing();
    this.ws?.close();
    this.ws = null;
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  subscribe(listener: WsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private _startPing() {
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send('ping');
      }
    }, PING_INTERVAL_MS);
  }

  private _stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}

// Singleton instance
export const wsClient = new WsClient();
