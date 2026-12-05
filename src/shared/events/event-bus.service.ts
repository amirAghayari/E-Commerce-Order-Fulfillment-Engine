import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { EventName } from './event-names.js';
import type { EventPayloads } from './event-payloads.js';

@Injectable()
export class EventBusService {
  constructor(private readonly eventEmitter: EventEmitter2) {}

  async emit<K extends EventName>(
    eventName: K,
    payload: EventPayloads[K],
  ): Promise<void> {
    // emitAsync : wait for all listeners to complete before returning
    await this.eventEmitter.emitAsync(eventName, payload);
  }
}
