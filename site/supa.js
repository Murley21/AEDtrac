// AEDtrac — Supabase backend. Gives app.js the same small interface it uses with the Claude page database:
//   db.collection(name).onSnapshot(next, error) / .add(record) / .doc(id)
//   db.doc('table/id').set(record) / .update(fields) / .delete()
// Field names: the app uses camelCase (padsExp), the database snake_case (pads_exp).
// Lists refresh every 30 seconds and right after this page writes.
// Admin sign-in: email + 6-digit code (Supabase email OTP); an admin is an email listed in the `admins` table.

const TABLES = ['aeds', 'inspections', 'fixes', 'contacts', 'config'];
const snake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const isDate = (k) => /_exp$/.test(k);
const toRow = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => { const s = snake(k); return [s, v === '' && isDate(s) ? null : v]; }));
const fromRow = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'created_at').map(([k, v]) => [camel(k), v == null && isDate(k) ? '' : v]));
// a refused write looks like the Claude database's refusal, so app.js handles both the same way
const fail = (error) => ({ code: ['42501', 'PGRST301', '23514', '23502'].includes(error?.code) || /row-level security|permission/i.test(error?.message || '') ? 'invalid_argument' : 'unavailable', message: error?.message || 'failed' });

export async function connect(cfg) {
  // an admin arriving from the emailed sign-in link: the address ends in #access_token=… (or #error=…)
  const landing = location.hash, fromLink = /access_token=|error_code=|error_description=/.test(landing);
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'implicit' } });
  const { data: first } = await sb.auth.getSession();   // waits until supabase-js has read the link
  let linkError = '';
  if (fromLink) {
    if (!first.session) linkError = /otp_expired/.test(landing) ? 'expired' : 'bad';
    history.replaceState(null, '', location.pathname + location.search + (first.session ? '#overview' : '#signin'));
  }
  const listeners = Object.fromEntries(TABLES.map((t) => [t, new Set()]));
  const changed = (t) => { for (const run of listeners[t]) run(); };
  const table = (name) => { if (!TABLES.includes(name)) throw new TypeError('unknown table ' + name); return name; };

  const doc = (path) => {
    const [name, id] = path.split('/'), t = table(name);
    return {
      id, path,
      async get() { const { data, error } = await sb.from(t).select('*').eq('id', id).maybeSingle(); if (error) throw fail(error); return { id, exists: !!data, data: () => (data ? fromRow(data) : undefined) }; },
      async set(rec) { const { data, error } = await sb.from(t).upsert({ ...toRow(rec), id }).select('id'); if (error) throw fail(error); if (!data?.length) throw fail({ code: '42501' }); changed(t); },
      async update(rec) { const { data, error } = await sb.from(t).update(toRow(rec)).eq('id', id).select('id'); if (error) throw fail(error); if (!data?.length) throw fail({ code: '42501' }); changed(t); },
      async delete() { const { error } = await sb.from(t).delete().eq('id', id); if (error) throw fail(error); changed(t); },
    };
  };
  const collection = (name) => {
    const t = table(name);
    return {
      path: t,
      doc: (id) => doc(t + '/' + (id || crypto.randomUUID())),
      // no .select() after insert: people filling in the sticker form may add an inspection but not read them back
      async add(rec) { const { error } = await sb.from(t).insert(toRow(rec)); if (error) throw fail(error); changed(t); },
      onSnapshot(next, onError) {
        let alive = true, delivered = false;
        const run = async () => {
          const { data, error } = await sb.from(t).select('*');
          if (!alive) return;
          if (error) { if (!delivered && onError) { alive = false; onError(fail(error)); } return; }
          delivered = true;
          const docs = data.map((r) => ({ id: r.id, exists: true, data: () => fromRow(r), metadata: { fromCache: false, hasPendingWrites: false } }));
          next({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } });
        };
        listeners[t].add(run); run();
        const timer = setInterval(run, 30000);
        return () => { alive = false; clearInterval(timer); listeners[t].delete(run); };
      },
    };
  };

  const auth = {
    async email() { const { data } = await sb.auth.getSession(); return data.session?.user?.email || ''; },
    async isAdmin() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return false;
      const r = await sb.rpc('is_admin');
      return r.data === true;
    },
    linkError,
    async signIn(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; },
    // the "admins" function on Supabase (supabase/functions/admins) adds/removes admins and sets passwords
    async admins(action, args = {}) {
      const { data, error } = await sb.functions.invoke('admins', { body: { action, ...args } });
      if (error) { let msg = ''; try { msg = (await error.context.json()).error; } catch {} throw new Error(msg || "Couldn't reach AEDtrac. Check your signal and try again."); }
      return data;
    },
    async signOut() { await sb.auth.signOut(); },
    async lastThisMonth(aedId) { const { data } = await sb.rpc('last_this_month', { p_aed: aedId }); return data?.[0] || null; },
  };
  return { db: { doc, collection }, auth };
}
