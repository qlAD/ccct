import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cloneJson,
  deepEqual,
  getPath,
  highlightJson,
  isPlainObject,
  joinNonEmpty,
  navigate,
  parseRoute,
  setPathImmutable,
  shortPath,
  truncate,
  valuePreview,
} from '../src/lib/utils';

describe('json helpers', () => {
  it('cloneJson makes a deep copy', () => {
    const src = { a: { b: [1, 2] } };
    const copy = cloneJson(src);
    copy.a.b.push(3);
    expect(src.a.b).toEqual([1, 2]);
    expect(cloneJson(undefined)).toBeUndefined();
  });

  it('isPlainObject rejects arrays and null', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject('x')).toBe(false);
  });

  it('deepEqual compares JSON structure', () => {
    expect(deepEqual({ a: 1, b: [2] }, { a: 1, b: [2] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('getPath walks dotted keys only through plain objects', () => {
    const obj = { a: { b: { c: 3 } }, list: [1, 2] };
    expect(getPath(obj, 'a.b.c')).toBe(3);
    expect(getPath(obj, 'a.missing')).toBeUndefined();
    expect(getPath(obj, 'list.0')).toBeUndefined();
  });

  it('setPathImmutable sets nested values without mutating input', () => {
    const root = { a: { keep: true } };
    const next = setPathImmutable(root, 'a.b.c', 5);
    expect(root).toEqual({ a: { keep: true } });
    expect(next).toEqual({ a: { keep: true, b: { c: 5 } } });
    expect(next.a).not.toBe(root.a);
  });

  it('setPathImmutable prunes empty parents when unsetting', () => {
    const root = { a: { b: { c: 1 }, keep: 2 } };
    expect(setPathImmutable(root, 'a.b.c', undefined)).toEqual({ a: { keep: 2 } });
    const only = { a: { b: 1 } };
    expect(setPathImmutable(only, 'a.b', undefined)).toEqual({});
  });
});

describe('format helpers', () => {
  it('shortPath abbreviates home prefix', () => {
    expect(shortPath('/home/u/.claude/settings.json', '/home/u')).toBe('~/.claude/settings.json');
    expect(shortPath('/etc/other', '/home/u')).toBe('/etc/other');
    expect(shortPath('', '/home/u')).toBe('');
  });

  it('highlightJson escapes HTML and wraps tokens', () => {
    const html = highlightJson('{"a": 1, "b": true, "s": "<script>"}');
    expect(html).toContain('<span class="j-key">&quot;a&quot;</span>');
    expect(html).toContain('<span class="j-num">1</span>');
    expect(html).toContain('<span class="j-lit">true</span>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('valuePreview and truncate clamp long strings', () => {
    expect(valuePreview({ a: 1 })).toBe('{"a":1}');
    expect(valuePreview(undefined)).toBe('');
    expect(valuePreview('abcdefgh', 5)).toBe('abcd…');
    expect(truncate('abcdefgh', 5)).toBe('abcd…');
    expect(truncate('abc', 5)).toBe('abc');
  });

  it('joinNonEmpty skips empty items', () => {
    expect(joinNonEmpty(['a', '', null, undefined, 'b'])).toBe('a、b');
  });
});

describe('routing helpers', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('parseRoute normalizes unknown routes to overview', () => {
    window.location.hash = '#/settings?key=model';
    const r = parseRoute();
    expect(r.name).toBe('settings');
    expect(r.params.get('key')).toBe('model');
    window.location.hash = '#/unknown';
    expect(parseRoute().name).toBe('overview');
  });

  it('navigate writes hash with query params', () => {
    navigate('preview', { scope: 'user' });
    expect(window.location.hash).toBe('#/preview?scope=user');
  });

  it('navigate dispatches hashchange when hash is unchanged', () => {
    window.location.hash = '#/settings?key=model';
    const spy = vi.fn();
    window.addEventListener('hashchange', spy);
    navigate('settings', { key: 'model' });
    window.removeEventListener('hashchange', spy);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
