import crypto from 'node:crypto';

const parseCookies = (req) => {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((acc, part) => {
    const [key, ...rest] = part.trim().split('=');
    if (!key) return acc;
    acc[key] = decodeURIComponent(rest.join('='));
    return acc;
  }, {});
};

const createAuth = ({ appUser, appPass, apiKey, sessionCookie, sessionTtlMs, supabase }) => {
  const sessions = new Map();

  const createSession = async () => {
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + sessionTtlMs;
    sessions.set(token, expiresAt);
    if (supabase) {
      try {
        await supabase
          .from('app_sessions')
          .insert({ token, expires_at: new Date(expiresAt).toISOString() })
          .throwOnError();
      } catch (err) {
        // Keep local session even when Supabase is temporarily unavailable.
        console.warn(`[auth] Supabase insert session failed: ${err?.message || 'unknown error'}`);
      }
    }
    return token;
  };

  const isValidSession = async (token) => {
    if (!token) return false;
    const expiresAt = sessions.get(token);
    if (expiresAt) {
      if (Date.now() <= expiresAt) return true;
      sessions.delete(token);
    }
    if (!supabase) return false;
    try {
      const { data } = await supabase
        .from('app_sessions')
        .select('expires_at')
        .eq('token', token)
        .maybeSingle();
      if (!data?.expires_at) return false;
      const expires = Date.parse(data.expires_at);
      if (!Number.isFinite(expires) || Date.now() > expires) {
        await supabase.from('app_sessions').delete().eq('token', token);
        return false;
      }
      sessions.set(token, expires);
      return true;
    } catch (_) {
      return false;
    }
  };

  const deleteSession = async (token) => {
    if (!token) return;
    sessions.delete(token);
    if (supabase) {
      try {
        await supabase.from('app_sessions').delete().eq('token', token);
      } catch (_) {
        // ignore delete errors
      }
    }
  };

  const hasApiKey = (req) => {
    const key = req.get('x-api-key') || req.query.api_key;
    return key && key === apiKey;
  };

  const requireAuth = async (req, res, next) => {
    const cookies = parseCookies(req);
    const token = cookies[sessionCookie];
    if (await isValidSession(token) || hasApiKey(req)) {
      return next();
    }

    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Chua dang nhap hoac sai API key.' });
    }

    return res.redirect('/login');
  };

  const loginHandler = async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();

    if (username !== appUser || password !== appPass) {
      return res.status(401).json({ error: 'Sai tai khoan hoac mat khau.' });
    }

    try {
      const token = await createSession();
      res.setHeader(
        'Set-Cookie',
        `${sessionCookie}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(sessionTtlMs / 1000)}`
      );
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err?.message || 'Khong the tao phien.' });
    }
  };

  const logoutHandler = async (req, res) => {
    const cookies = parseCookies(req);
    const token = cookies[sessionCookie];
    if (token) await deleteSession(token);
    res.setHeader('Set-Cookie', `${sessionCookie}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return res.json({ ok: true });
  };

  return {
    requireAuth,
    loginHandler,
    logoutHandler,
    parseCookies,
    createSession,
    isValidSession,
    deleteSession
  };
};

export { createAuth, parseCookies };
