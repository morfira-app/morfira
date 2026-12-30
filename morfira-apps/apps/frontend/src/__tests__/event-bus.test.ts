// @vitest-environment node
import { afterEach, describe, it, expect, vi } from 'vitest';
import { HOLD_MS, TypedEventBus } from '../features/page-context/event-bus.js';

describe('TypedEventBus', () => {
  it('delivers a payload to a subscriber', () => {
    const bus = new TypedEventBus();
    const cb = vi.fn();
    bus.on('custom', cb);

    bus.emit('custom', { name: 'reload', source: 'btn1' });

    expect(cb).toHaveBeenCalledWith({ name: 'reload', source: 'btn1' });
  });

  it('off() stops further delivery', () => {
    const bus = new TypedEventBus();
    const cb = vi.fn();
    const off = bus.on('custom', cb);

    off();
    bus.emit('custom', { name: 'reload' });

    expect(cb).not.toHaveBeenCalled();
  });

  it('once() fires only a single time', () => {
    const bus = new TypedEventBus();
    const cb = vi.fn();
    bus.once('custom', cb);

    bus.emit('custom', { name: 'a' });
    bus.emit('custom', { name: 'b' });

    expect(cb).toHaveBeenCalledOnce();
  });

  it('isolates a throwing subscriber from siblings', () => {
    const bus = new TypedEventBus();
    const good = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    bus.on('custom', () => {
      throw new Error('boom');
    });
    bus.on('custom', good);

    expect(() => bus.emit('custom', { name: 'x' })).not.toThrow();
    expect(good).toHaveBeenCalledOnce();
  });

  it('only notifies subscribers of the emitted event type', () => {
    const bus = new TypedEventBus();
    const other = vi.fn();
    bus.on('element:data-loaded', other);

    bus.emit('custom', { name: 'x' });

    expect(other).not.toHaveBeenCalled();
  });
});

/**
 * ADR 0641: every element loads its own module, so a button can be there before the dialog it opens.
 * The click in between used to fall into the void.
 */
describe('TypedEventBus.receive — ein Klick wartet auf seinen Empfänger', () => {
  afterEach(() => void vi.useRealTimers());

  it('stellt einem Empfänger, der erst danach da ist, genau einmal zu', () => {
    const bus = new TypedEventBus();
    bus.emit('custom', { name: 'neu', payload: { nr: 1 } });
    const first = vi.fn();
    bus.receive('neu', first);
    expect(first).toHaveBeenCalledExactlyOnceWith({ name: 'neu', payload: { nr: 1 } });
    // Delivered is delivered: neither a second receiver nor the same one mounted again gets it.
    const second = vi.fn();
    bus.receive('neu', second);
    expect(second).not.toHaveBeenCalled();
  });

  it('hält von mehreren ungeduldigen Klicks nur den letzten', () => {
    const bus = new TypedEventBus();
    for (const nr of [1, 2, 3]) bus.emit('custom', { name: 'neu', payload: nr });
    const cb = vi.fn();
    bus.receive('neu', cb);
    expect(cb).toHaveBeenCalledExactlyOnceWith({ name: 'neu', payload: 3 });
  });

  it('hält nichts zurück, was schon jemand empfangen hat', () => {
    const bus = new TypedEventBus();
    const off = bus.receive('neu', vi.fn());
    bus.emit('custom', { name: 'neu' });
    off();
    const later = vi.fn();
    bus.receive('neu', later);
    expect(later).not.toHaveBeenCalled();
    bus.emit('custom', { name: 'neu' });
    expect(later).toHaveBeenCalledOnce();
  });

  it('lässt ein altes Ereignis verfallen — wer den Reiter später öffnet, wird nicht überrascht', () => {
    vi.useFakeTimers();
    const bus = new TypedEventBus();
    bus.emit('custom', { name: 'neu' });
    vi.advanceTimersByTime(HOLD_MS + 1);
    const cb = vi.fn();
    bus.receive('neu', cb);
    expect(cb).not.toHaveBeenCalled();
  });

  it('erreicht nur den Gemeinten; bloße Zuhörer verbrauchen nichts und bekommen nichts nach', () => {
    const bus = new TypedEventBus();
    const listener = vi.fn();
    bus.on('custom', listener);
    bus.emit('custom', { name: 'neu' });
    const other = vi.fn();
    bus.receive('anders', other);
    const lateListener = vi.fn();
    bus.on('custom', lateListener);
    const receiver = vi.fn();
    bus.receive('neu', receiver);
    expect([listener, receiver, other, lateListener].map((f) => f.mock.calls.length)).toEqual([
      1, 1, 0, 0,
    ]);
  });
});
