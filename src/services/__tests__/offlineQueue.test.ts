import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearUserQueue,
  enqueueCommand,
  listQueuedCommands,
  resetMemoryQueueForTests,
} from '../offlineQueue';

describe('Offline command queue (per-account isolation & ordering)', () => {
  beforeEach(() => {
    resetMemoryQueueForTests();
  });

  it('orders Park before Leave at identical timestamps and isolates accounts', async () => {
    const ts = '2026-12-18T12:00:00.000Z';

    await enqueueCommand('user-a', {
      kind: 'leave',
      payload: {
        eventId: '11111111-1111-4111-8111-111111111112',
        sessionId: '22222222-2222-4222-8222-222222222222',
        observedAt: ts,
        source: 'manual',
      },
    });

    await enqueueCommand('user-a', {
      kind: 'park',
      payload: {
        eventId: '11111111-1111-4111-8111-111111111111',
        zoneId: '33333333-3333-4333-8333-333333333333',
        vehicleId: '44444444-4444-4444-8444-444444444444',
        vehicleType: 'car',
        source: 'manual',
        observedAt: ts,
      },
    });

    await enqueueCommand('user-b', {
      kind: 'park',
      payload: {
        eventId: '99999999-9999-4999-8999-999999999999',
        zoneId: '33333333-3333-4333-8333-333333333333',
        vehicleId: '55555555-5555-4555-8555-555555555555',
        vehicleType: 'car',
        source: 'manual',
        observedAt: ts,
      },
    });

    const userA = await listQueuedCommands('user-a');
    expect(userA.map((i) => i.command.kind)).toEqual(['park', 'leave']);

    const userB = await listQueuedCommands('user-b');
    expect(userB).toHaveLength(1);
    expect(userB[0].eventId).toBe('99999999-9999-4999-8999-999999999999');

    await clearUserQueue('user-a');
    expect(await listQueuedCommands('user-a')).toHaveLength(0);
    expect(await listQueuedCommands('user-b')).toHaveLength(1);
  });
});
