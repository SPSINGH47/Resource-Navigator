import { describe, expect, it, vi } from 'vitest';
import { createPool } from '../src/db/pool.js';

describe('createPool', () => {
  it('survives the database closing an idle connection', async () => {
    const pool = createPool('postgresql://user:pass@127.0.0.1:1/none');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Without a listener, an 'error' event would throw and stop the server.
    expect(() => pool.emit('error', Object.assign(new Error('terminated'), { code: '57P01' }))).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('57P01'));
    warn.mockRestore();
    await pool.end();
  });
});
