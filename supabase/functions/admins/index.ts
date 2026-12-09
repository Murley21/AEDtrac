// AEDtrac "admins" function: lets a signed-in admin list, add and remove admins and set passwords.
// Runs on Supabase (Deno). It holds the server key; the web page never does.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only' });
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // who is asking? must be signed in AND on the admins list
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who } = await sb.auth.getUser(jwt);
  const me = who?.user?.email?.toLowerCase();
  if (!me) return reply(401, { error: 'Sign in first.' });
  const { data: mine } = await sb.from('admins').select('email').eq('email', me).maybeSingle();
  if (!mine) return reply(403, { error: 'Only AEDtrac admins can do this.' });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return reply(400, { error: 'Bad request.' }); }
  const action = String(body.action || '');
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  const users = async () => {
    const all = [];
    for (let page = 1; page < 50; page++) {
      const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      all.push(...data.users);
      if (data.users.length < 1000) break;
    }
    return all;
  };
  const findUser = async (e: string) => (await users()).find((u) => u.email?.toLowerCase() === e);

  try {
    if (action === 'list') {
      const { data, error } = await sb.from('admins').select('email').order('email');
      if (error) throw error;
      const byEmail = new Map((await users()).map((u) => [u.email?.toLowerCase(), u]));
      return reply(200, { me, admins: data.map((a) => ({ email: a.email, lastSignIn: byEmail.get(a.email)?.last_sign_in_at || null })) });
    }
    if (!EMAIL.test(email)) return reply(400, { error: 'Type a real email address.' });
    if ((action === 'add' || action === 'password') && password.length < 8) return reply(400, { error: 'Password must be at least 8 characters.' });

    if (action === 'add') {
      const u = await findUser(email);
      if (u) {
        const { error } = await sb.auth.admin.updateUserById(u.id, { password, email_confirm: true });
        if (error) throw error;
      } else {
        const { error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
        if (error) throw error;
      }
      const { error } = await sb.from('admins').upsert({ email });
      if (error) throw error;
      return reply(200, { ok: true });
    }
    if (action === 'password') {
      const { data: isAdmin } = await sb.from('admins').select('email').eq('email', email).maybeSingle();
      const u = isAdmin && await findUser(email);
      if (!u) return reply(404, { error: 'No admin with that email.' });
      const { error } = await sb.auth.admin.updateUserById(u.id, { password });
      if (error) throw error;
      return reply(200, { ok: true });
    }
    if (action === 'remove') {
      if (email === me) return reply(400, { error: "You can't remove yourself." });
      const { error } = await sb.from('admins').delete().eq('email', email);
      if (error) throw error;
      const u = await findUser(email);
      if (u) await sb.auth.admin.deleteUser(u.id);
      return reply(200, { ok: true });
    }
    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    console.error(e);
    return reply(500, { error: 'Something went wrong. Try again.' });
  }
});
