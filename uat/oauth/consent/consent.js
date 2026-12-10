// Supabase Auth sends the user here with ?authorization_id=... while Claude connects.
// Sign in, show who is asking, then approve or deny. Supabase handles the codes and tokens.
(async () => {
  const CONFIG_URL = 'https://yndickmijniiyvnpyljm.supabase.co/functions/v1/knowledge-mcp/public-config'
  const $ = (id) => document.getElementById(id)
  const show = (id) => { for (const s of ['signin', 'consent']) $(s).hidden = s !== id }
  const fail = (msg) => { show(null); $('status').hidden = false; $('status').className = 'error'; $('status').textContent = msg }

  const authorizationId = new URLSearchParams(location.search).get('authorization_id')
  if (!authorizationId) return fail('This link is missing its authorization request. Start again from Claude.')

  let supabase
  try {
    const cfg = await (await fetch(CONFIG_URL)).json()
    supabase = window.supabase.createClient(cfg.supabase_url, cfg.publishable_key, {
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
    })
  } catch {
    return fail("Couldn't reach Knowledge. Try again in a minute.")
  }

  const { data: { session } } = await supabase.auth.getSession()
  if (!session) {
    $('status').hidden = true
    show('signin')
    $('google').onclick = async () => {
      $('google').disabled = true
      const back = `${location.origin}${location.pathname}?authorization_id=${encodeURIComponent(authorizationId)}`
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back } })
      if (error) fail(`Sign-in failed: ${error.message}`)
    }
    return
  }

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
  if (error) return fail(`This request can't be used: ${error.message}. Start again from Claude.`)
  // Already approved earlier: Supabase returns where to go.
  if (data.redirect_url && !data.client) return location.assign(data.redirect_url)

  let host = ''
  try { host = new URL(data.redirect_uri).host } catch { host = 'an unknown address' }
  $('client').textContent = data.client?.name || data.client?.client_name || 'An app'
  $('who').textContent = session.user.email || 'you'
  $('host').textContent = host
  $('status').hidden = true
  show('consent')

  const decide = async (approve) => {
    $('approve').disabled = $('deny').disabled = true
    const res = approve
      ? await supabase.auth.oauth.approveAuthorization(authorizationId)
      : await supabase.auth.oauth.denyAuthorization(authorizationId)
    if (res.error) return fail(res.error.message)
    location.assign(res.data.redirect_url)
  }
  $('approve').onclick = () => decide(true)
  $('deny').onclick = () => decide(false)
})()
