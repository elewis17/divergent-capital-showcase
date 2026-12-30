// Browser sign-in for the Pages build (ADR 0001, issue #18).
// Supabase Google sign-in with PKCE, using plain fetch like src/server.mjs. No libraries.
// The session lives in sessionStorage, so it ends when the tab closes. Every data request
// sends the access token; there are no cookies, so there's nothing for CSRF to abuse.
//
// Usage from the page shell:
//   const auth = createAuth({ supabaseUrl, anonKey, prefix: 'uat_cfo_', base });
//   if (location.pathname.endsWith('/auth/callback/')) await auth.finishSignIn(location.href);
//   const state = await auth.access();   // { status: 'signed-out' | 'not-authorized' | 'ok', session, householdId }

const refreshMargin = 60;

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export function createAuth({ supabaseUrl, anonKey, prefix, base, origin = globalThis.location?.origin,
  storage = globalThis.sessionStorage, request = (...args) => fetch(...args), navigate = url => globalThis.location.assign(url),
  now = () => Math.floor(Date.now() / 1000), crypto = globalThis.crypto }) {
  if (!/^(uat_)?cfo_$/.test(prefix)) throw new Error('Unknown table prefix.');
  if (!base.startsWith('/') || !base.endsWith('/')) throw new Error('Base path must start and end with a slash.');
  // Keep the two sign-in flows independent even within one tab.
  const scope = 'personal-cfo:' + new URL(supabaseUrl).origin + ':' + prefix + ':';
  const verifierKey = scope + 'pkce-verifier';
  const returnKey = scope + 'return-to';
  const sessionKey = scope + 'session';
  const api = path => new URL(path, supabaseUrl);
  const callback = new URL(`${base}auth/callback/`, origin).href;
  const headers = (token = anonKey) => ({ apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
  const read = key => { try { return JSON.parse(storage.getItem(key) ?? 'null'); } catch { return null; } };
  const write = (key, value) => value === null ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(value));

  // Only remember paths inside this app, so a crafted link can't bounce the owner elsewhere.
  const safeReturn = path => {
    if (typeof path !== 'string' || !path.startsWith(base) || path.includes('//')) return base;
    try {
      const target = new URL(path, origin);
      const clean = decodeURIComponent(target.pathname);
      if (target.origin !== origin || !clean.startsWith(base) || clean.startsWith(base + 'auth/') ||
          /[\\%]|\/\.\.?(?:\/|$)/.test(clean)) return base;
      return target.pathname + target.search;
    } catch { return base; }
  };

  async function token(grant, body) {
    const url = api('/auth/v1/token');
    url.searchParams.set('grant_type', grant);
    const response = await request(url, { method: 'POST', headers: headers(), body: JSON.stringify(body), cache: 'no-store', redirect: 'error' });
    if (!response.ok) return null;
    const result = await response.json();
    if (!result.access_token || !result.refresh_token || !result.user?.id || !(result.expires_in > 0)) return null;
    const session = { accessToken: result.access_token, refreshToken: result.refresh_token,
      expiresAt: now() + result.expires_in, userId: result.user.id };
    write(sessionKey, session);
    return session;
  }

  return {
    callback,

    // Does the slow crypto ahead of time and returns a plain function, so the caller can open
    // Google straight from a tap. iPhone Safari blocks tabs opened after an await (#176).
    async prepareSignIn(returnTo = base) {
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const url = api('/auth/v1/authorize');
      url.search = new URLSearchParams({ provider: 'google', redirect_to: callback, code_challenge: challenge, code_challenge_method: 's256' });
      return () => {
        write(verifierKey, verifier);
        write(returnKey, safeReturn(returnTo));
        navigate(url.href);
      };
    },

    async startSignIn(returnTo = base) {
      (await this.prepareSignIn(returnTo))();
    },

    // Returns the in-app path to continue to, or null if the sign-in didn't complete.
    async finishSignIn(href) {
      const target = new URL(href);
      if (target.origin + target.pathname !== callback) return null;
      const code = target.searchParams.get('code');
      const verifier = read(verifierKey);
      const returnTo = safeReturn(read(returnKey));
      write(verifierKey, null);
      write(returnKey, null);
      if (!code || !verifier) return null;
      return await token('pkce', { auth_code: code, code_verifier: verifier }) ? returnTo : null;
    },

    async session() {
      const saved = read(sessionKey);
      if (!saved?.accessToken) return null;
      if (saved.expiresAt - refreshMargin > now()) return saved;
      const refreshed = await token('refresh_token', { refresh_token: saved.refreshToken }).catch(() => null);
      if (!refreshed) write(sessionKey, null);
      return refreshed;
    },

    // Signed in isn't enough: the user must be a member of a household in these tables.
    async access() {
      const session = await this.session();
      if (!session) return { status: 'signed-out' };
      const url = api(`/rest/v1/${prefix}household_members`);
      url.search = new URLSearchParams({ select: 'household_id', user_id: `eq.${session.userId}` });
      const response = await request(url, { headers: headers(session.accessToken), cache: 'no-store', redirect: 'error' }).catch(() => null);
      if (response?.status === 401) write(sessionKey,null);
      if (!response?.ok) return { status: response?.status === 401 ? 'signed-out' : 'unavailable' };
      const members = await response.json();
      const member = Array.isArray(members) && members.length === 1 ? members[0] : null;
      return member?.household_id ? { status: 'ok', session, householdId: member.household_id } : { status: 'not-authorized', session };
    },

    async signOut() {
      const saved = read(sessionKey);
      write(sessionKey, null);
      write(verifierKey, null);
      write(returnKey, null);
      if (saved?.accessToken) {
        await request(api('/auth/v1/logout?scope=local'), { method: 'POST', headers: headers(saved.accessToken), redirect: 'error' }).catch(() => null);
      }
      navigate(base);
    },
  };
}


// Avoid restoring household data from browser back/forward snapshots.
export function protectPrivateView(view) {
  if (view.self !== view.top) {
    view.document.body.textContent='Open Personal CFO directly to sign in.';
    return false;
  }
  view.addEventListener('pagehide',()=>{view.document.body.hidden=true;});
  view.addEventListener('pageshow',event=>{if(event.persisted)view.location.reload();});
  return true;
}
