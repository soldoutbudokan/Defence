// Setting controls shared by first-run setup and the settings screen.

import { html, useState, useRef, cx } from './h.js';
import { I } from './icons.js';
import { paletteOf } from './art.js';
import * as model from '../core/model.js';
import { TOPICS, SUGGESTED_ACCOUNTS } from '../data/topics.js';
import { importFile, parsePlainText, toSrsCards } from '../core/remnote.js';

export function Switch({ on, onChange, label }) {
  return html`<button class="switch" role="switch" aria-checked=${on ? 'true' : 'false'} aria-label=${label} onClick=${() => onChange(!on)}></button>`;
}

export function Seg({ value, options, onChange, label }) {
  return html`<div class="seg-ctl" role="group" aria-label=${label}>${options.map(([v, l]) => html`<button aria-pressed=${value === v ? 'true' : 'false'} onClick=${() => onChange(v)}>${l}</button>`)}</div>`;
}

export function Stepper({ value, min, max, step = 1, unit, onChange, label }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, v)));
  return html`<div class="stepper" role="group" aria-label=${label}>
    <button onClick=${() => set(value - step)} aria-label="Less">−</button><output>${value} ${unit}</output><button onClick=${() => set(value + step)} aria-label="More">+</button></div>`;
}

export function TopicPicker() {
  const p = model.profile();
  const toggle = (id) => {
    const has = p.topics.includes(id);
    if (has && p.topics.length === 1) return;
    model.saveProfile({ topics: has ? p.topics.filter((t) => t !== id) : [...p.topics, id] });
  };
  return html`<div class="togs">${TOPICS.map((t) => html`<button class="tog" aria-pressed=${p.topics.includes(t.id) ? 'true' : 'false'} onClick=${() => toggle(t.id)} title=${t.hint}>${t.label}</button>`)}</div>`;
}

// A coloured initial, the same one for a name wherever it appears.
export function Avatar({ name }) {
  const p = paletteOf(name);
  return html`<i class="avatar" aria-hidden="true" style=${{ background: p.bg, color: p.on }}>${(String(name)[0] || '?').toUpperCase()}</i>`;
}

export function AccountEditor({ withStats }) {
  const rows = model.accountRows();
  const [val, setVal] = useState('');
  const [err, setErr] = useState('');
  const add = (e) => {
    e?.preventDefault();
    if (!val.trim()) return;
    const r = model.addAccount(val);
    if (r.error) setErr(r.error); else { setVal(''); setErr(''); }
  };
  const have = new Set(rows.map((r) => r.handle.toLowerCase()));
  const sugg = SUGGESTED_ACCOUNTS.filter((s) => !have.has(s.handle.toLowerCase()));
  return html`
    <div>
      ${rows.length === 0 ? html`<div class="empty">No accounts yet. Add the handful whose posts you’d hate to miss.</div>` : null}
      ${rows.map((a) => html`
        <div class="row" key=${a.handle} style=${{ opacity: a.muted ? 0.5 : 1 }}>
          <${Avatar} name=${a.handle} />
          <div class="grow">
            <div class="t">@${a.handle}${a.muted ? html` <small class="d">muted</small>` : null}</div>
            ${withStats ? html`<div class="d">${a.stats.shown ? `${a.stats.alpha} alpha of ${a.stats.shown} ${a.stats.shown === 1 ? "card" : "cards"} (${Math.round(a.stats.rate * 100)}%)` : 'No cards rated yet'}</div>
              ${a.stats.shown ? html`<div class="meter" style="margin-top:5px"><i style=${{ width: Math.round(a.stats.rate * 100) + '%' }}></i></div>` : null}` : null}
          </div>
          <button class=${cx('icon-btn', a.muted && 'on')} onClick=${() => model.toggleMute(a.handle)} aria-label=${a.muted ? `Unmute @${a.handle}` : `Mute @${a.handle}`} title=${a.muted ? 'Unmute' : 'Mute'}><${I.mute} /></button>
          <button class="icon-btn" onClick=${() => model.removeAccount(a.handle)} aria-label=${`Remove @${a.handle}`} title="Remove"><${I.trash} /></button>
        </div>`)}
    </div>
    <form class="row" onSubmit=${add} style="border:0;padding:0">
      <input class="input" id="add-account" placeholder="@handle or x.com link" value=${val} onInput=${(e) => { setVal(e.target.value); setErr(''); }} autocapitalize="off" autocomplete="off" spellcheck=${false} aria-label="Add an X account" />
      <button class="btn small" type="submit" disabled=${!val.trim()}>Add</button>
    </form>
    ${err ? html`<div class="err">${err}</div>` : null}
    ${sugg.length ? html`<div class="togs">${sugg.slice(0, 5).map((s) => html`<button class="tog" onClick=${() => model.addAccount(s.handle)} title=${s.why}>+ @${s.handle}</button>`)}</div>` : null}`;
}

