export function cloneJson<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

export function isPlainObject(v: unknown): v is Record<string, any> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function getPath(obj: unknown, key: string): any {
  const parts = key.split('.');
  let cur: any = obj;
  for (const part of parts) {
    if (!isPlainObject(cur) || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** Immutably set/unset a dotted key path. `undefined` removes the leaf and prunes empty parents. */
export function setPathImmutable<T extends Record<string, any>>(root: T | undefined, key: string, value: unknown): T {
  const parts = key.split('.');
  const base: Record<string, any> = isPlainObject(root) ? cloneJson(root) : {};
  const unset = value === undefined;
  const walk = (obj: Record<string, any>, idx: number) => {
    const part = parts[idx];
    if (idx === parts.length - 1) {
      if (unset) delete obj[part];
      else obj[part] = cloneJson(value);
      return;
    }
    if (!isPlainObject(obj[part])) {
      if (unset) return;
      obj[part] = {};
    }
    walk(obj[part], idx + 1);
    if (isPlainObject(obj[part]) && Object.keys(obj[part]).length === 0) delete obj[part];
  };
  walk(base, 0);
  return base as T;
}

export const SCOPE_LABELS: Record<string, string> = {
  user: '用户',
  project: '共享项目',
  local: '项目本地',
  managed: '托管',
  global: '全局 (~/.claude.json)',
  draft: '当前方案',
};

export const SCOPE_FULL_LABELS: Record<string, string> = {
  user: '用户设置',
  project: '共享项目设置',
  local: '项目本地设置',
  managed: '托管策略',
  global: '全局配置 (~/.claude.json)',
  draft: '当前方案',
};

export function shortPath(p: string | null | undefined, home?: string | null): string {
  if (!p) return '';
  if (home && (p === home || p.startsWith(`${home}/`))) return `~${p.slice(home.length)}`;
  return p;
}

export function fmtJson(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Syntax-highlight a JSON string or value. Returns trusted HTML. */
export function highlightJson(input: unknown): string {
  let json: string | undefined;
  if (typeof input === 'string') json = input;
  else {
    try {
      json = JSON.stringify(input, null, 2);
    } catch {
      json = String(input);
    }
  }
  if (json === undefined) return '';
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(json)) !== null) {
    out += escapeHtml(json.slice(last, m.index));
    if (m[1] !== undefined) {
      if (m[2] !== undefined) out += `<span class="j-key">${escapeHtml(m[1])}</span>${escapeHtml(m[2])}`;
      else out += `<span class="j-str">${escapeHtml(m[1])}</span>`;
    } else if (m[3] !== undefined) out += `<span class="j-lit">${escapeHtml(m[3])}</span>`;
    else out += `<span class="j-num">${escapeHtml(m[0])}</span>`;
    last = re.lastIndex;
  }
  out += escapeHtml(json.slice(last));
  return out;
}

export function valuePreview(value: unknown, max = 90): string {
  if (value === undefined) return '';
  let text: string;
  if (typeof value === 'string') text = value;
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  if (text === undefined) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function kindLabel(entry: Record<string, any>): string {
  if (entry.virtual) return '说明';
  if (entry.control === 'toggle') return '开关';
  if (entry.control === 'select' || entry.control === 'combobox') return '枚举';
  if (entry.control === 'number') return entry.integer ? '整数' : '数字';
  if (entry.control === 'list') return '列表';
  if (entry.control === 'map') return '映射';
  if (entry.control === 'object') return '对象';
  if (entry.control === 'json') return 'JSON';
  if (entry.control === 'path') return '路径';
  if (entry.control === 'url') return 'URL';
  if (entry.control === 'textarea') return '文本';
  return '文本';
}

export function truncate(s: string, n = 120): string {
  if (!s) return '';
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function hms(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diff = Math.max(0, Date.now() - t) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  return `${Math.floor(diff / 86400)} 天前`;
}

export function parseRoute(): { name: string; params: URLSearchParams } {
  const routes = ['overview', 'settings', 'permissions', 'hooks', 'mcp', 'env', 'keybindings', 'schemes', 'preview'];
  const hash = window.location.hash || '#/overview';
  const raw = hash.replace(/^#\/?/, '');
  const [namePart, queryPart] = raw.split('?');
  const name = routes.includes(namePart) ? namePart : 'overview';
  return { name, params: new URLSearchParams(queryPart || '') };
}

export function navigate(name: string, params?: Record<string, string>): void {
  const q = params ? new URLSearchParams(params).toString() : '';
  const target = `#/${name}${q ? `?${q}` : ''}`;
  if (window.location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = target;
}

export function focusSetting(key: string): void {
  const cur = parseRoute();
  if (cur.name === 'settings') {
    navigate('settings', { key });
  } else {
    navigate('settings', { key });
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function joinNonEmpty(items: (string | null | undefined)[], sep = '、'): string {
  return items.filter(Boolean).join(sep);
}
