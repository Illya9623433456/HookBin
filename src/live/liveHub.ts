import { EventEmitter } from 'node:events';
import type { LiveEvent } from '../types.ts';

export type LiveListener = (event: LiveEvent) => void;

export class LiveHub {
  #emitter = new EventEmitter().setMaxListeners(0);

  publish(binId: string, event: LiveEvent): void {
    this.#emitter.emit(binId, event);
  }

  subscribe(binId: string, listener: LiveListener): () => void {
    this.#emitter.on(binId, listener);
    return () => this.#emitter.off(binId, listener);
  }

  viewers(binId: string): number {
    return this.#emitter.listenerCount(binId);
  }
}
