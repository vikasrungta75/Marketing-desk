import { html, render, useState, useEffect, useRef, useCallback } from './vendor/preact-htm.js';

/* ---------- talking to the server ---------- */
const PREVIEW = window.PREVIEW; // saved answers, used only by the clickable preview
let toast = () => {};
async function api(path, method = 'GET', body) {
  if (PREVIEW) {
    if (method !== 'GET') throw new Error('This is a preview with sample data, so nothing is saved.');
    if (!(path in PREVIEW)) throw new Error('This part is not in the preview. It works in the real app.');
    return structuredClone(PREVIEW[path]);
  }
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json', 'x-desk': '1' }, body: body && JSON.stringify(body) }).catch(() => { throw new Error('No connection to the server.'); });
  const d = await r.json().catch(() => ({ error: 'The server sent something unreadable.' }));
  if (r.status === 401 && path !== '/api/login') window.dispatchEvent(new Event('signed-out'));
  if (!r.ok) throw new Error(d.error);
  return d;
}
// The one switch: `company` is set here and nowhere else, and every company call goes through `co`.
let company = null;
const co = (path, method, body) => api(`/api/c/${company.slug}${path}`, method, body);
function useGet(path) {
  const [s, setS] = useState({}), [n, setN] = useState(0);
  useEffect(() => { let on = true; co(path).then(data => on && setS({ data, path }), e => on && setS({ error: e.message, path })); return () => { on = false; }; }, [path, n]);
  return { data: s.path === path || s.data ? s.data : undefined, error: s.error, reload: useCallback(() => setN(x => x + 1), []) };
}
const act = async (fn, ok) => { try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); return r ?? true; } catch (e) { toast(e.message, true); return null; } };

/* ---------- small pieces ---------- */
const go = p => { location.hash = `#/${company.slug}/${p}`; };
const href = p => `#/${company.slug}/${p}`;
const when = d => { if (!d) return ''; const x = new Date(d), day = Math.floor((new Date().setHours(0,0,0,0) - new Date(x).setHours(0,0,0,0)) / 864e5); const t = x.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); return day === 0 ? `Today, ${t}` : day === 1 ? 'Yesterday' : day === -1 ? `Tomorrow, ${t}` : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(x.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };
const person = c => [c.first_name, c.last_name].filter(Boolean).join(' ') || c.organisation || c.email || c.phone;
const num = n => Number(n).toLocaleString('en-IN');
const plural = (n, a, b = a + 's') => `${num(n)} ${n === 1 ? a : b}`;
const CH = { email: 'Email', whatsapp: 'WhatsApp', linkedin: 'LinkedIn', call: 'Call', social: 'Social post' };
const STAGE = { new: 'New', contacted: 'Contacted', engaged: 'Interested', replied: 'Replied', meeting: 'Meeting', won: 'Won', lost: 'Not now' };
const REL = { customer: 'Customer', prospect: 'Prospect', partner: 'Partner' };
const CONSENT = { opted_in: 'Agreed to emails', customer: 'Customer, may be emailed', none: 'Not asked yet' };
const TONE = { good: 'good', replied: 'good', meeting: 'good', won: 'good', running: 'good', delivered: 'good', ok: 'good', approved: 'good', published: 'good', bounced: 'bad', failed: 'bad', error: 'bad', unknown: 'warn', practice: 'warn', paused: 'warn' };
const Tag = ({ v, children }) => html`<span class="tag ${TONE[v] || ''}">${children || v}</span>`;
const F = ({ l, hint, children }) => html`<label class="f">${l}${hint && html`<small>${hint}</small>`}${children}</label>`;
const In = ({ v, on, ...p }) => html`<input class="in" value=${v ?? ''} onInput=${e => on(e.target.value)} ...${p} />`;
const Area = ({ v, on, ...p }) => html`<textarea class="in" rows="6" value=${v ?? ''} onInput=${e => on(e.target.value)} ...${p}></textarea>`;
const Sel = ({ v, on, o, s, ...p }) => html`<select class="in ${s ? 's' : ''}" value=${v ?? ''} onChange=${e => on(e.target.value)} ...${p}>${(Array.isArray(o) ? o : Object.entries(o)).map(([k, l]) => html`<option value=${k} selected=${k === (v ?? '')}>${l}</option>`)}</select>`;
const Tick = ({ v, on, children }) => html`<label class="tick"><input type="checkbox" checked=${!!v} onChange=${e => on(e.target.checked)} /><span>${children}</span></label>`;
const Empty = ({ t, children }) => html`<div class="empty"><h2>${t}</h2>${children}</div>`;
const Top = ({ t, sub, children }) => html`<header class="top"><h1>${t}</h1>${children}${sub && html`<p>${sub}</p>`}</header>`;
const Tabs = ({ at, o }) => html`<nav class="tabs">${o.map(([p, l]) => html`<a href=${href(p)} aria-current=${p === at ? 'page' : null}>${l}</a>`)}</nav>`;
const Wait = ({ g }) => g.error ? html`<div class="note bad">${g.error}</div>` : html`<p class="soft">Loading…</p>`;
function Dialog({ t, close, wide, children }) {
  const r = useRef();
  useEffect(() => { r.current.showModal(); }, []);
  return html`<dialog ref=${r} class=${wide ? 'wide' : ''} onClose=${close} aria-label=${t}><div class="dh"><h2>${t}</h2><button type="button" class="btn plain" onClick=${close}>Close</button></div><div class="db">${children}</div></dialog>`;
}
const useForm = init => { const [f, setF] = useState(init); return [f, k => v => setF(x => ({ ...x, [k]: v })), setF]; };
const submit = fn => e => { e.preventDefault(); fn(); };

/* ---------- the shell and the switch ---------- */
const remembered = () => { try { return localStorage.getItem('company'); } catch { return null; } };
const NAV = [['home', 'Home'], ['inbox', 'Inbox'], ['todo', 'To do'], ['contacts', 'Contacts'], ['campaigns', 'Campaigns'], ['content', 'Content'], ['results', 'Results'], ['settings', 'Settings']];
const Logo = ({ c }) => c.brand.logo ? html`<span class="logo img"><img src=${window.PREVIEW_LOGO || c.brand.logo} alt="" /></span>` : html`<span class="logo" style="--c:${c.brand.shell};--m:${c.brand.mark}">${c.name.slice(0, 2)}</span>`;
function Switch({ me, page }) {
  const [openMenu, setOpen] = useState(false), box = useRef();
  // Stay on the same page in the other company. A single record belongs to one company, so step back to its list.
  const pick = slug => { setOpen(false); location.hash = `#/${slug}/${page}`; };
  useEffect(() => {
    const key = e => { if (e.altKey && /^Digit[1-9]$/.test(e.code)) { const c = me.companies[e.code.slice(5) - 1]; if (c) { e.preventDefault(); pick(c.slug); } } if (e.key === 'Escape') setOpen(false); };
    const out = e => { if (!box.current?.contains(e.target)) setOpen(false); };
    addEventListener('keydown', key); addEventListener('pointerdown', out);
    return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', out); };
  }, [page]);
  return html`<div class="switch" ref=${box}><button aria-haspopup="menu" aria-expanded=${openMenu} onClick=${() => setOpen(!openMenu)}><${Logo} c=${company} /><span style="flex:1"><b>${company.name}</b><small>Switch company</small></span><span aria-hidden="true">▾</span></button>
    ${openMenu && html`<div class="menu" role="menu">${me.companies.map((c, i) => html`<button role="menuitemradio" aria-checked=${c.slug === company.slug} onClick=${() => pick(c.slug)}><${Logo} c=${c} /><span><b>${c.name}</b><small>${c.stage === 'planned' ? 'Not launched yet' : c.mode === 'live' ? 'Sending for real' : 'Practice mode'}</small></span><kbd>Alt ${i + 1}</kbd></button>`)}</div>`}</div>`;
}
function App() {
  const [me, setMe] = useState(), [hash, setHash] = useState(location.hash), [msg, setMsg] = useState();
  toast = (t, bad) => { setMsg({ t, bad }); clearTimeout(toast.id); toast.id = setTimeout(() => setMsg(null), bad ? 6000 : 3500); };
  const load = () => api('/api/me').then(setMe, e => setMe({ error: e.message }));
  useEffect(() => { load(); const h = () => { setHash(location.hash); scrollTo(0, 0); }, out = () => setMe({}); addEventListener('hashchange', h); addEventListener('signed-out', out); return () => { removeEventListener('hashchange', h); removeEventListener('signed-out', out); }; }, []);
  const bubble = msg && html`<div class="toast ${msg.bad ? 'bad' : ''}" role="status">${msg.t}</div>`;
  if (!me) return null;
  if (!me.user) return html`<${Login} done=${load} />${bubble}`;
  if (!me.companies.length) return html`<main><p>You have not been given access to a company yet. Ask an admin.</p></main>`;
  const [, slug, page = 'home', sub, id] = hash.split('/');
  company = me.companies.find(c => c.slug === slug) || me.companies.find(c => c.slug === remembered()) || me.companies[0];
  try { localStorage.setItem('company', company.slug); } catch {}
  for (const k of ['shell', 'accent', 'mark']) document.documentElement.style.setProperty(`--${k}`, company.brand[k]);
  document.title = `${NAV.find(n => n[0] === page)?.[1] || 'Home'} · ${company.name}`;
  const V = { home: Home, inbox: Inbox, todo: Todo, contacts: Contacts, campaigns: Campaigns, content: Content, results: Results, settings: Settings }[page] || Home;
  // key = company: switching throws the whole page away, so nothing from the last company can linger on screen.
  return html`<div class="shell"><aside class="side"><${Switch} me=${me} page=${page} />
    <nav class="nav" aria-label="Main">${NAV.map(([p, l]) => html`<a href=${href(p)} aria-current=${p === page ? 'page' : null}>${l}${p === 'todo' && html`<${Badge} key=${company.slug + hash} />`}</a>`)}</nav>
    <div class="who"><span>${me.user.name}</span><button onClick=${() => act(() => api('/api/logout', 'POST')).then(r => r && setMe({}))}>Sign out</button></div></aside>
    <div>${PREVIEW && html`<div class="practice" style="background:#1b1f2a;color:#fff">Preview with invented people and numbers. Look around and switch companies. Nothing you press is saved.</div>`}${company.stage === 'planned' ? html`<div class="practice">${company.name} has not launched yet. You can prepare everything here, and nothing is sent.</div>` : company.mode === 'practice' && html`<div class="practice">Practice mode for ${company.name}. Campaigns run on screen only, and nothing reaches a real person. <a href=${href('settings')}>Go live in Settings</a></div>`}
      <main key=${company.slug + page}><${V} sub=${sub} id=${id} me=${me} refresh=${load} /></main></div></div>${bubble}`;
}
function Badge() { const g = useGet('/home'); return g.data?.numbers.todo ? html`<i>${g.data.numbers.todo}</i>` : null; }
function Login({ done }) {
  const [f, set] = useForm({ email: '', password: '' });
  return html`<div class="login"><form onSubmit=${submit(() => act(() => api('/api/login', 'POST', f)).then(r => r && done()))}><h1 style="margin-bottom:6px">Marketing desk</h1><p class="soft">Ravity, RFleet and RLogistics in one place.</p>
    <${F} l="Email"><${In} v=${f.email} on=${set('email')} type="email" autocomplete="username" required /><//><${F} l="Password"><${In} v=${f.password} on=${set('password')} type="password" autocomplete="current-password" required /><//><button class="btn main" style="width:100%">Sign in</button></form></div>`;
}

/* ---------- home ---------- */
function Home() {
  const g = useGet('/home'); if (!g.data) return html`<${Wait} g=${g} />`;
  const { numbers: n, tasks, campaigns, posts, setup, problems } = g.data, left = setup.filter(s => !s.done);
  return html`<${Top} t="Today at ${company.name}"><a class="btn main" href=${href('campaigns/new')}>New campaign</a><//>
    ${problems.map(p => html`<div class="note bad"><b>${p.kind} needs attention.</b> ${p.last_error} <a href=${href('settings/connections')}>Fix it</a></div>`)}
    <div class="nums">${[[n.replies, 'people replied, 30 days'], [n.meetings, 'meetings open'], [n.sent, 'messages sent, 30 days'], [n.new_contacts, 'new contacts, 30 days'], [n.contacts, 'contacts in all']].map(([b, l]) => html`<div><b>${num(b)}</b><small>${l}</small></div>`)}</div>
    <div class="cols"><div><section><h2>To do now</h2>${tasks.length ? html`<ul class="list">${tasks.map(t => html`<li><div><a class="t" href=${href('todo')}>${t.title}</a><br /><small>${t.organisation || ''}</small></div><${Tag} v=${t.kind === 'reply' || t.kind === 'lead' ? 'good' : ''}>${{ reply: 'Reply', lead: 'New lead', call: 'Call', linkedin: 'LinkedIn', other: 'Task' }[t.kind]}<//></li>`)}</ul>` : html`<p class="soft">Nothing is waiting. Replies, new leads and calls will show up here.</p>`}</section>
      <section><h2>Campaigns running</h2>${campaigns.length ? html`<ul class="list">${campaigns.map(k => html`<li><div><a class="t" href=${href(`campaigns/${k.id}`)}>${k.name}</a><br /><small>${k.trigger === 'form' ? 'Runs when someone fills in your form' : plural(k.people, 'person', 'people')}, ${plural(k.replied, 'reply', 'replies')}</small></div><${Tag} v=${k.status}>${k.status === 'running' ? 'Running' : 'Paused'}<//></li>`)}</ul>` : html`<p class="soft">None yet. <a href=${href('campaigns/new')}>Pick a playbook</a> to start one.</p>`}</section></div>
    <div>${left.length > 0 && html`<section><h2>Set up ${company.name}</h2><ul class="list">${setup.map(s => html`<li><span class="check ${s.done ? 'on' : ''}">${s.done ? '✓' : ''}</span><div style="flex:1">${s.done ? html`<span class="soft">${s.label}</span>` : html`<a class="t" href=${href(s.to)}>${s.label}</a>`}</div></li>`)}</ul></section>`}
      <section><h2>Next posts</h2>${posts.length ? html`<ul class="list">${posts.map(p => html`<li><div><b>${when(p.scheduled_at)}</b><br /><small>${p.body.split('\n')[0]}</small></div></li>`)}</ul>` : html`<p class="soft">No posts scheduled. <a href=${href('content/posts')}>Choose one to approve</a>.</p>`}</section></div></div>`;
}

