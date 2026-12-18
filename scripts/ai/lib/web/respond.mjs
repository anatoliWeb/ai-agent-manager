export const reply = (status, body) => ({ status, body });

export const failure = (status, error, extra = {}) => reply(status, { ok: false, error, ...extra });

export function badRequest(message, extra = {}) {
  return Object.assign(new Error(message), { status: 400, extra });
}

export function denied(code, message, extra = {}) {
  return Object.assign(new Error(message), { status: 403, extra: { code, ...extra } });
}

const CODE_STATUS = [
  [/apply[-_]?failed/, 500],
  [/env[-_]?override/, 409],
  [/environment[-_]?unavailable/, 503],
  [/unsafe/, 403],
  [/too[-_]?large/, 422],
  [/disabled|locked|forbidden/, 403],
  [/confirm/, 400],
  [/invalid[-_]?id/, 400],
  [/active/, 409],
  [/not[-_]?found|unknown[-_]?(proposal|id)|missing[-_]?proposal/, 404],
  [/conflict|already|stale|role[-_]?changed|not[-_]?(pending|applied)|state|status/, 409],
  [
    /validation|invalid|unsupported|unavailable|not[-_]?allowed|rejected|refused|forbidden[-_]?change/,
    422,
  ],
];

export function statusForCode(code, fallback = 400) {
  const text = String(code ?? "").toLowerCase();
  for (const [pattern, status] of CODE_STATUS) if (pattern.test(text)) return status;
  return fallback;
}
