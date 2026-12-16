import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import { ApiError, call, errorMessage, toApiError } from '../src/lib/api/client';

describe('toApiError', () => {
  it('returns an existing ApiError unchanged', () => {
    const err = new ApiError(400, 'X', 'boom');
    expect(toApiError(err)).toBe(err);
  });

  it('parses a JSON string error returned by Tauri', () => {
    const raw = JSON.stringify({
      status: 422,
      code: 'VALIDATION_FAILED',
      message: '配置校验失败',
      details: { issues: [{ path: 'model', code: 'X', message: 'bad' }] },
    });
    const err = toApiError(raw);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.message).toBe('配置校验失败');
    expect(err.details).toEqual({ issues: [{ path: 'model', code: 'X', message: 'bad' }] });
  });

  it('handles wrapped { error: ... } payloads', () => {
    const err = toApiError({ error: { status: 404, code: 'PROFILE_NOT_FOUND', message: '未找到' } });
    expect(err.status).toBe(404);
    expect(err.code).toBe('PROFILE_NOT_FOUND');
    expect(err.message).toBe('未找到');
  });

  it('handles plain strings, empty objects and unknown values', () => {
    expect(toApiError('something broke').message).toBe('something broke');
    expect(toApiError({}).message).toBe('操作失败。');
    expect(toApiError(null).message).toBe('操作失败。');
    expect(toApiError(42).message).toBe('42');
  });
});

describe('errorMessage', () => {
  it('appends up to four issue lines from details', () => {
    const err = new ApiError(422, 'VALIDATION_FAILED', '校验失败', {
      issues: [
        { path: 'a', message: 'm1' },
        { code: 'C2', message: 'm2' },
        { path: 'c', message: 'm3' },
        { path: 'd', message: 'm4' },
        { path: 'e', message: 'm5' },
      ],
    });
    const text = errorMessage(err);
    expect(text).toContain('校验失败');
    expect(text).toContain('· a：m1');
    expect(text).toContain('· C2：m2');
    expect(text).toContain('· d：m4');
    expect(text).not.toContain('m5');
  });

  it('accepts arbitrary errors and strings', () => {
    expect(errorMessage(new Error('plain'))).toBe('plain');
    expect(errorMessage('text')).toBe('text');
    expect(errorMessage(null)).toBe('操作失败。');
  });
});

describe('call', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('invokes the Tauri command and returns its result', async () => {
    invokeMock.mockResolvedValue({ ok: true });
    const result = await call<{ ok: boolean }>('profile_activate', { id: 'p1' });
    expect(result).toEqual({ ok: true });
    expect(invokeMock).toHaveBeenCalledWith('profile_activate', { id: 'p1' });
  });

  it('converts rejections into ApiError', async () => {
    invokeMock.mockRejectedValue(
      JSON.stringify({ status: 409, code: 'LAST_PROFILE', message: '至少保留一个方案' }),
    );
    await expect(call('profile_delete', { id: 'p1' })).rejects.toMatchObject({
      status: 409,
      code: 'LAST_PROFILE',
      message: '至少保留一个方案',
    });
  });
});
