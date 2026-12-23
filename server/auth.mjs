import { createPublicKey, verify, randomBytes, createHash } from 'node:crypto';

const KEY = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),
    Buffer.from('e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d','hex')]),
  format: 'der', type: 'spki'
});
const ID = /^[1-9][0-9]{0,15}$/;
export function validId(value) {
  return typeof value === 'string' && ID.test(value) && Number.isSafeInteger(Number(value));
}

export function verifyInitData(raw, botId, { key = KEY, now = Math.floor(Date.now()/1000), maxAge = 300 } = {}) {
  if (!validId(botId) || typeof raw !== 'string' || raw.length > 16384 || !raw.length) return null;
  try {
    const fields = new Map();
    for (const [name,value] of new URLSearchParams(raw)) {
      if (!/^[a-zA-Z0-9_]+$/.test(name) || fields.has(name) || /[\r\n]/.test(value)) return null;
      fields.set(name,value);
    }
    const sig = fields.get('signature');
    const ts = fields.get('auth_date');
    if (!sig || !/^[A-Za-z0-9_-]{86}(==)?$/.test(sig) || !ts || !/^[0-9]{1,12}$/.test(ts)) return null;
    const age = now-Number(ts);
    if (age < -30 || age > maxAge) return null;
    const data = [...fields].filter(([name])=>name!=='hash' && name!=='signature')
      .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
    if (!verify(null,Buffer.from(botId+':WebAppData\n'+data),key,Buffer.from(sig,'base64url'))) return null;
    const user = JSON.parse(fields.get('user') || 'null');
    const id = String(user?.id ?? '');
    if (typeof user?.id !== 'number' || !validId(id)) return null;
    return id;
  } catch { return null; }
}

export function rolePolicy(author, readers = [], {publicReaders=false}={}) {
  if (!validId(author) || readers.some(id=>!validId(id)) || typeof publicReaders!=='boolean') throw new Error('Invalid role configuration');
  const allowed = new Set(readers);
  // Only called with the server-verified identity or a validated session user.
  return id=>!validId(id)?null:id===author?'author':allowed.has(id)||publicReaders?'reader':null;
}
export function newSession() { return randomBytes(32).toString('base64url'); }
export function sessionHash(value) { return createHash('sha256').update(value).digest('hex'); }
export function readSessionCookie(header) {
  const values = (header || '').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-pu='));
  if (values.length!==1) return null;
  const value=values[0].slice(10);
  return /^[A-Za-z0-9_-]{43}$/.test(value)?value:null;
}