/* ---------- inbox ---------- */
const HEAT = { hot: ['good', 'Hot'], warm: ['warn', 'Warm'], cool: ['', 'Cool'] };
const Heat = ({ s }) => html`<span class="tag ${HEAT[s.heat][0]}" title=${s.why.join(', ')}>${HEAT[s.heat][1]} ${s.score}</span>`;
const waited = d => { const h = (Date.now() - new Date(d)) / 36e5; return h < 1 ? 'just now' : h < 24 ? `waiting ${plural(Math.floor(h), 'hour')}` : `waiting ${plural(Math.floor(h / 24), 'day')}`; };
function Inbox({ sub, me }) {
  if (/^[0-9a-f-]{36}$/.test(sub || '')) return html`<${Talk} id=${sub} me=${me} />`;
  return html`<${InboxList} key=${sub || 'waiting'} show=${['mine', 'all'].includes(sub) ? sub : 'waiting'} me=${me} />`;
}
function InboxList({ show, me }) {
  const g = useGet(`/inbox?show=${show}`);
  useEffect(() => { const t = setInterval(g.reload, 30000); return () => clearInterval(t); }, []);
  return html`<${Top} t="Inbox" sub="Everyone who filled in your form or wrote back. The best leads are on top." /><${Tabs} at=${show === 'waiting' ? 'inbox' : `inbox/${show}`} o=${[['inbox', 'Waiting for an answer'], ['inbox/mine', 'Mine'], ['inbox/all', 'Everyone']]} />
    ${!g.data ? html`<${Wait} g=${g} />` : g.data.length ? html`<ul class="list">${g.data.map(x => html`<li key=${x.id}><div><a class="t" href=${href(`inbox/${x.id}`)}>${person(x)}</a> <small>${[x.job_title, x.organisation].filter(Boolean).join(', ')}</small><br /><small>${x.last || 'New lead'}</small><br /><small>${[x.since ? html`<b style=${Date.now() - new Date(x.since) > 864e5 ? 'color:var(--bad)' : ''}>${waited(x.since)}</b>` : when(x.last_at), x.owner_id ? x.owner_id === me.user.id ? ' · yours' : ` · ${x.owner} has it` : ' · nobody has it yet']}</small></div><${Heat} s=${x} /></li>`)}</ul>`
      : html`<${Empty} t=${show === 'waiting' ? 'Nobody is waiting' : show === 'mine' ? 'Nobody is yours yet' : 'No conversations yet'}><p>${show === 'mine' ? 'Open a person and press I will handle it.' : 'Form requests and replies appear here. Connect your Microsoft mailbox in Settings to bring in email replies.'}</p><//>`}`;
}
function Talk({ id, me }) {
  const g = useGet(`/inbox/${id}`), [b, setB] = useState(''), [subj, setSubj] = useState(''), [busy, setBusy] = useState(false);
  if (!g.data) return html`<${Wait} g=${g} />`;
  const { person: p, items, waiting, blocked } = g.data, mine = p.owner_id === me.user.id, mail = items.findLast(x => x.kind === 'in' && x.link), threaded = !!mail, last = items.findLast(x => x.kind === 'in' && x.channel === 'email');
  const post = (path, d, msg) => act(() => co(`/inbox/${id}/${path}`, 'POST', d), msg).then(r => { r && g.reload(); return r; });
  const done = (d, msg) => post('handled', d, msg).then(r => r && go('inbox'));
  const send = async () => { setBusy(true); const r = await post('answer', { body: b, subject: subj }, 'Sent'); setBusy(false); if (r) setB(''); else g.reload(); };
  return html`<p><a href=${href('inbox')}>Inbox</a></p><${Top} t=${person(p)} sub=${[p.job_title, p.organisation, p.city, p.country].filter(Boolean).join(', ')}><${Heat} s=${p} />
      ${mine ? html`<button class="btn" onClick=${() => post('owner', { mine: false }, 'Free for someone else')}>Let someone else take it</button>` : p.owner_id ? html`<span class="soft">${p.owner} has it</span><button class="btn" onClick=${() => confirm(`Take this over from ${p.owner}?`) && post('owner', { mine: true, take_over: true }, 'It is yours')}>Take over</button>` : html`<button class="btn main" onClick=${() => post('owner', { mine: true }, 'It is yours')}>I will handle it</button>`}<a class="btn" href=${href(`contacts/person/${id}`)}>See contact</a><//>
    ${p.why.length > 0 && html`<p class="soft">Score ${p.score}: ${p.why.join(', ')}.</p>`}
    <ul class="list" style="margin-bottom:20px">${items.map(x => html`<li style="align-items:flex-start"><div><b>${x.kind === 'out' ? company.name : person(p)}</b> <small>${x.channel === 'form' ? 'on the website form' : `by ${CH[x.channel]}`} · ${when(x.at)}</small>${x.subject && html`<br /><small>${x.subject}</small>`}<p class="msg">${x.body}</p>${x.error && html`<small style="color:var(--bad)">${x.error}</small>`}</div>${x.link && html`<a class="btn" href=${x.link} target="_blank" rel="noopener noreferrer">Open in Outlook</a>`}</li>`)}${!items.length && html`<li><div class="soft">No messages yet.</div></li>`}</ul>
    ${blocked ? html`<div class="note warn">${blocked}</div>` : html`<form onSubmit=${submit(send)}>${!threaded && html`<${F} l="Subject"><${In} v=${subj} on=${setSubj} required /><//>`}<${F} l="Your answer" hint="Goes from the ${company.name} Microsoft mailbox${threaded ? ', in the same conversation' : ''}."><${Area} v=${b} on=${setB} required /><//><div class="df"><button class="btn main" disabled=${busy}>${busy ? 'Sending…' : 'Send answer'}</button></div></form>`}
    <h2 style="margin-top:20px">${waiting ? 'Done with this one?' : 'Next step'}</h2><div class="row">${waiting && html`<button class="btn" onClick=${() => done({ outcome: 'done' }, 'Marked as answered')}>Answered</button>`}<button class="btn" onClick=${() => done({ outcome: 'meeting' }, 'Meeting booked')}>Meeting booked</button><button class="btn" onClick=${() => done({ outcome: 'lost' }, 'Marked as not now')}>Not now</button>
      ${[[1, 'tomorrow'], [3, 'in 3 days'], [7, 'in a week'], [30, 'in a month']].map(([days, l]) => html`<button class="btn plain" onClick=${() => done({ outcome: 'later', days }, `You will see it in To do ${l}`)}>Remind us ${l}</button>`)}</div>`;
}

/* ---------- to do ---------- */
function Todo() {
  const g = useGet('/tasks'), [add, setAdd] = useState(false), [t, setT] = useState('');
  if (!g.data) return html`<${Wait} g=${g} />`;
  return html`<${Top} t="To do" sub="Replies and new leads come first. When you mark someone as replied, met or not now, their campaigns stop by themselves."><button class="btn" onClick=${() => setAdd(true)}>Add a task</button><//>
    ${add && html`<${Dialog} t="Add a task" close=${() => setAdd(false)}><form onSubmit=${submit(() => act(() => co('/tasks', 'POST', { title: t }), 'Added').then(r => { if (r) { setAdd(false); setT(''); g.reload(); } }))}><${F} l="What needs doing?"><${In} v=${t} on=${setT} required autofocus /><//><div class="df"><button class="btn main">Add task</button></div></form><//>`}
    ${g.data.length ? html`<ul class="list">${g.data.map(x => html`<${Task} key=${x.id} t=${x} done=${g.reload} />`)}</ul>` : html`<${Empty} t="All done"><p>Replies, new leads, calls and LinkedIn messages from your campaigns land here.</p><//>`}`;
}
function Task({ t, done }) {
  const [o, setO] = useState(false), [note, setNote] = useState('');
  const fin = outcome => act(() => co(`/tasks/${t.id}/done`, 'POST', { outcome, note }), outcome === 'no_answer' ? 'Moved to two days from now' : 'Done').then(r => r && done());
  const late = new Date(t.due_at) > new Date();
  return html`<li style="align-items:flex-start;flex-wrap:wrap"><div style="flex:1 1 320px"><a class="t" href="#" onClick=${e => { e.preventDefault(); setO(!o); }} aria-expanded=${o}>${t.title}</a><br /><small>${[t.job_title, t.organisation, t.campaign, late && `due ${when(t.due_at)}`].filter(Boolean).join(' · ')}</small>
      ${o && html`<div style="margin-top:10px">${t.body && html`<p class="msg">${t.body}</p>`}<div class="row" style="margin-block:10px">${t.phone && html`<a class="btn" href="tel:${t.phone}">Call ${t.phone}</a>`}${t.email && html`<a class="btn" href="mailto:${t.email}">Email</a>`}${t.linkedin_url && html`<a class="btn" href=${t.linkedin_url} target="_blank" rel="noopener noreferrer">Open LinkedIn</a>`}${t.body && html`<button class="btn" onClick=${() => navigator.clipboard.writeText(t.body).then(() => toast('Copied'))}>Copy text</button>`}${t.contact_id && html`<a class="btn plain" href=${href(`contacts/person/${t.contact_id}`)}>See contact</a>`}</div>
        <${F} l="Note (optional)"><${In} v=${note} on=${setNote} /><//><div class="row"><button class="btn main" onClick=${() => fin('done')}>Done</button>${t.contact_id && html`<button class="btn" onClick=${() => fin('meeting')}>Meeting booked</button>${t.kind !== 'reply' && html`<button class="btn" onClick=${() => fin('replied')}>They replied</button>`}${t.kind === 'call' && html`<button class="btn" onClick=${() => fin('no_answer')}>No answer</button>`}<button class="btn" onClick=${() => fin('lost')}>Not now</button>`}</div></div>`}</div>
    ${['reply', 'lead'].includes(t.kind) && t.contact_id && html`<${Heat} s=${t} /><a class="btn" href=${href(`inbox/${t.contact_id}`)}>Answer</a>`}<${Tag} v=${t.kind === 'reply' || t.kind === 'lead' ? 'good' : ''}>${{ reply: 'Reply', lead: 'New lead', call: 'Call', linkedin: 'LinkedIn', other: 'Task' }[t.kind]}<//></li>`;
}