export function LimitsEditor() {
  const p = model.profile();
  const [refused, setRefused] = useState(false);
  const set = (patch) => setRefused(!model.setLimits(patch));
  const harsh = { gentle: 'Hold to stay; six chances a visit, each buying less time.', firm: 'Hold to stay, then type a sentence. Four chances a visit.', brutal: 'Blunt, two chances a visit, and no way past the daily limit.' };
  return html`
    ${refused || !model.mayLoosenLimits() ? html`<div class="hint" role="status">You’ve hit or ignored a limit today, so limits can only be tightened until tomorrow.</div>` : null}
    <div class="row"><div class="grow"><div class="t">Per visit</div><div class="d">Leaving for under 15 minutes doesn’t reset it.</div></div>
      <${Stepper} value=${p.limits.visitMin} min=${3} max=${30} unit="min" label="Minutes per visit" onChange=${(v) => set({ visitMin: v, dayMin: Math.max(p.limits.dayMin, v) })} /></div>
    <div class="row"><div class="grow"><div class="t">Per day</div><div class="d">Every visit on every device counts.</div></div>
      <${Stepper} value=${p.limits.dayMin} min=${10} max=${120} step=${5} unit="min" label="Minutes per day" onChange=${(v) => set({ dayMin: Math.max(v, p.limits.visitMin) })} /></div>
    <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">How harsh</div><div class="d">${harsh[p.limits.harshness]}</div></div>
      <${Seg} value=${p.limits.harshness} label="Harshness" options=${[['gentle', 'Gentle'], ['firm', 'Firm'], ['brutal', 'Brutal']]} onChange=${(v) => set({ harshness: v })} /></div>`;
}

export function FrenchLevel() {
  const p = model.profile();
  return html`<${Seg} value=${p.french.level} label="French level" options=${[['A1', 'A1 · new'], ['A2', 'A2 · basics'], ['B1', 'B1 · conversational'], ['B2', 'B2 · fluent-ish']]}
    onChange=${(v) => model.setFrenchLevel(v)} />`;
}

export function CountLevel() {
  const p = model.profile();
  const opts = [[1, 'New to it'], [2, 'I keep a running count'], [4, 'I know true count'], [5, 'I play deviations']];
  return html`<${Seg} value=${opts.slice().reverse().find(([v]) => p.count.unlocked >= v)?.[0] || 1} label="Card counting level" options=${opts}
    onChange=${(v) => model.saveProfile({ count: { ...p.count, unlocked: v } })} />`;
}

