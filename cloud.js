'use strict';

function initialiseBudgetCloud({show, clear, getSnapshot, validateSnapshot}) {
  const config = window.budgetSupabaseConfig;
  if (!config?.url || !config?.publishableKey || location.protocol === 'file:') return null;

  const panel = document.querySelector('#cloud');
  const login = document.querySelector('#cloud-login');
  const signOut = document.querySelector('#cloud-sign-out');
  const refresh = document.querySelector('#cloud-refresh');
  const status = document.querySelector('#cloud-status');
  const main = document.querySelector('main');
  panel.hidden = false;
  main.hidden = true;
  let userId;
  let revision;
  let client;
  let busy = false;

  function setBusy(next) {
    busy = next;
    main.inert = next;
    login.querySelector('button').disabled = next || !client;
    signOut.disabled = next;
    refresh.disabled = next;
  }

  function signedOut() {
    userId = undefined;
    revision = undefined;
    main.hidden = true;
    clear();
    login.hidden = false;
    signOut.hidden = true;
    refresh.hidden = true;
    status.textContent = 'Sign in to access your budget.';
  }

  async function load() {
    const {data, error} = await client.from('monthly_budget_state')
      .select('snapshot, revision').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    revision = data?.revision ?? null;
    show(data ? validateSnapshot(data.snapshot) : getSnapshot());
    main.hidden = false;
    status.textContent = data ? 'Cloud budget loaded.' : 'Cloud budget ready. Restore a backup or start entering amounts.';
  }

  async function open(session) {
    userId = session.user.id;
    login.hidden = true;
    signOut.hidden = false;
    refresh.hidden = false;
    await load();
  }

  function report(error) {
    status.textContent = error.message || 'Cloud sync failed. Please retry.';
  }

  login.addEventListener('submit', async event => {
    event.preventDefault();
    if (!client || busy) return;
    setBusy(true);
    const credentials = new FormData(login);
    try {
      const {error} = await client.auth.signInWithOtp({
        email: credentials.get('email').trim(),
        options: {emailRedirectTo: new URL('./', location.href).href}
      });
      if (error) throw error;
      status.textContent = 'Check your email for the sign-in link. Open it on this device.';
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  });

  signOut.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    try {
      const {error} = await client.auth.signOut({scope: 'local'});
      if (error) throw error;
      signedOut();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  });

  refresh.addEventListener('click', async () => {
    if (busy || !userId) return;
    setBusy(true);
    try {
      await load();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  });

  async function start() {
    setBusy(true);
    try {
      const {createClient} = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm');
      client = createClient(config.url, config.publishableKey);
      const {data, error} = await client.auth.getSession();
      if (error) throw error;
      if (data.session) await open(data.session);
      else signedOut();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function save(snapshot) {
    if (busy || !userId || revision === undefined) throw new Error('Cloud sync is unavailable. Refresh the cloud budget and try again.');
    setBusy(true);
    try {
      const table = client.from('monthly_budget_state');
      const values = {snapshot, updated_at: new Date().toISOString(), revision: (revision ?? 0) + 1};
      const query = revision === null
        ? table.insert({...values, user_id: userId})
        : table.update(values).eq('user_id', userId).eq('revision', revision);
      const {data, error} = await query.select('revision').maybeSingle();
      if (error?.code === '23505' || (!error && !data)) {
        throw new Error('This budget changed on another device. Refresh the cloud budget, then reapply your edit.');
      }
      if (error) throw error;
      revision = data.revision;
      status.textContent = 'Saved to Supabase.';
    } finally {
      setBusy(false);
    }
  }

  start();
  return {save};
}
