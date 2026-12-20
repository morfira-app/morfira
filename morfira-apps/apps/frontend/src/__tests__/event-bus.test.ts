// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { TypedEventBus } from '../features/page-context/event-bus.js';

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