export function ImportFacts() {
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const file = useRef(null);
  const [found, setFound] = useState(null);       // a parsed file waiting for a yes
  const [showAll, setShowAll] = useState(false);
  const n = model.factCount();
  const finish = (res) => {
    setFound(null);
    const cards = toSrsCards(res.facts, Date.now());
    const r = model.importFacts(cards);
    setMsg({ ok: true, text: `${r.added} facts added${r.skipped ? `, ${r.skipped} already here` : ''}${res.stats.withHistory ? `. ${res.stats.withHistory} kept their review history` : ''}${res.stats.imageOnly ? `. ${res.stats.imageOnly} image-only ${res.stats.imageOnly === 1 ? 'card was' : 'cards were'} skipped` : ''}${res.unparsed?.length ? `. ${res.unparsed.length} ${res.unparsed.length === 1 ? 'line' : 'lines'} could not be read: “${clip(res.unparsed[0])}”` : ''}${res.stats.warnings?.length ? `. Note: ${res.stats.warnings[0]}` : ''}.` });
  };
  const onFile = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    setBusy(true); setMsg(null);
    try {
      const res = await importFile(f.name, await f.arrayBuffer());
      if (!res.facts.length) setMsg({ ok: false, text: 'No flashcards found in that file. Export “RemNote (Complete)” from Settings › Export and pick the .zip.' });
      else setFound(res);
    } catch (err) { setMsg({ ok: false, text: 'Couldn’t read that file: ' + (err?.message || err) }); }
    setBusy(false); e.target.value = '';
  };
  const onPaste = () => {
    const res = parsePlainText(text);
    if (!res.facts.length) { setMsg({ ok: false, text: 'No cards found. Use one per line, like “capital of Mali >> Bamako”.' }); return; }
    finish(res); setText('');
  };
  return html`
    <div class="hint">In RemNote: Settings › Export › format <b>RemNote (Complete)</b> › Export. Pick the .zip here. Cards, directions, clozes and your review history come across; the file is read on this device and never uploaded anywhere but your private store.</div>
    <div class="row" style="border:0;padding:0">
      <input ref=${file} type="file" id="remnote-file" accept=".zip,.rem,.json,.txt,.md" onChange=${onFile} hidden />
      <button class="btn small quiet" onClick=${() => file.current.click()} disabled=${busy}>${busy ? 'Reading…' : 'Choose RemNote export'}</button>
      <span class="d grow">${n ? `${n} facts stored` : 'No facts yet'}</span>
    </div>
    <textarea class="field" id="paste-facts" rows="3" style="font-size:15px;font-weight:500" placeholder=${'…or paste cards, one per line:\ncapital of Mali >> Bamako\nThe {{mitochondria}} is the powerhouse of the cell'} value=${text} onInput=${(e) => setText(e.target.value)}></textarea>
    ${text.trim() ? html`<button class="btn small" onClick=${onPaste}>Add pasted cards</button>` : null}
    ${found ? html`
      <div class="preview" role="status">
        <b>Found ${found.facts.length} ${found.facts.length === 1 ? 'card' : 'cards'}${found.stats.withHistory ? `, ${found.stats.withHistory} with review history` : ''}.</b>
        <div class="preview-list" data-scroll>${found.facts.slice(0, showAll ? 500 : 3).map((f) => html`<p><span>${clip(f.front)}</span><i>→</i><span>${clip(f.back)}</span></p>`)}</div>
        ${found.facts.length > 3 && !showAll ? html`<button class="linkish" style="align-self:flex-start" onClick=${() => setShowAll(true)}>Show all ${found.facts.length}</button>` : null}
        ${found.stats.imageOnly ? html`<small>${found.stats.imageOnly} image-only ${found.stats.imageOnly === 1 ? 'card' : 'cards'} will be skipped.</small>` : null}
        ${found.stats.warnings?.length ? html`<small>${found.stats.warnings[0]}</small>` : null}
        <div class="row" style="border:0;padding:0;min-height:0"><button class="btn small" onClick=${() => finish(found)}>Add ${found.facts.length}</button><button class="btn small quiet" onClick=${() => setFound(null)}>Cancel</button></div>
      </div>` : null}
    ${msg ? html`<div class=${msg.ok ? 'okmsg' : 'err'} role="status">${msg.text}</div>` : null}
    ${n && !found ? html`<${RemoveFacts} n=${n} />` : null}`;
}

const clip = (t) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > 70 ? s.slice(0, 69) + '…' : s; };

function RemoveFacts({ n }) {
  const [sure, setSure] = useState(false);
  return sure
    ? html`<div class="row" style="border:0;padding:0;min-height:0"><span class="d grow">Remove all ${n} facts and their schedules?</span><button class="btn small" onClick=${() => { model.deleteAllFacts(); setSure(false); }}>Remove</button><button class="btn small quiet" onClick=${() => setSure(false)}>Keep</button></div>`
    : html`<button class="linkish" style="align-self:flex-start" onClick=${() => setSure(true)}>Remove all facts</button>`;
}
