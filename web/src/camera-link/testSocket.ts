import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** Stands in for the browser's WebSocket in unit tests; the real relay is covered by test/camera-link.test.ts and e2e. */
export class TestSocket {
  static all: TestSocket[] = [];
  static get last(): TestSocket {
    return TestSocket.all.at(-1)!;
  }
  static install() {
    TestSocket.all = [];
    vi.stubGlobal('WebSocket', TestSocket);
  }

  readyState = 0;
  bufferedAmount = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;

  constructor(readonly url: string) {
    TestSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.readyState = 3;
  }

  /** The server accepts the connection; with `ready`, also the hello. */
  open(ready?: Record<string, unknown>) {
    act(() => {
      this.readyState = 1;
      this.onopen?.();
    });
    if (ready) this.receive({ t: 'ready', ...ready });
  }
  receive(msg: Record<string, unknown>) {
    act(() => this.onmessage?.({ data: JSON.stringify(msg) }));
  }
  drop(code = 1006) {
    act(() => {
      this.readyState = 3;
      this.onclose?.({ code });
    });
  }
}
