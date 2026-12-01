import { describe, it, expect, vi } from 'vitest';

describe('connectDB', () => {
  it('rejects, without ending the process, when the database cannot be reached', async () => {
    const { sequelize, connectDB } = await import('@/lib/sequelize');
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(sequelize, 'authenticate').mockRejectedValueOnce(new Error('connect ETIMEDOUT'));

    await expect(connectDB()).rejects.toThrow('connect ETIMEDOUT');
    expect(exit).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  }, 30000);
});
