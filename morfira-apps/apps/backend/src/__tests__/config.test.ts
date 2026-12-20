import { describe, it, expect } from 'vitest';
import { loadConfig } from '../config.js';

describe('loadConfig (Env-Seam)', () => {
  it('falls back to dev defaults on an empty env', () => {
    const c = loadConfig({});
    expect(c.nodeEnv).toBe('development');
    expect(c.port).toBe(3001);
    expect(c.jwtSecret).toBe('dev-secret-change-in-production');
    expect(c.corsOrigin).toBe('http://localhost:5173');
    expect(c.frontendUrl).toBeUndefined();
  });

  it('coerces PORT to a number and reads provided values', () => {
    const c = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      JWT_SECRET: 'real-secret',
      CORS_ORIGIN: 'https://app.example.com',
      FRONTEND_URL: 'https://ui.example.com',
    });
    expect(c.port).toBe(8080);
    expect(c.nodeEnv).toBe('production');
    expect(c.jwtSecret).toBe('real-secret');
    expect(c.frontendUrl).toBe('https://ui.example.com');
  });

  it('rejects a non-numeric PORT', () => {
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow();
  });
});