/* ---------- contacts ---------- */
const ContactTabs = ({ at }) => html`<${Tabs} at=${at} o=${[['contacts', 'People'], ['contacts/find', 'Find new people'], ['contacts/audiences', 'Audiences']]} />`;
function Contacts({ sub, id }) {
  if (sub === 'audiences') return html`<${Audiences} />`;
  if (sub === 'find') return html`<${Find} />`;
  if (sub === 'person') return html`<${Person} id=${id} />`;
  return html`<${People} audience=${sub === 'in' ? id : ''} />`;
}
function People({ audience }) {
  const [f, set, setF] = useForm({ search: '', relationship: '', stage: '', audience, page: 0 }), [q, setQ] = useState(''), [dlg, setDlg] = useState();
  useEffect(() => { const t = setTimeout(() => setF(x => x.search === q ? x : { ...x, search: q, page: 0 }), 250); return () => clearTimeout(t); }, [q]);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const g = useGet(`/contacts${qs ? `?${qs}` : ''}`), a = useGet('/audiences');
  const filt = k => v => setF(x => ({ ...x, [k]: v, page: 0 }));
  const sync = () => act(() => co('/hubspot/sync', 'POST'), r => `${r.added} added, ${r.updated} updated${r.skipped ? `, ${r.skipped} without an email or phone` : ''}${r.more ? '. Press again for more.' : ''}`).then(r => r && g.reload());
  return html`<${Top} t="Contacts"><button class="btn" onClick=${sync}>Sync HubSpot</button><button class="btn" onClick=${() => setDlg('import')}>Import a file</button><button class="btn main" onClick=${() => setDlg('add')}>Add contact</button><//><${ContactTabs} at="contacts" />
    <div class="row" style="margin-bottom:14px"><input class="in s" style="flex:1 1 200px" type="search" placeholder="Search name, company, role or city" aria-label="Search contacts" value=${q} onInput=${e => setQ(e.target.value)} />
      <${Sel} s v=${f.audience} on=${filt('audience')} aria-label="Audience" o=${[['', 'Every audience'], ...(a.data?.rows || []).map(x => [x.id, x.name])]} /><${Sel} s v=${f.relationship} on=${filt('relationship')} aria-label="Relationship" o=${[['', 'Everyone'], ...Object.entries(REL)]} /><${Sel} s v=${f.stage} on=${filt('stage')} aria-label="Stage" o=${[['', 'Every stage'], ...Object.entries(STAGE)]} /></div>
    ${!g.data ? html`<${Wait} g=${g} />` : !g.data.rows.length ? html`<${Empty} t=${qs ? 'Nobody matches' : `No contacts in ${company.name} yet`}><p>${qs ? 'Try fewer filters.' : 'Find new people, import a CSV file or sync HubSpot. Contacts you add here are visible in this company only.'}</p><//>` :
    html`<p class="soft">${plural(g.data.total, 'person', 'people')}</p><div class="wrap"><table><thead><tr><th>Name</th><th>Company</th><th class="hide">Type</th><th>Stage</th><th class="hide">Email</th><th class="hide">Last activity</th></tr></thead><tbody>${g.data.rows.map(c => html`<tr class="go" onClick=${() => go(`contacts/person/${c.id}`)}><td><a class="t" style="font-weight:600;color:inherit" href=${href(`contacts/person/${c.id}`)} onClick=${e => e.stopPropagation()}>${person(c)}</a><br /><small>${c.job_title}</small></td><td>${c.organisation}<br /><small>${[c.city, c.fleet_size && plural(c.fleet_size, 'vehicle')].filter(Boolean).join(' · ')}</small></td><td class="hide">${REL[c.relationship]}</td><td><${Tag} v=${c.stage}>${STAGE[c.stage]}<//></td><td class="hide">${c.opted_out ? html`<${Tag} v="bad" ><span style="color:var(--bad)">Opted out</span><//>` : c.email || html`<span class="soft">None</span>`}</td><td class="hide">${when(c.last_activity_at) || '–'}</td></tr>`)}</tbody></table></div>
    ${g.data.total > 50 && html`<div class="row" style="margin-top:14px"><button class="btn" disabled=${!f.page} onClick=${() => set('page')(f.page - 1)}>Previous</button><span>Page ${f.page + 1} of ${Math.ceil(g.data.total / 50)}</span><button class="btn" disabled=${(f.page + 1) * 50 >= g.data.total} onClick=${() => set('page')(f.page + 1)}>Next</button></div>`}`}
    ${dlg === 'add' && html`<${Dialog} t="Add a contact to ${company.name}" close=${() => setDlg()}><${ContactForm} save=${d => act(() => co('/contacts', 'POST', d), 'Added').then(r => { if (r) { setDlg(); g.reload(); } })} /><//>`}
    ${dlg === 'import' && html`<${Importer} close=${() => { setDlg(); g.reload(); }} />`}`;
}
const BLANK = { first_name: '', last_name: '', email: '', phone: '', organisation: '', job_title: '', industry: '', fleet_size: null, city: '', country: 'India', linkedin_url: '', relationship: 'prospect', stage: 'new', email_consent: 'none', whatsapp_consent: false, notes: '' };
function ContactForm({ c = BLANK, save }) {
  const [f, set] = useForm(Object.fromEntries(Object.keys(BLANK).map(k => [k, c[k]])));
  const T = (k, l, p = {}) => html`<${F} l=${l}><${In} v=${f[k]} on=${set(k)} ...${p} /><//>`;
  return html`<form onSubmit=${submit(() => save({ ...f, email: f.email || null, phone: f.phone || null, fleet_size: f.fleet_size === '' || f.fleet_size == null ? null : Number(f.fleet_size) }))}><div class="two">${T('first_name', 'First name')}${T('last_name', 'Last name')}${T('email', 'Email', { type: 'email' })}${T('phone', 'Phone', { type: 'tel' })}${T('organisation', 'Company')}${T('job_title', 'Role')}${T('industry', 'Industry')}${T('fleet_size', 'Number of vehicles', { type: 'number', min: 0 })}${T('city', 'City')}${T('country', 'Country')}
    <${F} l="Type"><${Sel} v=${f.relationship} on=${set('relationship')} o=${REL} /><//><${F} l="Stage"><${Sel} v=${f.stage} on=${set('stage')} o=${STAGE} /><//></div>${T('linkedin_url', 'LinkedIn link', { type: 'url' })}
    <${F} l="Email permission" hint="People not asked yet are emailed from the outreach mailbox, a few a day."><${Sel} v=${f.email_consent} on=${set('email_consent')} o=${CONSENT} /><//><${Tick} v=${f.whatsapp_consent} on=${set('whatsapp_consent')}>They agreed to WhatsApp messages from ${company.name}<//><${F} l="Notes"><${Area} v=${f.notes} on=${set('notes')} rows="3" /><//><div class="df"><button class="btn main">Save contact</button></div></form>`;
}
function Person({ id }) {
  const g = useGet(`/contacts/${id}`), [edit, setEdit] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [ref, setRef] = useState(false);
  useEffect(() => { if (!g.data?.phone_waiting) return; const t = setTimeout(g.reload, 20000); return () => clearTimeout(t); }, [g.data]);
  const look = async what => { setBusy(true); const r = await act(() => co(`/contacts/${id}/find`, 'POST', { what }), r => r.message); setBusy(false); if (r) g.reload(); };
  if (!g.data) return html`<${Wait} g=${g} />`;
  const { contact: c, history, opted_out, phone_waiting } = g.data, out = ch => opted_out.find(o => o.channel === ch);
  const patch = (d, m) => act(() => co(`/contacts/${id}`, 'PATCH', d), m).then(r => r && g.reload());
  const LABEL = { added: 'Added', note: 'Note', stage: 'Stage changed', form: 'Filled in the form', clicked: 'Opened a link', skipped: 'Step skipped', unsubscribed: 'Opted out', reply: 'Replied', done: 'Task done', practice: 'Practice message', sent: 'Sent', delivered: 'Delivered', bounced: 'Bounced', failed: 'Failed', unknown: 'Not confirmed', sending: 'Sending' };
  return html`<p><a href=${href('contacts')}>All contacts</a></p><${Top} t=${person(c)} sub=${[c.job_title, c.organisation, c.city].filter(Boolean).join(', ')}><${Sel} s v=${c.stage} on=${v => patch({ stage: v }, `Moved to ${STAGE[v]}`)} o=${STAGE} aria-label="Stage" /><button class="btn" onClick=${() => setRef(true)}>Add a referral</button><button class="btn" onClick=${() => setEdit(true)}>Edit</button><//>
    <div class="cols"><section><h2>History</h2><form class="row" style="margin-bottom:12px" onSubmit=${submit(() => act(() => co(`/contacts/${id}/note`, 'POST', { note }), 'Note saved').then(r => { if (r) { setNote(''); g.reload(); } }))}><input class="in s" style="flex:1" value=${note} onInput=${e => setNote(e.target.value)} placeholder="Add a note" aria-label="Note" required /><button class="btn">Save note</button></form>
      ${history.length ? html`<ul class="list">${history.map(h => html`<li style="align-items:flex-start"><div><b>${LABEL[h.kind] || h.kind}</b> <small>${[CH[h.channel], h.campaign, when(h.at)].filter(Boolean).join(' · ')}</small>${h.title && html`<br />${h.title}`}${h.detail && html`<details open=${h.kind === 'reply' || h.kind === 'note' || h.kind === 'form'}><summary class="soft">${h.kind === 'reply' ? 'What they said' : 'Details'}</summary><p class="msg">${h.detail}</p></details>`}</div></li>`)}</ul>` : html`<p class="soft">Nothing yet.</p>`}</section>
    <section><h2>Details</h2><table><tbody>${[['Type', REL[c.relationship]], ['Email', c.email], ['Phone', c.phone], ['Industry', c.industry], ['Vehicles', c.fleet_size], ['Came from', c.source], ['Country', c.country], ['We may say who referred them', c.referrer], ['Email permission', out('email') ? `Opted out (${out('email').reason})` : CONSENT[c.email_consent]], ['WhatsApp', out('whatsapp') ? 'Opted out' : c.whatsapp_consent ? 'Agreed' : 'Not asked yet'], ['Notes', c.notes]].filter(r => r[1]).map(([l, v]) => html`<tr><td class="soft">${l}</td><td>${v}</td></tr>`)}</tbody></table>
      <div class="row" style="margin-top:14px">${!c.email && html`<button class="btn" disabled=${busy} onClick=${() => look('email')}>Find email</button>`}${!c.phone && (phone_waiting ? html`<span class="soft">Apollo is looking for a phone number…</span>` : html`<button class="btn" disabled=${busy} onClick=${() => confirm('Look for a phone number? It uses 1 EasyLeadz credit or up to 9 Apollo credits.') && look('phone')}>Find phone</button>`)}${c.email && !out('email') && html`<button class="btn" onClick=${() => act(() => co(`/contacts/${id}/opt-out`, 'POST', { channel: 'email' }), 'They will not be emailed again').then(r => r && g.reload())}>Stop emails</button>`}<button class="btn bad" onClick=${() => confirm(`Delete ${person(c)} and their history? Their address stays blocked, so they cannot be contacted by accident later.`) && act(() => co(`/contacts/${id}`, 'DELETE'), 'Deleted').then(r => r && go('contacts'))}>Delete</button></div></section></div>
    ${ref && html`<${Referral} from=${c} close=${() => setRef(false)} done=${r => { setRef(false); go(`contacts/person/${r.id}`); }} />`}
    ${edit && html`<${Dialog} t="Edit contact" close=${() => setEdit(false)}><${ContactForm} c=${c} save=${d => patch(d, 'Saved').then(() => setEdit(false))} /><//>`}`;
}
/* ---------- find new people ---------- */
const SIZES = { '1,10': '1 to 10', '11,20': '11 to 20', '21,50': '21 to 50', '51,200': '51 to 200', '201,500': '201 to 500', '501,1000': '501 to 1,000', '1001,5000': '1,001 to 5,000', '5001,10000': '5,001 to 10,000', '10001,1000000': 'Over 10,000' };
function Find() {
  const g = useGet('/find'), [how, setHow] = useState('role'), [t, setT] = useState(), [done, setDone] = useState();
  if (!g.data) return html`<${Top} t="Contacts" /><${ContactTabs} at="contacts/find" /><${Wait} g=${g} />`;
  const { targets, sources, regions, need_phone } = g.data, HOW = { role: 'By role', company: 'By company', linkedin: 'LinkedIn', phone: 'Phone numbers', referral: 'Referrals' };
  const src = { role: 'apollo', company: 'hunter', linkedin: 'apollo', phone: 'easyleadz' }[how], s = sources[src], name = { apollo: 'Apollo', hunter: 'Hunter', easyleadz: 'EasyLeadz' }[src];
  const pick = x => { setT(x); setDone(); };
  const saved = r => { setDone(r); g.reload(); };
  const grouped = how !== 'phone' && how !== 'referral';
  return html`<${Top} t="Contacts" /><${ContactTabs} at="contacts/find" />
    <div class="row" style="margin-bottom:22px" role="group" aria-label="Where to look">${Object.entries(HOW).map(([k, l]) => html`<button class="btn ${how === k ? 'main' : ''}" aria-pressed=${how === k} onClick=${() => { setHow(k); setDone(); }}>${l}</button>`)}</div>
    ${grouped && html`<h2>Who are you looking for?</h2><div class="books" style="margin-bottom:22px">${targets.map(x => html`<button class="book" aria-pressed=${t?.key === x.key} style=${t?.key === x.key ? 'border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)' : ''} onClick=${() => pick(x)}><b>${x.name}</b><span>${x.why}</span></button>`)}</div>`}
    ${s?.connected && html`<p class="soft">${name}: ${num(s.used)} of ${num(s.limit)} ${src === 'easyleadz' ? 'numbers' : 'credits'} used this month for ${company.name}</p>`}
    ${(how === 'role' || how === 'company') && !s.connected && html`<div class="note warn"><b>Connect ${name} to search ${how === 'role' ? 'by role' : 'by company'}.</b> <a href=${href('settings/connections')}>Add the key in Settings</a>. Until then, use LinkedIn or Referrals above.</div>`}
    ${done && html`<${Saved} r=${done} />`}
    ${how === 'role' ? html`<${ByRole} key=${t?.key || 'own'} t=${t} on=${s.connected} saved=${saved} regions=${regions} />` : how === 'company' ? html`<${ByCompany} key=${t?.key || 'own'} t=${t} on=${s.connected} saved=${saved} spent=${g.reload} />`
      : how === 'linkedin' ? html`<${ByLinkedIn} key=${t?.key || 'own'} t=${t} on=${s.connected} saved=${saved} />` : how === 'phone' ? html`<${Phones} n=${need_phone} on=${s.connected} done=${g.reload} />` : html`<${Referrals} saved=${saved} />`}`;
}
function Saved({ r }) {
  const start = x => act(() => co('/campaigns', 'POST', { ...(x.playbook && { playbook: x.playbook }), audience_id: x.audience_id })).then(k => k && go(`campaigns/${k.id}`));
  return html`<div class="note ${r.stopped ? 'warn' : 'good'}"><b>${plural(r.added, 'person', 'people')} added${r.already ? `, ${num(r.already)} already here` : ''}.</b>${r.no_email > 0 && html`<br />${plural(r.no_email, 'person has', 'people have')} no confirmed email, so they will not be emailed.`}${r.nothing > 0 && html`<br />${plural(r.nothing, 'person', 'people')} had no contact details and ${r.nothing === 1 ? 'was' : 'were'} not saved.`}${r.stopped && html`<br />Stopped early: ${r.stopped}`}
    ${r.groups?.map(x => html`<div class="row" style="margin-top:10px"><span style="flex:1 1 200px">${x.name}</span><button class="btn main" onClick=${() => start(x)}>Draft a campaign</button><a class="btn" href=${href(`contacts/in/${x.audience_id}`)}>See them</a></div>`)}</div>`;
}
const zero = () => ({ added: 0, already: 0, no_email: 0, nothing: 0, stopped: null, groups: [] });
/** Adds up the answers of several small requests. */
const addUp = (sum, x) => { for (const k of ['added', 'already', 'no_email', 'nothing']) sum[k] += x[k]; sum.stopped = x.stopped; for (const n of x.groups) { const old = sum.groups.find(o => o.audience_id === n.audience_id); old ? old.people += n.people : sum.groups.push(n); } return sum; };
function ByLinkedIn({ t, on, saved }) {
  const [v, setV] = useState(''), [busy, setBusy] = useState(''), roles = (t?.titles || []).map(x => `"${x}"`).join(' OR '), links = [...new Set(v.split(/[\s,;]+/).filter(Boolean))];
  const add = async () => { let sum = zero(), at = 0; for (; at < links.length && !sum.stopped; at += 5) { setBusy(`Adding ${Math.min(at + 5, links.length)} of ${links.length}…`); const x = await act(() => co('/find/linkedin', 'POST', { links: links.slice(at, at + 5), group: t?.key || '' })); if (!x) break; addUp(sum, x); }
    setBusy(''); if (at || sum.added) { if (at >= links.length && !sum.stopped) setV(''); if (sum.added || sum.already || sum.nothing || sum.stopped) saved(sum); } };
  return html`<div style="max-width:860px"><p>LinkedIn does not let tools like this one connect, so you find the people there and paste their profile links here.</p>
    <h3>1. Search in LinkedIn</h3>${roles ? html`<p class="msg">${roles}</p><div class="row" style="margin:10px 0 20px"><button class="btn" onClick=${() => navigator.clipboard.writeText(roles).then(() => toast('Copied'))}>Copy the roles</button><a class="btn" href="https://www.linkedin.com/sales/search/people" target="_blank" rel="noopener noreferrer">Open Sales Navigator</a><a class="btn" href="https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(roles)}" target="_blank" rel="noopener noreferrer">Open normal LinkedIn</a></div>` : html`<p class="soft">Pick a group above to get its roles.</p>`}
    <h3>2. Paste their profile links</h3><form onSubmit=${submit(add)}><${F} l="Profile links" hint="Like linkedin.com/in/name, one on each line. In Sales Navigator, choose Copy LinkedIn.com URL in the person's menu."><${Area} v=${v} on=${setV} rows="5" required /><//>
      <div class="row"><button class="btn main" disabled=${!links.length || !!busy}>${busy || (links.length ? `Add ${plural(links.length, 'person', 'people')}${on ? `, up to ${plural(links.length, 'credit')}` : ''}` : 'Add people')}</button><span class="soft">${on ? 'Apollo fills in the name, role, company and email.' : 'Connect Apollo and it fills in the role, company and email too.'}</span></div></form></div>`;
}
const csvCell = v => { const x = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(x) ? `'${x}` : x).replace(/"/g, '""')}"`; };
function Phones({ n, on, done }) {
  const [imp, setImp] = useState(false);
  const get = () => act(() => co('/find/phones')).then(rows => { if (!rows) return; const H = [['first_name', 'First Name'], ['last_name', 'Last Name'], ['job_title', 'Role'], ['organisation', 'Company'], ['email', 'Email'], ['linkedin_url', 'LinkedIn URL']];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\uFEFF' + [H.map(h => h[1]), ...rows.map(r => H.map(([k]) => r[k]))].map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = `${company.slug}-numbers-needed.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });
  return html`<div style="max-width:860px"><h2>${plural(n, 'contact')} with a LinkedIn link and no phone number</h2>
    ${on ? html`<p>EasyLeadz is connected. Open a contact and press Find phone, or do many at once with a file.</p>` : html`<p>EasyLeadz has mobile numbers for people in India. Its direct connection comes only with its larger yearly plan, so on a smaller plan use a file.</p>`}
    <ol><li style="margin-bottom:12px">Download the people who need a number. <div style="margin-top:6px"><button class="btn" disabled=${!n} onClick=${get}>Download the list</button></div></li><li style="margin-bottom:12px">Look them up in <a href="https://www.easyleadz.com" target="_blank" rel="noopener noreferrer">EasyLeadz</a>, and save the result as CSV. Keep the LinkedIn column.</li><li>Bring the file back. Each number goes to the right person by the LinkedIn link. <div style="margin-top:6px"><button class="btn main" onClick=${() => setImp(true)}>Import the numbers</button></div></li></ol>
    <p class="soft">Numbers found this way are for calls. WhatsApp stays off until the person agrees.</p>${imp && html`<${Importer} source="EasyLeadz" close=${() => { setImp(false); done(); }} />`}</div>`;
}
function Referrals({ saved }) {
  const [page, setPage] = useState(0), g = useGet(`/contacts?relationship=customer${page ? `&page=${page}` : ''}`), [who, setWho] = useState();
  const ask = () => act(() => co('/campaigns', 'POST', { playbook: 'ask-referral' })).then(k => k && go(`campaigns/${k.id}`));
  if (!g.data) return html`<${Wait} g=${g} />`;
  return html`<div style="max-width:860px"><p>Ask happy customers who else you should meet, then add each name here. The matching campaign can say who suggested them, if the customer agreed.</p>${company.slug !== 'rlogistics' && html`<button class="btn main" onClick=${ask}>Draft an email asking customers</button>`}
    <h2 style="margin-top:22px">Your customers</h2>${g.data.rows.length ? html`<ul class="list">${g.data.rows.map(c => html`<li><div><a class="t" href=${href(`contacts/person/${c.id}`)}>${person(c)}</a><br /><small>${[c.job_title, c.organisation].filter(Boolean).join(', ')}</small></div><button class="btn" onClick=${() => setWho(c)}>Add a referral</button></li>`)}</ul>${g.data.total > 50 && html`<div class="row" style="margin-top:14px"><button class="btn" disabled=${!page} onClick=${() => setPage(page - 1)}>Previous</button><button class="btn" disabled=${(page + 1) * 50 >= g.data.total} onClick=${() => setPage(page + 1)}>Next</button></div>`}` : html`<p class="soft">No customers here yet. Import them first, with the type Customer.</p>`}
    ${who && html`<${Referral} from=${who} close=${() => setWho()} done=${r => { setWho(); saved(r); }} />`}</div>`;
}
function Referral({ from, close, done }) {
  const [f, set] = useForm({ first_name: '', last_name: '', email: '', phone: '', organisation: '', job_title: '', country: '', linkedin_url: '', use_name: false });
  const T = (k, l, p = {}) => html`<${F} l=${l}><${In} v=${f[k]} on=${set(k)} ...${p} /><//>`;
  return html`<${Dialog} t="Someone ${person(from)} told us about" close=${close}><form onSubmit=${submit(() => act(() => co(`/contacts/${from.id}/referral`, 'POST', f), 'Added').then(r => r && done(r)))}><div class="two">${T('first_name', 'First name', { required: true })}${T('last_name', 'Last name')}${T('email', 'Email', { type: 'email' })}${T('phone', 'Phone', { type: 'tel' })}${T('organisation', 'Company')}${T('job_title', 'Role')}${T('country', 'Country')}${T('linkedin_url', 'LinkedIn link')}</div>
    <${Tick} v=${f.use_name} on=${set('use_name')}>${person(from)} agreed that we mention their name<//><div class="df"><button class="btn main">Add referral</button></div></form><//>`;
}
const usePicks = () => { const [p, setP] = useState(new Set()); return [p, k => setP(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; }), setP]; };
function ByRole({ t, on, saved, regions }) {
  const [f, set] = useForm({ titles: csvList(t?.titles), industries: t?.industries || [], region: '', locations: '', sizes: t?.sizes || [], domains: '', verified: true });
  const [r, setR] = useState(), [page, setPage] = useState(1), [busy, setBusy] = useState(''), [picks, flip, setPicks] = usePicks();
  const search = async n => { setBusy('search'); const x = await act(() => co('/find/people', 'POST', { titles: toList(f.titles), industries: f.industries, locations: f.region === 'own' ? f.locations.split(';').map(x => x.trim()).filter(Boolean) : f.region === 'India' ? ['India'] : regions[f.region] || [], sizes: f.sizes, domains: f.domains.split(/[\s,;]+/).filter(Boolean), verified: f.verified, page: n })); setBusy(''); if (x) { setR(x); setPage(n); setPicks(new Set()); } };
  const save = async () => { const ids = [...picks], sum = zero();
    for (let i = 0; i < ids.length && !sum.stopped; i += 5) { setBusy(`Adding ${Math.min(i + 5, ids.length)} of ${ids.length}…`); const x = await act(() => co('/find/people/save', 'POST', { ids: ids.slice(i, i + 5), group: t?.key || '' })); if (!x) { sum.stopped = 'the connection was lost.'; break; } addUp(sum, x); }
    setBusy(''); setPicks(new Set()); setR(x => ({ ...x, people: x.people.map(p => ids.includes(p.id) ? { ...p, saved: !sum.stopped || p.saved } : p) })); saved(sum); };
  const open = r?.people.filter(p => !p.saved) || [], size = (k, v) => set('sizes')(v ? [...f.sizes, k] : f.sizes.filter(x => x !== k));
  return html`<form onSubmit=${submit(() => search(1))} style="max-width:860px"><${F} l="Roles" hint="Separate with commas. Similar titles are included."><${In} v=${f.titles} on=${set('titles')} /><//>
      <div class="two"><div><${F} l="Where the company is"><${Sel} v=${f.region} on=${set('region')} o=${[['', 'Anywhere in the world'], ['India', 'India'], ...Object.keys(regions).map(r => [r, r]), ['own', 'Choose places…']]} /><//>${f.region === 'own' && html`<${F} l="Places" hint="Separate with semicolons, like Pune, India; Germany"><${In} v=${f.locations} on=${set('locations')} required /><//>`}</div><${F} l="Only these companies (optional)" placeholder="example.com, example.org"><${In} v=${f.domains} on=${set('domains')} /><//></div>
      ${f.industries.length > 0 && html`<div style="margin-bottom:14px"><h3>Industries</h3><div class="row">${f.industries.map(x => html`<button type="button" class="btn" style="min-height:32px;padding:3px 10px" aria-label="Remove ${x}" onClick=${() => set('industries')(f.industries.filter(y => y !== x))}>${x} ×</button>`)}</div></div>`}
      <h3>Employees</h3><div class="row" style="margin-bottom:12px">${Object.entries(SIZES).map(([k, l]) => html`<label class="tick" style="margin:0 8px 0 0"><input type="checkbox" checked=${f.sizes.includes(k)} onChange=${e => size(k, e.target.checked)} /><span>${l}</span></label>`)}</div>
      <${Tick} v=${f.verified} on=${set('verified')}>Only people with a confirmed email<//>
      <div class="row"><button class="btn main" disabled=${!on || !!busy}>${busy === 'search' ? 'Searching…' : 'Search, free'}</button><span class="soft">Credits are used only when you add people, also in practice mode.</span></div></form>
    ${r && html`<section style="margin-top:24px"><h2>${r.total ? `${plural(r.total, 'person matches', 'people match')}` : 'Nobody matches'}</h2>${!r.people.length ? html`<p class="soft">Try fewer industries, more sizes, or a wider place.</p>` : html`
      <div class="row" style="margin-bottom:8px"><button class="btn" onClick=${() => setPicks(picks.size === open.length ? new Set() : new Set(open.map(p => p.id)))}>${picks.size && picks.size === open.length ? 'Untick all' : 'Tick all on this page'}</button><button class="btn main" disabled=${!picks.size || !!busy} onClick=${save}>${busy && busy !== 'search' ? busy : picks.size ? `Add ${plural(picks.size, 'person', 'people')}, up to ${plural(picks.size, 'credit')}` : 'Add people'}</button></div>
      <div class="wrap"><table><thead><tr><th></th><th>Name</th><th>Role</th><th>Company</th><th class="hide">Apollo has</th></tr></thead><tbody>${r.people.map(p => html`<tr><td>${p.saved ? html`<${Tag} v="good">Added<//>` : html`<input type="checkbox" style="width:19px;height:19px" aria-label="Pick ${p.first_name} at ${p.organisation}" checked=${picks.has(p.id)} onChange=${() => flip(p.id)} />`}</td><td>${p.first_name} ${p.last_name}</td><td>${p.title}</td><td>${p.organisation}</td><td class="hide">${[p.has_email && 'Email', p.has_phone && 'Phone'].filter(Boolean).join(', ') || '–'}</td></tr>`)}</tbody></table></div>
      ${r.total > 25 && html`<div class="row" style="margin-top:14px"><button class="btn" disabled=${page < 2 || !!busy} onClick=${() => search(page - 1)}>Previous</button><span>Page ${num(page)}</span><button class="btn" disabled=${page * 25 >= r.total || !!busy} onClick=${() => search(page + 1)}>Next</button></div>`}`}</section>`}`;
}
function ByCompany({ t, on, saved, spent }) {
  const [q, setQ] = useState(t?.companies || ''), [list, setList] = useState(), [dom, setDom] = useState(''), [r, setR] = useState(), [page, setPage] = useState(0), [busy, setBusy] = useState(''), [picks, flip, setPicks] = usePicks();
  const find = async () => { setBusy('find'); const x = await act(() => co('/find/companies', 'POST', { query: q })); setBusy(''); if (x) { setList(x); setR(); } };
  const people = async (domain, n = 0) => { setBusy(domain); const x = await act(() => co('/find/company', 'POST', { domain, page: n })); setBusy(''); if (x) { setR(x); setPage(n); setPicks(new Set(x.people.filter(p => p.confirmed).map(p => p.email))); spent(); } };
  const save = async () => { setBusy('save'); const x = await act(() => co('/find/company/save', 'POST', { people: r.people.filter(p => picks.has(p.email)), group: t?.key || '' })); setBusy(''); if (x) { setR(); saved(x); } };
  return html`<div style="max-width:860px"><form onSubmit=${submit(find)}><${F} l="Describe the companies" hint="Hunter turns your words into a search. This is free. Add a country or city to narrow it."><${In} v=${q} on=${setQ} required /><//><button class="btn main" disabled=${!on || !!busy}>${busy === 'find' ? 'Searching…' : 'Find companies, free'}</button></form>
      <form class="row" style="margin:18px 0" onSubmit=${submit(() => people(dom))}><label>Or enter a web address <input class="in s" value=${dom} onInput=${e => setDom(e.target.value)} placeholder="example.com" required /></label><button class="btn" disabled=${!on || !!busy}>See people, 1 credit</button></form></div>
    ${r && html`<section><h2>${r.name}</h2>${!r.people.length ? html`<p class="soft">Hunter knows nobody at ${r.domain}.</p>` : html`<div class="wrap"><table><thead><tr><th></th><th>Name</th><th>Role</th><th>Email</th></tr></thead><tbody>${r.people.map(p => html`<tr><td><input type="checkbox" style="width:19px;height:19px" aria-label="Pick ${p.email}" checked=${picks.has(p.email)} onChange=${() => flip(p.email)} /></td><td>${[p.first_name, p.last_name].filter(Boolean).join(' ') || '–'}</td><td>${p.job_title || '–'}</td><td>${p.email} <${Tag} v=${p.confirmed ? 'good' : 'unknown'}>${p.confirmed ? 'Confirmed' : 'Not confirmed'}<//></td></tr>`)}</tbody></table></div>
      <div class="row" style="margin-top:12px"><button class="btn main" disabled=${!picks.size || !!busy} onClick=${save}>Add ${plural(picks.size, 'person', 'people')}</button>${(page + 1) * 10 < r.total && html`<button class="btn" disabled=${!!busy} onClick=${() => people(r.domain, page + 1)}>Next 10, 1 credit</button>`}<button class="btn plain" onClick=${() => setR()}>Back to companies</button></div>`}</section>`}
    ${list && !r && html`<section><h2>${list.length ? plural(list.length, 'company', 'companies') : 'No companies found'}</h2><ul class="list">${list.map(x => html`<li><div><b>${x.name}</b><br /><small>${x.domain} · ${plural(x.people, 'person', 'people')} known</small></div><button class="btn" disabled=${!!busy || !x.people} onClick=${() => people(x.domain)}>${busy === x.domain ? 'Looking…' : 'See people, 1 credit'}</button></li>`)}</ul></section>`}`;
}
function parseCsv(t) {
  const rows = []; let r = [], f = '', q = false; t = t.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/)[0], sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  for (let i = 0; i < t.length; i++) { const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true; else if (ch === sep) { r.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; r.push(f); f = ''; if (r.some(x => x.trim())) rows.push(r); r = []; } else f += ch; }
  r.push(f); if (r.some(x => x.trim())) rows.push(r); return rows;
}
const COLS = { '': 'Skip this column', email: 'Email', phone: 'Phone', first_name: 'First name', last_name: 'Last name', organisation: 'Company', job_title: 'Role', industry: 'Industry', fleet_size: 'Vehicles', city: 'City', country: 'Country', linkedin_url: 'LinkedIn link' };
const GUESS = [[/e-?mail/i, 'email'], [/linkedin/i, 'linkedin_url'], [/first.?name|^name$|contact.?name/i, 'first_name'], [/last.?name|surname/i, 'last_name'], [/phone|mobile|whatsapp/i, 'phone'], [/title|role|designation/i, 'job_title'], [/industry|sector/i, 'industry'], [/fleet|vehicles/i, 'fleet_size'], [/^city|location/i, 'city'], [/country/i, 'country'], [/company|organi[sz]ation|account/i, 'organisation']];
function Importer({ close, source = '' }) {
  const [rows, setRows] = useState(), [map, setMap] = useState([]), [f, set] = useForm({ relationship: 'prospect', email_consent: 'none', source }), [res, setRes] = useState();
  const pick = async e => { const x = e.target.files[0]; if (!x) return; const r = parseCsv(await x.text()); if (r.length < 2) return toast('That file has no rows. Save it as CSV and try again.', true); const used = new Set(); setMap(r[0].map(h => { const k = GUESS.find(([re, k]) => re.test(h.trim()) && !used.has(k))?.[1] || ''; used.add(k); return k; })); setRows(r); if (!f.source) set('source')(x.name.replace(/\.\w+$/, '').slice(0, 80)); };
  const send = async () => { const all = rows.slice(1).map(r => Object.fromEntries(map.map((k, i) => [k, (r[i] || '').trim()]).filter(([k]) => k))), sum = { added: 0, updated: 0, bad: [], bad_total: 0 };
    for (let i = 0; i < all.length; i += 1000) { const r = await act(() => co('/contacts/import', 'POST', { ...f, source: f.source || 'Import', rows: all.slice(i, i + 1000) })); if (!r) return; sum.added += r.added; sum.updated += r.updated; sum.bad_total += r.bad_total; sum.bad.push(...r.bad.map(b => ({ ...b, row: b.row + i }))); } setRes(sum); };
  return html`<${Dialog} t="Import contacts into ${company.name}" close=${close} wide>${res ? html`<div class="note good"><b>${plural(res.added, 'contact')} added, ${num(res.updated)} already here.</b></div>${res.bad_total > 0 && html`<div class="note warn">${plural(res.bad_total, 'row')} skipped:<ul>${res.bad.slice(0, 12).map(b => html`<li>Row ${b.row}: ${b.why}</li>`)}</ul></div>`}<div class="df"><button class="btn main" onClick=${close}>Finish</button></div>` : html`
    <${F} l="CSV file" hint="Exports from Excel, HubSpot, Apollo and Sales Navigator tools all work."><input class="in" type="file" accept=".csv,text/csv" onChange=${pick} /><//>
    ${rows && html`<div class="wrap"><table><thead><tr><th>Your column</th><th>Example</th><th>Save as</th></tr></thead><tbody>${rows[0].map((h, i) => html`<tr><td>${h}</td><td class="soft">${(rows[1][i] || '').slice(0, 40)}</td><td><${Sel} s v=${map[i]} on=${v => setMap(m => m.map((x, j) => j === i ? v : x))} o=${COLS} aria-label="Save ${h} as" /></td></tr>`)}</tbody></table></div>
    <div class="two" style="margin-top:16px"><${F} l="These people are"><${Sel} v=${f.relationship} on=${v => { set('relationship')(v); set('email_consent')(v === 'customer' ? 'customer' : 'none'); }} o=${{ customer: 'Customers', prospect: 'Prospects', partner: 'Partners' }} /><//><${F} l="Email permission"><${Sel} v=${f.email_consent} on=${set('email_consent')} o=${CONSENT} /><//></div><${F} l="Where the list came from"><${In} v=${f.source} on=${set('source')} /><//>
    <div class="df"><button class="btn main" onClick=${send} disabled=${!map.some(k => ['email', 'phone', 'linkedin_url'].includes(k))}>Import ${plural(rows.length - 1, 'row')}</button></div>`}`}<//>`;
}
const csvList = a => (a || []).join(', '), toList = s => s.split(',').map(x => x.trim()).filter(Boolean);
function Audiences() {
  const g = useGet('/audiences'), [e, setE] = useState();
  if (!g.data) return html`<${Top} t="Contacts" /><${ContactTabs} at="contacts/audiences" /><${Wait} g=${g} />`;
  return html`<${Top} t="Contacts"><button class="btn main" onClick=${() => setE({ name: '', description: '', rules: { relationship: ['prospect'] } })}>New audience</button><//><${ContactTabs} at="contacts/audiences" />
    <p class="soft">An audience is a saved filter. People join it by themselves when their details match.</p><ul class="list">${g.data.rows.map(a => html`<li><div><a class="t" href=${href(`contacts/in/${a.id}`)}>${a.name}</a><br /><small>${a.description}</small></div><b>${num(a.count)}</b><button class="btn" onClick=${() => setE(a)}>Edit</button></li>`)}</ul>
    ${e && html`<${AudienceForm} a=${e} opt=${g.data.options} close=${() => { setE(); g.reload(); }} />`}`;
}
function AudienceForm({ a, opt, close }) {
  const [f, set] = useForm(a), r = f.rules, rule = (k, v) => set('rules')(Object.fromEntries(Object.entries({ ...r, [k]: v }).filter(([, x]) => Array.isArray(x) ? x.length : Number.isFinite(x))));
  const [title, setTitle] = useState(csvList(r.title_has)), [ind, setInd] = useState(csvList(r.industry));
  const Many = ({ k, o }) => html`<div class="row">${Object.entries(o).map(([v, l]) => html`<label class="tick" style="margin:0 8px 0 0"><input type="checkbox" checked=${r[k]?.includes(v)} onChange=${e => rule(k, e.target.checked ? [...(r[k] || []), v] : r[k].filter(x => x !== v))} /><span>${l}</span></label>`)}</div>`;
  const n = v => v === '' ? undefined : Number(v);
  return html`<${Dialog} t=${a.id ? 'Edit audience' : 'New audience'} close=${close}><form onSubmit=${submit(() => act(() => co(`/audiences${a.id ? `/${a.id}` : ''}`, a.id ? 'PUT' : 'POST', { name: f.name, description: f.description, rules: r }), 'Saved').then(x => x && close()))}>
    <${F} l="Name"><${In} v=${f.name} on=${set('name')} required /><//><${F} l="Description"><${In} v=${f.description} on=${set('description')} /><//><h3>Type</h3><${Many} k="relationship" o=${REL} /><h3 style="margin-top:14px">Stage (none ticked means every stage)</h3><${Many} k="stage" o=${STAGE} />
    <div style="height:14px"></div><${F} l="Role contains any of" hint="Separate with commas"><${In} v=${title} on=${v => { setTitle(v); rule('title_has', toList(v)); }} placeholder="quality, warranty" /><//><${F} l="Industry is any of" hint=${opt?.industry?.length ? `In your contacts: ${opt.industry.slice(0, 12).join(', ')}` : 'Separate with commas'}><${In} v=${ind} on=${v => { setInd(v); rule('industry', toList(v)); }} /><//>
    <div class="two"><${F} l="At least this many vehicles"><${In} type="number" min="0" v=${r.fleet_min} on=${v => rule('fleet_min', n(v))} /><//><${F} l="At most this many vehicles"><${In} type="number" min="0" v=${r.fleet_max} on=${v => rule('fleet_max', n(v))} /><//><${F} l="Quiet for this many days"><${In} type="number" min="1" v=${r.quiet_days} on=${v => rule('quiet_days', n(v))} /><//></div>
    <div class="df">${a.id && html`<button type="button" class="btn bad" onClick=${() => act(() => co(`/audiences/${a.id}`, 'DELETE'), 'Deleted').then(x => x && close())}>Delete</button>`}<button class="btn main">Save audience</button></div></form><//>`;
}

/* ---------- campaigns ---------- */
function Campaigns({ sub }) { return sub === 'new' ? html`<${Playbooks} />` : sub ? html`<${Campaign} id=${sub} key=${sub} />` : html`<${CampaignList} />`; }
const statusOf = k => k.mode === 'practice' && k.status !== 'draft' ? ['practice', 'Practised'] : [k.status, { draft: 'Draft', running: 'Running', paused: 'Paused', finished: 'Finished' }[k.status]];
function CampaignList() {
  const g = useGet('/campaigns'); if (!g.data) return html`<${Wait} g=${g} />`;
  return html`<${Top} t="Campaigns"><a class="btn main" href=${href('campaigns/new')}>New campaign</a><//>${g.data.length ? html`<div class="wrap"><table><thead><tr><th>Campaign</th><th>Status</th><th class="n">People</th><th class="n hide">Sent</th><th class="n hide">Clicked</th><th class="n">Replied</th></tr></thead><tbody>${g.data.map(k => { const [v, l] = statusOf(k); return html`<tr class="go" onClick=${() => go(`campaigns/${k.id}`)}><td><a style="font-weight:600;color:inherit" href=${href(`campaigns/${k.id}`)} onClick=${e => e.stopPropagation()}>${k.name}</a><br /><small>${k.trigger === 'form' ? 'When someone fills in your form' : k.audience || 'No audience yet'}</small></td><td><${Tag} v=${v}>${l}<//></td><td class="n">${num(k.people)}</td><td class="n hide">${num(k.sent)}</td><td class="n hide">${num(k.clicked)}</td><td class="n">${num(k.replied)}</td></tr>`; })}</tbody></table></div>` : html`<${Empty} t="No campaigns yet"><p>Start from a playbook written for ${company.name}. You can change every word before anything goes out.</p><a class="btn main" href=${href('campaigns/new')}>See the playbooks</a><//>`}`;
}
const Flow = ({ steps }) => html`<span class="flow">${steps.map(s => html`<span class="tag">${CH[s.channel]}</span>`)}</span>`;
function Playbooks() {
  const g = useGet('/playbooks'); if (!g.data) return html`<${Wait} g=${g} />`;
  const make = d => act(() => co('/campaigns', 'POST', d)).then(r => r && go(`campaigns/${r.id}`));
  return html`<p><a href=${href('campaigns')}>All campaigns</a></p><${Top} t="Pick a playbook" sub="Each one comes with an audience, timing and messages written for ${company.name}. You get a draft, and nothing is sent."><button class="btn" onClick=${() => make({})}>Start from blank</button><//>
    <div class="books">${g.data.map(p => html`<button class="book" onClick=${() => make({ playbook: p.key })}><b>${p.name}</b><span>${p.why}</span><small>Goal: ${p.goal}</small><${Flow} steps=${p.steps} /></button>`)}</div>`;
}
const fillIn = (t, s) => t.replace(/\{\{\s*(\w+)\s*(?:\|([^}]*))?\}\}/g, (_, k, d) => s?.[k] || d || '');
function Campaign({ id }) {
  const g = useGet(`/campaigns/${id}`), a = useGet('/audiences'), [f, set, setF] = useForm(null), [dirty, setDirty] = useState(false), [writer, setWriter] = useState();
  useEffect(() => { if (g.data) { setF({ name: g.data.name, goal: g.data.goal, audience_id: g.data.audience_id, trigger: g.data.trigger, steps: g.data.step_list.map(({ channel, delay_days, subject, body, wa_template }) => ({ channel, delay_days, subject, body, wa_template })) }); setDirty(false); } }, [g.data]);
  if (!g.data || !f) return html`<${Wait} g=${g} />`;
  const k = g.data, draft = k.status === 'draft', [sv, sl] = statusOf(k), ch = x => v => { set(x)(v); setDirty(true); };
  const step = (i, d) => ch('steps')(f.steps.map((s, j) => j === i ? { ...s, ...d } : s));
  const save = () => act(() => co(`/campaigns/${id}`, 'PUT', f), 'Saved').then(r => { r && g.reload(); return r; });
  const post = (verb, msg) => act(() => co(`/campaigns/${id}/${verb}`, 'POST'), msg).then(r => { r && g.reload(); return r; });
  const start = async () => { if (dirty && !await save()) return; const live = company.mode === 'live', n = k.ready.counts.people; if (live && !confirm(k.trigger === 'form' ? `Start "${k.name}" for real? Everyone who fills in the ${company.name} form will get it.` : `Start "${k.name}" for real? It will go to ${plural(n, 'person', 'people')} from ${company.name}.`)) return; await post('start', r => r.mode === 'practice' ? `Practice run finished for ${plural(r.people, 'person', 'people')}. Nothing was sent.` : 'Started'); };
  return html`<p><a href=${href('campaigns')}>All campaigns</a></p><${Top} t=${k.name} sub=${k.goal && `Goal: ${k.goal}`}><${Tag} v=${sv}>${sl}<//>
      ${draft && html`<button class="btn" onClick=${save} disabled=${!dirty}>Save</button><button class="btn main" onClick=${start} disabled=${!k.ready.ok && !dirty}>${company.mode === 'live' ? 'Start campaign' : 'Practice run'}</button>`}
      ${k.mode === 'practice' && !draft && html`<button class="btn" onClick=${() => post('copy', 'Copied to a new draft').then(r => r && go(`campaigns/${r.id}`))}>Copy and edit</button><button class="btn main" onClick=${start}>${company.mode === 'live' ? 'Start for real' : 'Practise again'}</button>`}
      ${k.mode === 'live' && html`${k.status === 'running' && html`<button class="btn" onClick=${() => post('pause', 'Paused. Nothing more goes out until you resume.')}>Pause</button>`}${k.status === 'paused' && html`<button class="btn main" onClick=${() => post('resume', 'Running again')}>Resume</button>`}${k.trigger === 'audience' && k.status !== 'paused' && html`<button class="btn" onClick=${() => post('top-up', r => r.people ? `${plural(r.people, 'person', 'people')} added` : 'Nobody new matches')}>Add new matches</button>`}<button class="btn" onClick=${() => post('copy', 'Copied').then(r => r && go(`campaigns/${r.id}`))}>Copy</button>`}<//>
    ${!draft && html`<div class="nums">${[[k.people, 'people in it'], [k.sent, k.mode === 'practice' ? 'practice messages' : 'messages sent'], [k.delivered, 'delivered'], [k.clicked, 'clicked'], [k.replied, 'people replied'], [k.problems, 'bounced or failed']].map(([b, l]) => html`<div><b>${num(b)}</b><small>${l}</small></div>`)}</div>`}
    ${draft && html`${k.ready.stops.length > 0 && !dirty && html`<div class="note warn"><b>Before you can start:</b><ul>${k.ready.stops.map(s => html`<li>${s}</li>`)}</ul></div>`}${k.ready.ok && !dirty && html`<div class="note good">Ready.${k.trigger === 'form' ? ' It will start for each person who fills in your form.' : ` ${plural(k.ready.counts.people, 'person', 'people')} will be in it.`}${k.ready.notes.map(n => html`<br />${n}`)}</div>`}
      <div class="two"><${F} l="Name"><${In} v=${f.name} on=${ch('name')} /><//><${F} l="Who gets it"><${Sel} v=${f.trigger === 'form' ? 'form' : f.audience_id || ''} on=${v => { setF(x => ({ ...x, trigger: v === 'form' ? 'form' : 'audience', audience_id: v === 'form' ? null : v || null })); setDirty(true); }} o=${[['', 'Choose…'], ['form', 'Anyone who fills in our form'], ...(a.data?.rows || []).map(x => [x.id, `${x.name} (${x.count})`])]} /><//></div>`}
    <h2>Steps</h2><ol class="steps">${f.steps.map((s, i) => html`<li class="step"><div class="day"><b>${i + 1}</b>${s.delay_days === 0 ? (i ? 'Same day' : 'Day one') : `${plural(s.delay_days, 'day')} later`}</div><div>
      ${draft ? html`<div class="row" style="margin-bottom:8px"><${Sel} s v=${s.channel} on=${v => step(i, { channel: v })} aria-label="Step ${i + 1} channel" o=${Object.fromEntries(Object.entries(CH).filter(([k]) => k !== 'social'))} /><label>wait <input class="in s" style="width:74px" type="number" min="0" max="90" value=${s.delay_days} onInput=${e => step(i, { delay_days: Math.max(0, Math.min(90, parseInt(e.target.value) || 0)) })} /> days</label><button class="btn plain" onClick=${() => setWriter({ i, channel: s.channel, current: [s.subject, s.body].filter(Boolean).join('\n\n') })}>Rewrite with Claude</button>${s.channel === 'email' && html`<button class="btn plain" disabled=${dirty} onClick=${() => act(() => co(`/campaigns/${id}/test`, 'POST', { step: i + 1 }), r => `Test sent to ${r.to}`)}>Send me a test</button>`}${f.steps.length > 1 && html`<button class="btn plain bad" onClick=${() => ch('steps')(f.steps.filter((_, j) => j !== i))}>Remove</button>`}</div>
        ${s.channel === 'email' && html`<${In} v=${s.subject} on=${v => step(i, { subject: v })} placeholder="Subject" aria-label="Subject" />`}<${Area} v=${s.body} on=${v => step(i, { body: v })} rows=${Math.min(14, s.body.split('\n').length + 2)} aria-label="Message" />
        ${s.channel === 'whatsapp' && html`<${F} l="Name of the approved template in Meta" hint="Submit the text below in WhatsApp Manager first. Meta usually reviews it before you can use it."><${In} v=${s.wa_template} on=${v => step(i, { wa_template: v })} /><//><p class="msg">${(() => { let n = 0; return s.body.replace(/\{\{[^}]+\}\}/g, () => `{{${++n}}}`); })()}</p>`}
        ${(s.channel === 'linkedin' || s.channel === 'call') && html`<small>This becomes a task in To do for a person to carry out. LinkedIn does not allow automatic messages.</small>`}
        ${k.sample && s.channel !== 'call' && html`<details><summary class="soft">See it as ${k.sample.first_name || 'a contact'} will</summary><div class="msg">${s.subject && html`<b>${fillIn(s.subject, k.sample)}</b>${'\n\n'}`}${fillIn(s.body, k.sample)}</div></details>`}`
      : html`<h3>${CH[s.channel]}${s.subject && `: ${s.subject}`}</h3><p class="msg">${s.body}</p>${k.step_list[i]?.sent > 0 && html`<small>${num(k.step_list[i].sent)} sent, ${num(k.step_list[i].clicked)} clicked</small>`}`}</div></li>`)}</ol>
    ${draft && html`<div class="row">${f.steps.length < 10 && html`<button class="btn" onClick=${() => ch('steps')([...f.steps, { channel: 'email', delay_days: 3, subject: '', body: '', wa_template: '' }])}>Add a step</button>`}<button class="btn bad" onClick=${() => confirm('Delete this draft?') && act(() => co(`/campaigns/${id}`, 'DELETE'), 'Deleted').then(r => r && go('campaigns'))}>Delete draft</button></div>`}
    ${k.recent.length > 0 && html`<section style="margin-top:28px"><h2>Latest messages</h2><ul class="list">${k.recent.map(m => html`<li style="align-items:flex-start"><div><a class="t" href=${href(`contacts/person/${m.contact_id}`)}>${person(m)}</a> <small>${m.organisation} · ${CH[m.channel]} · ${when(m.created_at)}</small><details><summary class="soft">${m.subject || m.body.slice(0, 70)}</summary><p class="msg">${m.body}</p></details>${m.error && html`<small style="color:var(--bad)">${m.error}</small>`}</div><${Tag} v=${m.direction === 'in' ? 'replied' : m.status}>${m.direction === 'in' ? 'Replied' : m.clicked_at ? 'Clicked' : { practice: 'Practice', sent: 'Sent', delivered: 'Delivered', bounced: 'Bounced', failed: 'Failed', unknown: 'Not confirmed', sending: 'Sending' }[m.status]}<//></li>`)}</ul></section>`}
    ${writer && html`<${Writer} ...${writer} audience=${a.data?.rows.find(x => x.id === f.audience_id)?.name} close=${() => setWriter()} use=${o => { step(writer.i, { body: o.body, ...(o.subject && { subject: o.subject }) }); setWriter(); }} />`}`;
}
function Writer({ channel, current = '', audience = '', close, use }) {
  const [brief, setBrief] = useState(''), [busy, setBusy] = useState(false), [opts, setOpts] = useState();
  const run = async () => { setBusy(true); const r = await act(() => co('/write', 'POST', { channel, audience: audience || '', brief, current })); setBusy(false); if (r) setOpts(r); };
  return html`<${Dialog} t="Write with Claude: ${CH[channel]}" close=${close} wide><form onSubmit=${submit(run)}><${F} l="What should it do?" hint="Claude knows ${company.name}'s products, voice and the proof you listed in Settings. It is told not to make up anything else."><${Area} v=${brief} on=${setBrief} rows="3" required placeholder="Invite them to try cameras on two vehicles before the 2028 rules" /><//><div class="df"><button class="btn main" disabled=${busy}>${busy ? 'Writing…' : opts ? 'Write three more' : 'Write three options'}</button></div></form>
    ${opts?.map(o => html`<section style="margin:18px 0 0"><h3>${o.subject || 'Option'}</h3><small>${o.why}</small><p class="msg">${o.body}</p><button class="btn" onClick=${() => use(o)}>Use this one</button></section>`)}<//>`;
}

/* ---------- content ---------- */
const ContentTabs = ({ at }) => html`<${Tabs} at=${at} o=${[['content', 'Message library'], ['content/posts', 'Social posts']]} />`;
function Content({ sub }) { return sub === 'posts' ? html`<${Posts} />` : html`<${Library} />`; }
function Library() {
  const g = useGet('/templates'), [e, setE] = useState(), [ch, setCh] = useState(''), [w, setW] = useState(false);
  if (!g.data) return html`<${Wait} g=${g} />`;
  const rows = g.data.filter(t => !ch || t.channel === ch), up = k => v => setE(x => ({ ...x, [k]: v }));
  return html`<${Top} t="Content"><button class="btn main" onClick=${() => setE({ name: '', channel: 'email', subject: '', body: '' })}>New message</button><//><${ContentTabs} at="content" /><div class="row" style="margin-bottom:12px"><${Sel} s v=${ch} on=${setCh} aria-label="Channel" o=${[['', 'Every channel'], ...Object.entries(CH)]} /></div>
    <ul class="list">${rows.map(t => html`<li><div><a class="t" href="#" onClick=${ev => { ev.preventDefault(); setE(t); }}>${t.name}</a><br /><small>${(t.subject || t.body).slice(0, 110)}</small></div><span class="tag">${CH[t.channel]}</span></li>`)}</ul>
    ${e && !w && html`<${Dialog} t=${e.id ? 'Edit message' : 'New message'} close=${() => setE()}><form onSubmit=${submit(() => act(() => co(`/templates${e.id ? `/${e.id}` : ''}`, e.id ? 'PUT' : 'POST', { name: e.name, channel: e.channel, subject: e.subject, body: e.body }), 'Saved').then(r => { if (r) { setE(); g.reload(); } }))}><div class="two"><${F} l="Name"><${In} v=${e.name} on=${up('name')} required /><//><${F} l="Channel"><${Sel} v=${e.channel} on=${up('channel')} o=${CH} /><//></div>${e.channel === 'email' && html`<${F} l="Subject"><${In} v=${e.subject} on=${up('subject')} /><//>`}<${F} l="Message"><${Area} v=${e.body} on=${up('body')} rows="12" required /><//>
      <div class="df">${e.id && html`<button type="button" class="btn bad" onClick=${() => act(() => co(`/templates/${e.id}`, 'DELETE'), 'Deleted').then(r => { if (r) { setE(); g.reload(); } })}>Delete</button>`}<button type="button" class="btn" onClick=${() => navigator.clipboard.writeText(e.body).then(() => toast('Copied'))}>Copy</button><button type="button" class="btn" onClick=${() => setW(true)}>Write with Claude</button><button class="btn main">Save</button></div></form><//>`}
    ${w && html`<${Writer} channel=${e.channel} current=${e.body} close=${() => setW(false)} use=${o => { setE(x => ({ ...x, body: o.body, subject: o.subject || x.subject })); setW(false); }} />`}`;
}
const local = d => { if (!d) return ''; const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
function Posts() {
  const g = useGet('/posts'), [e, setE] = useState(), [w, setW] = useState(false);
  if (!g.data) return html`<${Wait} g=${g} />`;
  const up = k => v => setE(x => ({ ...x, [k]: v })), L = { draft: 'Draft', approved: 'Approved', handed_over: 'With Buffer', published: 'Published', failed: 'Failed' }, NET = { linkedin: 'LinkedIn', x: 'X', instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' };
  const save = status => act(() => co(`/posts${e.id ? `/${e.id}` : ''}`, e.id ? 'PUT' : 'POST', { network: e.network, body: e.body, scheduled_at: e.scheduled_at ? new Date(e.scheduled_at).toISOString() : null, status }), status === 'approved' ? 'Approved' : 'Saved').then(r => { if (r) { setE(); g.reload(); } });
  return html`<${Top} t="Content"><button class="btn main" onClick=${() => setE({ network: 'linkedin', body: '', scheduled_at: '', status: 'draft' })}>New post</button><//><${ContentTabs} at="content/posts" /><p class="soft">Approved posts go to Buffer, which publishes them on time. Without Buffer, copy the text and post it yourself.</p>
    ${g.data.length ? html`<ul class="list">${g.data.map(p => html`<li><div><a class="t" href="#" onClick=${ev => { ev.preventDefault(); setE({ ...p, scheduled_at: local(p.scheduled_at) }); }}>${p.body.split('\n')[0]}</a><br /><small>${NET[p.network]}${p.scheduled_at ? `, ${when(p.scheduled_at)}` : ', no date yet'}${p.error ? `. ${p.error}` : ''}</small></div><${Tag} v=${p.status}>${L[p.status]}<//></li>`)}</ul>` : html`<${Empty} t="No posts yet"><p>Two or three useful posts a week from the company page are enough to start.</p><//>`}
    ${e && !w && html`<${Dialog} t=${e.id ? 'Edit post' : 'New post'} close=${() => setE()}><div class="two"><${F} l="Where"><${Sel} v=${e.network} on=${up('network')} o=${NET} /><//><${F} l="When"><${In} type="datetime-local" v=${e.scheduled_at} on=${up('scheduled_at')} /><//></div><${F} l="Post" hint="${e.body.length} characters"><${Area} v=${e.body} on=${up('body')} rows="12" /><//>
      <div class="df">${e.id && html`<button class="btn bad" onClick=${() => act(() => co(`/posts/${e.id}`, 'DELETE'), 'Deleted').then(r => { if (r) { setE(); g.reload(); } })}>Delete</button>`}<button class="btn" onClick=${() => navigator.clipboard.writeText(e.body).then(() => toast('Copied'))}>Copy</button><button class="btn" onClick=${() => setW(true)}>Write with Claude</button>${e.status !== 'handed_over' && html`<button class="btn" onClick=${() => save('draft')}>Save draft</button>`}<button class="btn" onClick=${() => save('published')}>Mark as posted</button>${e.status !== 'handed_over' && html`<button class="btn main" onClick=${() => save('approved')}>Approve</button>`}</div><//>`}
    ${w && html`<${Writer} channel="social" current=${e.body} close=${() => setW(false)} use=${o => { up('body')(o.body); setW(false); }} />`}`;
}

/* ---------- results ---------- */
function Results() {
  const [days, setDays] = useState('90'), g = useGet(`/results?days=${days}`), [sp, setSp] = useState();
  if (!g.data) return html`<${Wait} g=${g} />`;
  const d = g.data, f = d.funnel, max = Math.max(1, f.reached), wmax = Math.max(1, ...d.weeks.map(w => w.sent)), pct = (a, b) => b ? `${(100 * a / b).toFixed(1)}%` : '–';
  const h = d.health, bad = h.sent >= 50 && (h.bounced / h.sent > .03 || h.complained / h.sent > .001);
  return html`<${Top} t="Results"><${Sel} s v=${days} on=${setDays} aria-label="Period" o=${[['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']]} /><button class="btn" onClick=${() => setSp({ month: new Date().toISOString().slice(0, 7), source: '', amount_inr: '' })}>Add ad spend</button><//>
    ${!f.reached && !d.sources.length ? html`<${Empty} t="Nothing to measure yet"><p>Practice runs are not counted. Results appear after the first real campaign or the first contacts.</p><//>` : html`
    <section><h2>From first message to meeting</h2><div class="funnel">${[['Reached', f.reached], ['Clicked', f.clicked], ['Replied', f.replied], ['Meetings', f.meetings], ['Won', f.won]].map(([l, n]) => html`<div><span>${l}</span><span class="bar"><i style="width:${(n / max * 78).toFixed(1)}%"></i><b>${num(n)}</b>${l !== 'Reached' && html`<small>${pct(n, f.reached)}</small>`}</span></div>`)}</div></section>
    <div class="cols"><section><h2>Messages sent each week</h2><div class="weeks">${d.weeks.map(w => html`<div tabindex="0" data-t="Week of ${new Date(w.week + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}: ${w.sent} sent, ${w.replies} replied" aria-label="Week of ${w.week}: ${w.sent} sent, ${w.replies} replied"><i style="height:${w.sent / wmax * 100}%"></i></div>`)}</div><div class="row" style="justify-content:space-between"><small>12 weeks ago</small><small>Most in a week: ${num(wmax)}</small><small>This week</small></div></section>
      <section><h2>Email health</h2><div class="note ${bad ? 'bad' : h.sent < 50 ? '' : 'good'}">${h.sent < 50 ? 'Too few emails to judge yet.' : bad ? 'Slow down and check your lists. Gmail and Yahoo start blocking senders with too many complaints.' : 'Healthy. Keep it here.'}</div><table><tbody><tr><td>Bounced <small>(keep under 3%)</small></td><td class="n">${pct(h.bounced, h.sent)}</td></tr><tr><td>Marked as spam <small>(keep under 0.1%)</small></td><td class="n">${pct(h.complained, h.sent)}</td></tr><tr><td>Opted out</td><td class="n">${num(d.opt_outs)}</td></tr></tbody></table></section></div>
    <section><h2>Where good leads come from</h2><div class="wrap"><table><thead><tr><th>Source</th><th class="n">New contacts</th><th class="n">Replied</th><th class="n">Meetings</th><th class="n">Spend</th><th class="n">Cost per meeting</th></tr></thead><tbody>${d.sources.map(s => html`<tr><td>${s.source}</td><td class="n">${num(s.leads)}</td><td class="n">${num(s.replied)}</td><td class="n">${num(s.meetings)}</td><td class="n">${s.spend ? `₹${num(s.spend)}` : '–'}</td><td class="n">${s.spend && s.meetings ? `₹${num(Math.round(s.spend / s.meetings))}` : '–'}</td></tr>`)}</tbody></table></div></section>
    <section><h2>Campaigns</h2>${d.campaigns.length ? html`<div class="wrap"><table><thead><tr><th>Campaign</th><th class="n">People</th><th class="n">Sent</th><th class="n">Clicked</th><th class="n">Replied</th><th class="n">Reply rate</th></tr></thead><tbody>${d.campaigns.map(k => html`<tr class="go" onClick=${() => go(`campaigns/${k.id}`)}><td><b>${k.name}</b></td><td class="n">${num(k.people)}</td><td class="n">${num(k.sent)}</td><td class="n">${num(k.clicked)}</td><td class="n">${num(k.replied)}</td><td class="n">${pct(k.replied, k.people)}</td></tr>`)}</tbody></table></div>` : html`<p class="soft">No real campaigns in this period.</p>`}</section>`}
    ${sp && html`<${Dialog} t="Add ad spend" close=${() => setSp()}><form onSubmit=${submit(() => act(() => co('/spend', 'PUT', { ...sp, amount_inr: Number(sp.amount_inr) }), 'Saved').then(r => { if (r) { setSp(); g.reload(); } }))}><${F} l="Month"><${In} type="month" v=${sp.month} on=${v => setSp({ ...sp, month: v })} required /><//><${F} l="Source" hint="Use the same name as utm_source in your ad links, for example linkedin or google."><${In} v=${sp.source} on=${v => setSp({ ...sp, source: v })} required /><//><${F} l="Amount in rupees"><${In} type="number" min="0" v=${sp.amount_inr} on=${v => setSp({ ...sp, amount_inr: v })} required /><//><div class="df"><button class="btn main">Save</button></div></form><//>`}`;
}

/* ---------- settings ---------- */
function Settings({ sub, me, refresh }) {
  const admin = me.user.role === 'admin', at = sub ? `settings/${sub}` : 'settings';
  return html`<${Top} t="Settings" sub=${sub === 'team' ? 'People and passwords are shared by all companies.' : `Everything here belongs to ${company.name} only.`} /><${Tabs} at=${at} o=${[['settings', 'Sending'], ['settings/connections', 'Connections'], ['settings/company', 'Company facts'], ['settings/form', 'Lead form'], ['settings/team', 'Team']]} />
    ${sub === 'connections' ? html`<${Connections} admin=${admin} />` : sub === 'team' ? html`<${Team} me=${me} />` : html`<${CompanySettings} sub=${sub} admin=${admin} refresh=${refresh} />`}`;
}
function CompanySettings({ sub, admin, refresh }) {
  const g = useGet('/settings'), [s, setS] = useState();
  useEffect(() => { if (g.data) setS(structuredClone(g.data)); }, [g.data]);
  if (!s) return html`<${Wait} g=${g} />`;
  const S = k => v => setS(x => ({ ...x, settings: { ...x.settings, [k]: v } })), P = k => v => setS(x => ({ ...x, profile: { ...x.profile, [k]: v } }));
  const save = d => act(() => co('/settings', 'PUT', d), 'Saved').then(r => { if (r) { g.reload(); refresh(); } });
  const mode = d => act(() => co('/mode', 'POST', d), 'Changed').then(r => { if (r) { refresh(); g.reload(); } });
  if (sub === 'form') { const code = `<iframe src="${s.form_url}?utm_source=website" title="Contact ${s.name}" style="width:100%;height:760px;border:0"></iframe>`; return html`<p>Share this page, or put it inside your website. Each person who fills it in becomes a contact and a task, and your "Answer every demo request" campaign starts for them.</p><${F} l="Link"><${In} v=${s.form_url} on=${() => {}} readonly /><//><p>Add a source to each link you share, for example <code>?utm_source=linkedin&utm_campaign=mandate</code>, and Results will show which one works.</p><${F} l="Code for your website"><${Area} v=${code} on=${() => {}} rows="4" readonly /><//><div class="row"><a class="btn" href=${s.form_url} target="_blank" rel="noopener">Open the form</a><button class="btn" onClick=${() => navigator.clipboard.writeText(code).then(() => toast('Copied'))}>Copy code</button></div>`; }
  if (sub === 'company') { const p = s.profile, list = (k, i, v) => P(k)(p[k].map((x, j) => j === i ? v : x)); return html`<form onSubmit=${submit(() => save({ profile: p, brand: s.brand }))} style="max-width:760px"><p>Claude writes from these facts, so keep them true and current.</p><${F} l="About"><${Area} v=${p.about} on=${P('about')} rows="4" /><//><${F} l="Who buys"><${Area} v=${p.buyers} on=${P('buyers')} rows="2" /><//><${F} l="Voice"><${Area} v=${p.voice} on=${P('voice')} rows="2" /><//>
    <div class="two"><${F} l="Legal name"><${In} v=${p.legal_name} on=${P('legal_name')} /><//><${F} l="Website"><${In} type="url" v=${p.website} on=${P('website')} /><//><${F} l="Demo link"><${In} type="url" v=${p.demo_url} on=${P('demo_url')} /><//><${F} l="Tagline"><${In} v=${p.tagline} on=${P('tagline')} /><//></div>
    <h2>Products</h2>${p.products.map((x, i) => html`<div class="row" style="margin-bottom:8px;flex-wrap:nowrap"><input class="in s" style="width:34%" value=${x.name} aria-label="Product name" onInput=${e => list('products', i, { ...x, name: e.target.value })} /><input class="in s" style="flex:1" value=${x.what} aria-label="What it does" onInput=${e => list('products', i, { ...x, what: e.target.value })} /><button type="button" class="btn plain bad" onClick=${() => P('products')(p.products.filter((_, j) => j !== i))}>Remove</button></div>`)}<button type="button" class="btn" onClick=${() => P('products')([...p.products, { name: '', what: '' }])}>Add product</button>
    <h2 style="margin-top:22px">Proof we can use</h2>${p.proof.map((x, i) => html`<div class="row" style="margin-bottom:8px;flex-wrap:nowrap"><input class="in s" style="flex:1" value=${x} aria-label="Proof" onInput=${e => list('proof', i, e.target.value)} /><button type="button" class="btn plain bad" onClick=${() => P('proof')(p.proof.filter((_, j) => j !== i))}>Remove</button></div>`)}<button type="button" class="btn" onClick=${() => P('proof')([...p.proof, ''])}>Add proof</button>
    <h2 style="margin-top:22px">Colours</h2><div class="row">${[['shell', 'Sidebar'], ['accent', 'Buttons'], ['mark', 'Highlight']].map(([k, l]) => html`<label>${l} <input type="color" value=${s.brand[k]} onInput=${e => setS(x => ({ ...x, brand: { ...x.brand, [k]: e.target.value } }))} /></label>`)}</div><div class="df"><button class="btn main">Save</button></div></form>`; }
  const w = s.settings.window, c = s.settings.caps, D = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return html`<section class="note ${s.mode === 'live' ? 'good' : 'warn'}"><h2>${s.stage === 'planned' ? `${s.name} has not launched` : s.mode === 'live' ? 'Sending for real' : 'Practice mode'}</h2><p>${s.stage === 'planned' ? 'Prepare contacts, content and drafts here. Mark it as launched when you are ready to go to market.' : s.mode === 'live' ? 'Campaigns you start go to real people.' : 'Campaigns run on screen only, so you can check every message. Going live needs a sender name, a postal address and one connected channel.'}</p>${admin ? s.stage === 'planned' ? html`<button class="btn" onClick=${() => confirm(`Mark ${s.name} as launched?`) && mode({ stage: 'live' })}>Mark as launched</button>` : s.mode === 'live' ? html`<button class="btn" onClick=${() => mode({ mode: 'practice' })}>Go back to practice</button>` : html`<button class="btn main" onClick=${() => confirm(`Go live for ${s.name}? Campaigns you start after this reach real people.`) && mode({ mode: 'live' })}>Go live</button>` : html`<small>Ask an admin to change this.</small>`}</section>
    <form style="max-width:760px" onSubmit=${submit(() => save({ settings: { ...s.settings, ask_first: s.settings.ask_first.map(x => x.trim()).filter(Boolean) } }))}><div class="two"><${F} l="Sender name"><${In} v=${s.settings.sender_name} on=${S('sender_name')} /><//><${F} l="Replies go to"><${In} type="email" v=${s.settings.reply_to} on=${S('reply_to')} /><//></div><${F} l="Postal address" hint="Shown in the footer of every email."><${In} v=${s.settings.postal_address} on=${S('postal_address')} /><//>
    <h2>When to send</h2><div class="row" style="margin-bottom:14px">${D.map(d => html`<label class="tick" style="margin:0 6px 0 0"><input type="checkbox" checked=${w.days.includes(d)} onChange=${e => S('window')({ ...w, days: e.target.checked ? D.filter(x => x === d || w.days.includes(x)) : w.days.filter(x => x !== d) })} /><span>${d}</span></label>`)}</div>
    <div class="two"><${F} l="From"><${In} type="time" v=${w.from} on=${v => S('window')({ ...w, from: v })} /><//><${F} l="Until"><${In} type="time" v=${w.to} on=${v => S('window')({ ...w, to: v })} /><//><${F} l="Time zone"><${In} v=${w.timezone} on=${v => S('window')({ ...w, timezone: v })} /><//></div>
    <p class="soft">People in other countries get messages at these hours on their own clock.</p>
    <h2>Countries that need permission first</h2><${F} l="No first email to new prospects in" hint="Separate with commas. This is a careful starting list, not legal advice. They still get LinkedIn and call steps."><${Area} rows="4" v=${s.settings.ask_first.join(', ')} on=${v => S('ask_first')(v.split(',').map(x => x.trimStart()))} /><//>
    <h2>Most to send in a day</h2><div class="two">${[['smtp', 'New prospects, from the mailbox', 'Start at 20 and go up slowly. 40 is a safe ceiling for one mailbox.'], ['resend', 'Customers and opted-in people', 'From Resend.'], ['whatsapp', 'WhatsApp', 'New numbers start with a low limit from Meta.']].map(([k, l, hint]) => html`<${F} l=${l} hint=${hint}><${In} type="number" min="1" v=${c[k]} on=${v => S('caps')({ ...c, [k]: Number(v) })} /><//>`)}</div><div class="df"><button class="btn main">Save</button></div></form>`;
}
const MicrosoftSteps = ({ k, mailbox }) => html`<details open=${!k.connected}><summary>How to set this up, once</summary><ol>
  <li>In Microsoft Entra, open App registrations and press New registration. Choose accounts in this organisation only.</li>
  <li>Open Authentication, add the platform <b>${k.desktop ? 'Mobile and desktop applications' : 'Web'}</b> and enter this address:<br /><code>${k.redirect}</code>${!k.desktop && html`<br />Then make a client secret under Certificates and secrets.`}</li>
  <li>Open API permissions and add these from Microsoft Graph, Delegated: <code>User.Read</code>, <code>offline_access</code>, <code>Mail.ReadWrite</code>, <code>Mail.Send</code>${mailbox ? html`, <code>Mail.ReadWrite.Shared</code>, <code>Mail.Send.Shared</code>` : ''}. Then press <b>Grant admin consent</b>. This needs a Microsoft 365 administrator.</li>
  <li>Copy the two IDs from Overview into the boxes below, save, and press Sign in with Microsoft.</li></ol><p class="soft">All three companies can share one app. Each signs in with its own mailbox.</p></details>`;
function Connections({ admin }) {
  const g = useGet('/connections'), [e, setE] = useState(), [busy, setBusy] = useState('');
  if (!g.data) return html`<${Wait} g=${g} />`;
  const check = async kind => { setBusy(kind); const r = await act(() => co(`/connections/${kind}/check`, 'POST')); setBusy(''); if (r) { toast(r.ok ? 'It works' : r.error, !r.ok); g.reload(); } };
  return html`<p class="soft">Connect the Microsoft 365 mailbox first: every new lead goes there. Keys are locked away for ${company.name} only, and are never shown again after you save them.</p><ul class="list">${g.data.map(k => html`<li style="flex-wrap:wrap"><div style="flex:1 1 300px"><b>${k.name}</b><br /><small>${k.job}</small>${k.config.account && html`<br /><small>Signed in as ${k.config.account}${k.config.mailbox ? `, using ${k.config.mailbox}` : ''}. In Outlook, give any email the category "${k.category}" to add its sender here.</small>`}${k.last_error && html`<br /><small style="color:var(--bad)">${k.last_error}</small>`}</div>${k.connected ? html`<${Tag} v=${k.status}>${{ ok: 'Working', saved: 'Saved, not checked', error: 'Problem' }[k.status]}<//>` : html`<span class="soft">Not connected</span>`}${admin && html`${k.kind === 'microsoft' && k.connected && html`<button class="btn ${k.config.account ? '' : 'main'}" onClick=${() => act(() => co('/connections/microsoft/sign-in', 'POST')).then(r => { if (r?.url) location.href = r.url; })}>${k.config.account ? 'Sign in again' : 'Sign in with Microsoft'}</button>`}${k.connected && html`<button class="btn" disabled=${busy === k.kind} onClick=${() => check(k.kind)}>${busy === k.kind ? 'Checking…' : 'Check'}</button>`}<button class="btn" onClick=${() => setE({ k, v: { ...k.config } })}>${k.connected ? 'Edit' : 'Connect'}</button>`}</li>`)}</ul>
    ${e && html`<${Dialog} t="${e.k.name} for ${company.name}" close=${() => setE()}><form onSubmit=${submit(() => act(() => co(`/connections/${e.k.kind}`, 'PUT', e.v), e.k.kind === 'microsoft' ? 'Saved' : 'Saved. Press Check to test it.').then(r => { if (r) { setE(); g.reload(); } }))}><p><a href=${e.k.url} target="_blank" rel="noopener noreferrer">Where to find these details</a></p>${e.k.kind === 'microsoft' && html`<${MicrosoftSteps} k=${e.k} mailbox=${e.v.mailbox} />`}${e.k.fields.map(([f, l, type, opt, choices]) => type === 'choice' ? html`<${F} l=${l}><${Sel} v=${e.v[f] || Object.keys(choices)[0]} on=${v => setE(x => ({ ...x, v: { ...x.v, [f]: v } }))} o=${choices} /><//>` : html`<${F} l=${`${l}${opt ? ' (optional)' : ''}`}><${In} type=${type === 'secret' ? 'password' : 'text'} autocomplete="off" v=${e.v[f]} on=${v => setE(x => ({ ...x, v: { ...x.v, [f]: v } }))} placeholder=${type === 'secret' && e.k.saved.includes(f) ? 'Saved. Leave empty to keep it.' : ''} /><//>`)}${e.k.hook && html`<${F} l="Webhook address" hint="Paste this into ${e.k.name} so opens, bounces and replies come back here."><${In} v=${e.k.hook} on=${() => {}} readonly /><//>`}
      <div class="df">${e.k.connected && html`<button type="button" class="btn bad" onClick=${() => confirm(`Disconnect ${e.k.name} from ${company.name}?`) && act(() => co(`/connections/${e.k.kind}`, 'DELETE'), 'Disconnected').then(r => { if (r) { setE(); g.reload(); } })}>Disconnect</button>`}<button class="btn main">Save</button></div></form><//>`}`;
}
function Team({ me }) {
  const admin = me.user.role === 'admin', [rows, setRows] = useState([]), [add, setAdd] = useState(), [pw, setPw] = useState({ current: '', next: '' });
  const load = () => admin && api('/api/team').then(setRows, e => toast(e.message, true)); useEffect(() => { load(); }, []);
  const patch = (id, d) => act(() => api(`/api/team/${id}`, 'PATCH', d), 'Saved').then(r => { load(); });
  return html`${admin && html`<section><div class="row" style="justify-content:space-between"><h2>People</h2><button class="btn main" onClick=${() => setAdd({ name: '', email: '', password: '', role: 'member', companies: me.companies.map(c => c.slug) })}>Add a person</button></div><ul class="list">${rows.map(u => html`<li style="flex-wrap:wrap"><div style="flex:1 1 220px"><b>${u.name}</b> ${!u.active && html`<${Tag} v="paused">Turned off<//>`}<br /><small>${u.email}</small></div>${me.companies.map(c => html`<label class="tick" style="margin:0"><input type="checkbox" checked=${u.companies.includes(c.slug)} onChange=${e => patch(u.id, { companies: e.target.checked ? [...u.companies, c.slug] : u.companies.filter(x => x !== c.slug) })} /><span>${c.name}</span></label>`)}<${Sel} s v=${u.role} on=${role => patch(u.id, { role })} o=${{ admin: 'Admin', member: 'Member' }} aria-label="Role of ${u.name}" />${u.id !== me.user.id && html`<button class="btn" onClick=${() => patch(u.id, { active: !u.active })}>${u.active ? 'Turn off' : 'Turn on'}</button>`}</li>`)}</ul></section>`}
    <section style="max-width:420px"><h2>Your password</h2><form onSubmit=${submit(() => act(() => api('/api/password', 'POST', pw), 'Password changed').then(r => r && setPw({ current: '', next: '' })))}><${F} l="Current password"><${In} type="password" autocomplete="current-password" v=${pw.current} on=${v => setPw({ ...pw, current: v })} required /><//><${F} l="New password" hint="At least 12 characters"><${In} type="password" autocomplete="new-password" minlength="12" v=${pw.next} on=${v => setPw({ ...pw, next: v })} required /><//><button class="btn">Change password</button></form></section>
    ${add && html`<${Dialog} t="Add a person" close=${() => setAdd()}><form onSubmit=${submit(() => act(() => api('/api/team', 'POST', add), 'Added').then(r => { if (r) { setAdd(); load(); } }))}>${[['name', 'Name', 'text'], ['email', 'Email', 'email'], ['password', 'First password (share it privately)', 'text']].map(([k, l, t]) => html`<${F} l=${l}><${In} type=${t} v=${add[k]} on=${v => setAdd({ ...add, [k]: v })} required minlength=${k === 'password' ? 12 : null} /><//>`)}<${F} l="Role" hint="Admins can also change connections, people and practice mode."><${Sel} v=${add.role} on=${v => setAdd({ ...add, role: v })} o=${{ member: 'Member', admin: 'Admin' }} /><//>${me.companies.map(c => html`<${Tick} v=${add.companies.includes(c.slug)} on=${v => setAdd({ ...add, companies: v ? [...add.companies, c.slug] : add.companies.filter(x => x !== c.slug) })}>${c.name}<//>`)}<div class="df"><button class="btn main">Add person</button></div></form><//>`}`;
}

if (PREVIEW) addEventListener('click', e => { const a = e.target.closest('a[href^="#/"]'); if (a) { e.preventDefault(); location.hash = a.getAttribute('href'); } });
render(html`<${App} />`, document.getElementById('app'));
