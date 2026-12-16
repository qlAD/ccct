import { useEffect, useRef, useState } from 'react';

interface JsonEditorProps {
  value: unknown;
  onChange: (value: unknown) => void;
  /** Return an error message to reject the parsed value, or null when accepted. */
  validate?: (value: unknown) => string | null;
  allowClear?: boolean;
  clearHint?: string;
  rows?: number;
  placeholder?: string;
  className?: string;
  debounceMs?: number;
}

export function JsonEditor({
  value,
  onChange,
  validate,
  allowClear = true,
  clearHint = '留空：清除此项',
  rows = 8,
  placeholder = '',
  className = 'textarea mono json-editor',
  debounceMs = 320,
}: JsonEditorProps) {
  const format = (v: unknown) => {
    if (v === undefined) return '';
    try {
      return JSON.stringify(v, null, 2);
    } catch {
      return String(v);
    }
  };
  const [text, setText] = useState(() => format(value));
  const [status, setStatus] = useState<{ text: string; cls: string }>({ text: '', cls: '' });
  const timer = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const validateRef = useRef(validate);
  validateRef.current = validate;
  const lastExternal = useRef(format(value));

  useEffect(() => {
    const f = format(value);
    if (f !== lastExternal.current) {
      lastExternal.current = f;
      // Only replace local text when the external value is not semantically the text we sent.
      try {
        const parsedLocal = text.trim() === '' ? undefined : JSON.parse(text);
        if (JSON.stringify(parsedLocal) !== JSON.stringify(value)) {
          setText(f);
          setStatus({ text: '', cls: '' });
        }
      } catch {
        setText(f);
        setStatus({ text: '', cls: '' });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const run = (raw: string, immediate = false) => {
    if (raw.trim() === '') {
      if (allowClear) {
        onChangeRef.current(undefined);
        lastExternal.current = '';
        setStatus({ text: clearHint, cls: '' });
      } else {
        setStatus({ text: '此项不能为空', cls: 'err' });
      }
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      const err = validateRef.current ? validateRef.current(parsed) : null;
      if (err) {
        setStatus({ text: err, cls: 'err' });
        return;
      }
      onChangeRef.current(parsed);
      lastExternal.current = JSON.stringify(parsed, null, 2);
      setStatus({ text: immediate ? 'JSON 有效，已写入草稿' : 'JSON 有效，已写入草稿', cls: 'ok' });
    } catch (err) {
      setStatus({ text: `JSON 无效，尚未写入：${err instanceof Error ? err.message : String(err)}`, cls: 'err' });
    }
  };

  return (
    <>
      <textarea
        className={className}
        rows={rows}
        value={text}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          if (timer.current) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => {
            timer.current = null;
            run(raw);
          }, debounceMs);
        }}
        onBlur={(e) => {
          if (timer.current) {
            window.clearTimeout(timer.current);
            timer.current = null;
          }
          run(e.target.value, true);
        }}
      />
      <span className={`json-status ${status.cls}`}>{status.text}</span>
    </>
  );
}
