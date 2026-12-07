// Cloudflare Pages Function: POST /api/groups/:gid/sync
// Body: { since: <cursor>, changes: [record, ...] }
// Antwort: { changes: [record, ...], cursor: <neuer cursor> }
// Konflikte: Last-Write-Wins pro Datensatz (updatedAt).

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const GID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_CHANGES = 500;
const MAX_RECORD = 1_500_000; // Bytes (inkl. Belegfoto)

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export async function onRequestPost({ request, env, params }) {
  const gid = params.gid;
  if (!GID_RE.test(gid)) return json({ error: 'invalid group id' }, 400);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'invalid json' }, 400); }
  const since = Number.isInteger(body?.since) && body.since >= 0 ? body.since : 0;
  const changes = Array.isArray(body?.changes) ? body.changes : [];
  if (changes.length > MAX_CHANGES) return json({ error: 'too many changes' }, 413);

  const upsert = env.DB.prepare(
    `INSERT INTO records (group_id, id, updated_at, seq, data)
     VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(seq), 0) + 1 FROM records WHERE group_id = ?1), ?4)
     ON CONFLICT (group_id, id) DO UPDATE SET
       updated_at = excluded.updated_at, seq = excluded.seq, data = excluded.data
     WHERE excluded.updated_at > records.updated_at`);

  const stmts = [];
  const pushedIds = [];
  for (const r of changes) {
    if (!r || typeof r !== 'object' || !ID_RE.test(String(r.id)) || !Number.isFinite(r.updatedAt)) continue;
    const data = JSON.stringify(r);
    if (data.length > MAX_RECORD) continue;
    pushedIds.push(r.id);
    stmts.push(upsert.bind(gid, r.id, r.updatedAt, data));
  }
  if (stmts.length) await env.DB.batch(stmts);

  // Alles Neue seit dem Cursor des Clients
  const { results } = await env.DB
    .prepare('SELECT id, seq, data FROM records WHERE group_id = ?1 AND seq > ?2 ORDER BY seq LIMIT 5000')
    .bind(gid, since).all();

  const out = new Map();
  let cursor = since;
  for (const row of results) { out.set(row.id, row.data); if (row.seq > cursor) cursor = row.seq; }

  // Abgelehnte (weil Server-Version neuer) gepushte Datensätze zurückgeben
  const missing = pushedIds.filter(id => !out.has(id));
  for (let i = 0; i < missing.length; i += 90) {
    const chunk = missing.slice(i, i + 90);
    const q = `SELECT id, data FROM records WHERE group_id = ?1 AND id IN (${chunk.map((_, k) => '?' + (k + 2)).join(',')})`;
    const r = await env.DB.prepare(q).bind(gid, ...chunk).all();
    for (const row of r.results) out.set(row.id, row.data);
  }

  const body2 = `{"cursor":${cursor},"changes":[${[...out.values()].join(',')}]}`;
  return new Response(body2, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
