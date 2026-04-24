import crypto from "node:crypto";

/** @typedef {{eventId: string, transferId: string, type: string, payload: object, timestamp: string}} OutboxEvent */

/** @type {OutboxEvent[]} */
const events = [];

export function appendOutboxEvent(input) {
  const event = Object.freeze({
    eventId: String(input.eventId ?? crypto.randomUUID()),
    transferId: String(input.transferId),
    type: String(input.type),
    payload: Object.freeze({ ...(input.payload ?? {}) }),
    timestamp: input.timestamp ? String(input.timestamp) : new Date().toISOString(),
  });
  events.push(event);
  return event;
}

export function listOutboxEventsByTransferId(transferId) {
  return events.filter((event) => event.transferId === transferId);
}

export function clearOutboxForTest() {
  events.splice(0, events.length);
}
