import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { EventName } from './event-names.js';
import type { EventPayloads, EventResponses } from './event-payloads.js';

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

  // request method is used to send an event and wait for a response. It ensures that exactly one response is received for the event, throwing an error if this condition is not met.
  async request<K extends keyof EventResponses>(
    eventName: K,
    payload: EventPayloads[K],
  ): Promise<EventResponses[K]> {
    const responses = await this.eventEmitter.emitAsync(eventName, payload);
    if (responses.length !== 1 || responses[0] == null) {
      throw new Error(`Expected exactly one response for event ${eventName}`);
    }

    return responses[0] as EventResponses[K];
  }
}
