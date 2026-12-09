import './style.css'
import { supabase, configured } from './supabase.js'

const $ = s => document.querySelector(s)
const MN = ['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez']
// Feste Hotelfarbe: nach Reihenfolge der Anlage, Werte für hell/dunkel in style.css (--h0 … --h9)
const NCOL = 10
const hc = id => { const i = S.customers.findIndex(c => c.id === id); return 'var(--h' + ((i < 0 ? 0 : i) % NCOL) + ')' }
const dot = id => { const d = document.createElement('i'); d.className = 'hd'; d.style.background = hc(id); d.setAttribute('aria-hidden', 'true'); return d }
const VIEWS = ['load','config','login','reset','erfassen','eintraege','auswertung','kunden']
const APP_VIEWS = ['erfassen','eintraege','auswertung','kunden']

// Lokaler Zustand – gleiche Struktur wie in der ursprünglichen Version:
// customers: [{id,name,active}], entries: { 'customerId|YYYY-MM-DD': stunden }
let S = { customers: [], entries: {}, bills: {} }
let user = null
let loaded = false
let billsOk = false
let signUpMode = false
let pin = null // Kunde, der beim nächsten Öffnen von „Erfassen“ gewählt sein soll (auch inaktiv)
let recovering = /type=recovery/.test(location.hash)

const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10) }
const fmt = n => (+n).toLocaleString('de-DE', { maximumFractionDigits: 2 })
const fmtDate = s => { const [y, m, d] = s.split('-'); return d + '.' + m + '.' + y }
const name = id => (S.customers.find(c => c.id === id) || { name: '(unbekannt)' }).name
function say(el, t, bad) { el.textContent = t; el.className = bad ? 'err' : '' }
const errText = e => {
  const m = (e && (e.message || e.error_description)) || String(e)
  if (/Invalid login credentials/i.test(m)) return 'E-Mail oder Passwort falsch.'
  if (/Email not confirmed/i.test(m)) return 'Bitte bestätige zuerst deine E-Mail-Adresse.'
  if (/User already registered/i.test(m)) return 'Für diese E-Mail gibt es bereits ein Konto.'
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Keine Verbindung. Bitte später erneut versuchen.'
  return m
}

// ---------------------------------------------------------------- Daten

async function fetchAllEntries() {
  const out = [], page = 1000
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase.from('entries')
      .select('customer_id,day,hours').order('day').range(from, from + page - 1)
    if (error) throw error
    out.push(...data)
    if (data.length < page) return out
  }
}

async function loadAll() {
  const [c, e] = await Promise.all([
    supabase.from('customers').select('id,name,active').order('created_at'),
    fetchAllEntries()
  ])
  if (c.error) throw c.error
  S.customers = c.data
  S.entries = {}
  e.forEach(r => { S.entries[r.customer_id + '|' + r.day] = Number(r.hours) })
  // Abrechnungsstatus; fehlt die Tabelle noch (SQL nicht ausgeführt), läuft die App ohne ihn weiter
  const b = await supabase.from('billings').select('customer_id,month,hours,sent_at')
  billsOk = !b.error
  S.bills = {}
  if (billsOk) b.data.forEach(r => { S.bills[r.customer_id + '|' + r.month] = { hours: Number(r.hours), sent_at: r.sent_at } })
  loaded = true
}

// ---------------------------------------------------------------- Navigation

function show(v) {
  VIEWS.forEach(n => { $('#v-' + n).hidden = n !== v })
  $('#nav').hidden = !APP_VIEWS.includes(v)
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.v === v))
  if (v === 'erfassen') renderForm()
  if (v === 'eintraege') renderList()
  if (v === 'auswertung') renderStats()
  if (v === 'kunden') { openCust = null; renderCust() }
  window.scrollTo(0, 0)
}

// ---------------------------------------------------------------- Erfassen

function renderForm() {
  // Zuletzt gewählter Kunde (pro Gerät und Benutzer gemerkt), falls noch aktiv
  const last = lastCust(), lastOk = S.customers.some(c => c.id === last && c.active)
  const sel = $('#cs'), want = pin || sel.value || (lastOk ? last : ''); pin = null; sel.textContent = ''
  // Nur aktive Kunden zur Auswahl – außer ein inaktiver wurde aus den Einträgen heraus geöffnet
  const opts = S.customers.filter(c => c.active || c.id === want)
  opts.forEach(c => { const o = document.createElement('option'); o.value = c.id; o.textContent = c.name + (c.active ? '' : ' (inaktiv)'); sel.appendChild(o) })
  if (opts.some(c => c.id === want)) sel.value = want
  const has = opts.length > 0
  $('#csd').style.background = hc(sel.value)
  $('#noc').hidden = has; $('#form').hidden = !has
  $('#noct').textContent = S.customers.length ? 'Es gibt keinen aktiven Kunden. Aktiviere einen Kunden oder lege einen neuen an.' : 'Es gibt noch keinen Kunden. Lege zuerst einen Kunden an.'
  if (!$('#dt').value) $('#dt').value = today()
  loadVal()
}
const LAST_KEY = () => 'stunden.lastCust.' + (user ? user.id : '')
function lastCust() { try { return localStorage.getItem(LAST_KEY()) } catch (e) { return null } }
function rememberCust(id) { try { localStorage.setItem(LAST_KEY(), id) } catch (e) {} }

// Datumszeile: Wochentag + Datum anzeigen, Heute/Gestern markieren
const isoDay = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
function addDays(s, n) { const [y, m, d] = s.split('-').map(Number); return isoDay(new Date(y, m - 1, d + n)) }
function setDay(d) { $('#dt').value = d; loadVal() }
function syncDay() {
  const d = $('#dt').value, t = today(), y = addDays(t, -1)
  const [yy, mm, dd] = d.split('-').map(Number)
  $('#dlab').textContent = ['So','Mo','Di','Mi','Do','Fr','Sa'][new Date(yy, mm - 1, dd).getDay()] + ', ' + fmtDate(d)
  $('#dtoday').setAttribute('aria-pressed', d === t); $('#dyest').setAttribute('aria-pressed', d === y)
}

function loadVal() {
  if (!$('#dt').value) $('#dt').value = today()
  syncDay()
  const v = S.entries[$('#cs').value + '|' + $('#dt').value]
  $('#hr').value = v === undefined ? '' : v
  syncSave(true)
  renderWeek()
}

// Wochenleiste unter Speichern: Mo–So der Woche des gewählten Tages, darunter die Einträge dieses Tages
let wswipe = 0
function renderWeek() {
  const sel = $('#dt').value, t = today(), box = $('#week'); if (!sel) return
  const [y, m, d] = sel.split('-').map(Number), wd = (new Date(y, m - 1, d).getDay() + 6) % 7
  const mon = addDays(sel, -wd), days = Array.from({ length: 7 }, (_, i) => addDays(mon, i))
  const byDay = {}; let wsum = 0
  days.forEach(day => { byDay[day] = [] })
  Object.keys(S.entries).forEach(k => { const [c, day] = k.split('|'); if (byDay[day]) { byDay[day].push(c); wsum += S.entries[k] } })
  const ord = id => S.customers.findIndex(c => c.id === id)
  Object.values(byDay).forEach(a => a.sort((p, q) => ord(p) - ord(q)))
  const sumOf = day => byDay[day].reduce((a, c) => a + S.entries[c + '|' + day], 0)
  const h1 = v => v ? (+v).toLocaleString('de-DE', { maximumFractionDigits: 1 }) : '–'

  box.textContent = ''
  const head = document.createElement('div'); head.className = 'whead'
  head.innerHTML = '<span><span></span> <span class="whint">· wischen für andere Woche</span></span><b></b>'
  head.children[0].children[0].textContent = 'KW ' + isoWeek(sel); head.children[1].textContent = fmt(wsum) + ' h'
  box.appendChild(head)

  // Wischen nach links/rechts: eine Woche vor/zurück (gleicher Wochentag)
  const strip = document.createElement('div'); strip.className = 'wstrip' + (wswipe > 0 ? ' sl' : wswipe < 0 ? ' sr' : ''); wswipe = 0
  let tx = null, ty = 0
  strip.addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY }, { passive: true })
  strip.addEventListener('touchend', e => {
    if (tx === null) return
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    e.preventDefault()
    wswipe = dx < 0 ? 1 : -1
    setDay(addDays(sel, dx < 0 ? 7 : -7))
  })
  days.forEach((day, i) => {
    const b = document.createElement('button'); b.type = 'button'
    b.className = 'wday' + (day === sel ? ' on' : '') + (day > t ? ' fu' : '') + (day === t ? ' td' : '')
    const s1 = sumOf(day)
    b.setAttribute('aria-label', ['Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag','Sonntag'][i] + ' ' + fmtDate(day) + ': ' + (s1 ? fmt(s1) + ' Stunden' : 'nichts erfasst'))
    if (day === sel) b.setAttribute('aria-current', 'date')
    b.innerHTML = '<span class="w"></span><span class="h"></span><span class="bar"></span>'
    b.querySelector('.w').textContent = ['Mo','Di','Mi','Do','Fr','Sa','So'][i]
    b.querySelector('.h').textContent = h1(s1)
    byDay[day].forEach(c => { const seg = document.createElement('i'); seg.style.flex = S.entries[c + '|' + day] + ' 1 0'; seg.style.background = hc(c); b.querySelector('.bar').appendChild(seg) })
    b.onclick = () => setDay(day)
    strip.appendChild(b)
  })
  box.appendChild(strip)

  const dh = document.createElement('div'); dh.className = 'whead sm'
  dh.innerHTML = '<span></span><span class="mut"></span>'
  dh.children[0].textContent = dayLabel(sel); dh.children[1].textContent = sumOf(sel) ? fmt(sumOf(sel)) + ' h' : ''
  box.appendChild(dh)
  if (!byDay[sel].length) { const p = document.createElement('p'); p.className = 'mut wnone'; p.textContent = 'An diesem Tag ist noch nichts erfasst.'; box.appendChild(p); return }
  const ul = document.createElement('ul'); ul.className = 'wlist'
  byDay[sel].forEach(c => {
    const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.className = 'row'
    b.innerHTML = '<span class="cn"></span><b></b>'
    b.querySelector('.cn').textContent = name(c); b.querySelector('.cn').prepend(dot(c))
    b.querySelector('b').textContent = fmt(S.entries[c + '|' + sel]) + ' h'
    if (c === $('#cs').value) b.classList.add('cur')
    b.setAttribute('aria-label', name(c) + ', ' + fmt(S.entries[c + '|' + sel]) + ' Stunden, ins Formular laden')
    b.onclick = () => {
      if ([...$('#cs').options].some(o => o.value === c)) { $('#cs').value = c; $('#csd').style.background = hc(c); loadVal() }
      else { pin = c; renderForm() }
    }
    li.appendChild(b); ul.appendChild(li)
  })
  box.appendChild(ul)
}
// Leer/0 bei vorhandenem Eintrag = löschen: Knopf sagt das deutlich. Ohne Eintrag gibt es nichts zu speichern.
// withMsg: Hinweis unter dem Knopf passend zum Zustand neu schreiben (nicht nach dem Speichern)
function syncSave(withMsg) {
  const raw = String($('#hr').value).replace(',', '.').trim(), btn = $('#sv'), d = $('#dt').value
  const zero = !$('#hr').validity.badInput && (raw === '' || parseFloat(raw) === 0)
  const v = S.entries[$('#cs').value + '|' + d], has = v !== undefined
  const del = zero && has
  btn.textContent = del ? 'Eintrag löschen' : 'Speichern'
  btn.classList.toggle('danger', del)
  btn.disabled = zero && !has
  if (!withMsg) return
  const t = []
  if (d > today()) t.push('Achtung: Dieser Tag liegt in der Zukunft.')
  if (has) t.push('Bereits erfasst: ' + fmt(v) + ' h. ' + (del ? '„Eintrag löschen“ entfernt ihn.' : 'Speichern überschreibt.'))
  say($('#msg'), t.join(' '))
}
function step(d) {
  let v = parseFloat(String($('#hr').value).replace(',', '.')); if (isNaN(v)) v = 0
  $('#hr').value = Math.min(24, Math.max(0, Math.round((v + d) * 4) / 4))
  syncSave(true)
}
// Meldung mit „Rückgängig“-Knopf nach dem Löschen
function sayUndo(text, undo) {
  const m = $('#msg'); say(m, text + ' ')
  const b = document.createElement('button'); b.type = 'button'; b.className = 'link undo'; b.textContent = 'Rückgängig'
  b.onclick = async () => {
    b.disabled = true
    try { await undo() } catch (e) { b.disabled = false; say(m, 'Rückgängig fehlgeschlagen: ' + errText(e), 1) }
  }
  m.appendChild(b)
}
async function saveEntry() {
  const raw = String($('#hr').value).replace(',', '.').trim(), c = $('#cs').value, d = $('#dt').value
  if (!c || !d) return say($('#msg'), 'Bitte Kunde und Tag wählen.', 1)
  // Ungültige Eingabe liefert value '' – darf nicht als „leer = löschen“ gelten
  if ($('#hr').validity.badInput) return say($('#msg'), 'Bitte eine Zahl zwischen 0 und 24 eingeben.', 1)
  const v = raw === '' ? 0 : Math.round(parseFloat(raw) * 100) / 100
  if (isNaN(v) || v < 0 || v > 24) return say($('#msg'), 'Bitte eine Zahl zwischen 0 und 24 eingeben.', 1)
  const k = c + '|' + d, btn = $('#sv'), prev = S.entries[k]
  if (v === 0 && prev === undefined) return syncSave()
  rememberCust(c)
  btn.disabled = true; say($('#msg'), v === 0 ? 'Löscht …' : 'Speichert …')
  try {
    const res = v === 0
      ? await supabase.from('entries').delete().eq('customer_id', c).eq('day', d)
      : await supabase.from('entries').upsert({ customer_id: c, day: d, hours: v }, { onConflict: 'customer_id,day' })
    if (res.error) throw res.error
    if (v === 0) delete S.entries[k]; else S.entries[k] = v
    if (v === 0) sayUndo('Gelöscht: ' + fmt(prev) + ' h am ' + fmtDate(d) + ' für ' + name(c) + '.', async () => {
      const { error } = await supabase.from('entries').upsert({ customer_id: c, day: d, hours: prev }, { onConflict: 'customer_id,day' })
      if (error) throw error
      S.entries[k] = prev
      if ($('#cs').value === c && $('#dt').value === d) $('#hr').value = prev
      syncSave(); renderWeek(); say($('#msg'), 'Wiederhergestellt: ' + fmt(prev) + ' h am ' + fmtDate(d) + ' für ' + name(c) + '.')
    })
    else { say($('#msg'), 'Gespeichert: ' + fmt(v) + ' h am ' + fmtDate(d) + ' für ' + name(c) + '.'); $('#msg').className = 'ok' }
  } catch (e) {
    say($('#msg'), (v === 0 ? 'Nicht gelöscht: ' : 'Nicht gespeichert: ') + errText(e), 1)
  } finally { syncSave(); renderWeek() }
}

// ---------------------------------------------------------------- Einträge

const WD = ['So','Mo','Di','Mi','Do','Fr','Sa']
const MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember']
const dObj = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const dayLabel = s => WD[dObj(s).getDay()] + ' ' + s.slice(8, 10) + '.' + s.slice(5, 7) + '.'
const monthLabel = m => MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4)
// ISO-Kalenderwoche
function isoWeek(s) {
  const d = dObj(s); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7)
  const w1 = new Date(d.getFullYear(), 0, 4)
  return 1 + Math.round(((d - w1) / 864e5 - 3 + (w1.getDay() + 6) % 7) / 7)
}
let filt = null // Kunde, auf den die Einträge-Liste gefiltert ist

function shiftMonth(n) {
  const [y, m] = $('#mo').value.split('-').map(Number), d = new Date(y, m - 1 + n, 1)
  $('#mo').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); renderList()
}

function shareText(c, m, keys) {
  const lines = keys.map(k => dayLabel(k.split('|')[1]) + ' – ' + fmt(S.entries[k]) + ' h')
  const sum = keys.reduce((a, k) => a + S.entries[k], 0)
  return 'Stunden ' + name(c) + ' – ' + monthLabel(m) + '\n\n' + lines.join('\n') + '\n\nSumme: ' + fmt(sum) + ' h'
}
// Abrechnen: Vorschau zeigen, dann teilen; nach erfolgreichem Teilen automatisch als gesendet markieren
const r2 = v => Math.round(v * 100) / 100
function billState(c, m, total) {
  const b = S.bills[c + '|' + m]
  if (!b) return { st: 'open' }
  return r2(b.hours) === r2(total) ? { st: 'sent', b } : { st: 'changed', b }
}
function openBill(c, m, keys) {
  const dlg = $('#bsheet'), text = shareText(c, m, keys)
  $('#bstitle').textContent = name(c) + ' · ' + monthLabel(m)
  $('#bspre').textContent = text
  $('#bsgo').textContent = navigator.share ? 'Teilen' : 'Kopieren'
  $('#bsgo').onclick = async () => {
    let done = false
    if (navigator.share) {
      try { await navigator.share({ title: 'Stunden ' + name(c) + ' – ' + monthLabel(m), text }); done = true }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    if (!done) {
      try { await navigator.clipboard.writeText(text); done = true }
      catch (e) { dlg.close(); return say($('#shmsg'), 'Teilen ist hier nicht möglich.', 1) }
    }
    dlg.close()
    await markSent(c, m, keys.reduce((a, k) => a + S.entries[k], 0), navigator.share ? 'Gesendet' : 'Kopiert')
  }
  $('#bsno').onclick = () => dlg.close()
  dlg.showModal()
}
async function markSent(c, m, hours, verb) {
  const msg = $('#shmsg'), k = c + '|' + m, prev = S.bills[k]
  if (!billsOk) return say(msg, verb + '. Den Status „gesendet“ zeigt die App, sobald die neue Datenbanktabelle eingerichtet ist.')
  const { data, error } = await supabase.from('billings').upsert({ customer_id: c, month: m, hours: r2(hours), sent_at: new Date().toISOString() }, { onConflict: 'customer_id,month' }).select('hours,sent_at').single()
  if (error) return say(msg, verb + ', aber der Status konnte nicht gespeichert werden: ' + errText(error), 1)
  S.bills[k] = { hours: Number(data.hours), sent_at: data.sent_at }
  renderList()
  say(msg, verb + ': ' + name(c) + ', ' + monthLabel(m) + '. Als gesendet markiert. ')
  const u = document.createElement('button'); u.type = 'button'; u.className = 'link undo'; u.textContent = 'Rückgängig'
  u.onclick = async () => {
    u.disabled = true
    const res = prev
      ? await supabase.from('billings').upsert({ customer_id: c, month: m, hours: prev.hours, sent_at: prev.sent_at }, { onConflict: 'customer_id,month' })
      : await supabase.from('billings').delete().eq('customer_id', c).eq('month', m)
    if (res.error) { u.disabled = false; return say(msg, 'Rückgängig fehlgeschlagen: ' + errText(res.error), 1) }
    if (prev) S.bills[k] = prev; else delete S.bills[k]
    renderList(); say(msg, 'Markierung zurückgenommen.')
  }
  msg.appendChild(u)
}
const fmtShort = iso => { const d = new Date(iso); return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' }

// Hinweis oben: Vormonat mit offenen Hotels
function renderBillBanner() {
  const ban = $('#bban'), pm = addDays(today().slice(0, 7) + '-01', -1).slice(0, 7)
  const byC = {}
  Object.keys(S.entries).forEach(k => { const [c, d] = k.split('|'); if (d.startsWith(pm)) byC[c] = (byC[c] || 0) + S.entries[k] })
  const ids = Object.keys(byC), open = ids.filter(c => billState(c, pm, byC[c]).st !== 'sent')
  ban.hidden = !billsOk || !open.length || $('#mo').value === pm
  if (ban.hidden) return
  ban.querySelector('b').textContent = MONTHS[+pm.slice(5, 7) - 1] + ' abrechnen'
  ban.querySelector('.sub').textContent = open.length + ' von ' + ids.length + (ids.length === 1 ? ' Hotel offen' : ' Hotels offen')
  ban.onclick = () => { $('#mo').value = pm; filt = null; renderList() }
}

function renderList() {
  if (!$('#mo').value) $('#mo').value = today().slice(0, 7)
  const m = $('#mo').value
  $('#mlab').textContent = monthLabel(m)
  const all = Object.keys(S.entries).filter(k => k.split('|')[1].startsWith(m))
    .sort((a, b) => a.split('|')[1].localeCompare(b.split('|')[1]) || name(a.split('|')[0]).localeCompare(name(b.split('|')[0])))
  const byC = {}; all.forEach(k => { const c = k.split('|')[0]; (byC[c] = byC[c] || []).push(k) })
  if (filt && !byC[filt]) filt = null
  const sum = ks => ks.reduce((a, k) => a + S.entries[k], 0)

  // Karten je Kunde: Monatssumme, Antippen filtert, Teilen
  const cards = $('#cards'); cards.textContent = ''; say($('#shmsg'), ''); renderBillBanner()
  if (!all.length) { const p = document.createElement('p'); p.className = 'mut'; p.textContent = 'Keine Einträge im ' + monthLabel(m) + '.'; cards.appendChild(p) }
  Object.keys(byC).sort((a, b) => sum(byC[b]) - sum(byC[a])).forEach(c => {
    const ks = byC[c], card = document.createElement('div'), pick = document.createElement('button'), sh = document.createElement('button'), tot = sum(ks)
    card.className = 'card' + (filt === c ? ' on' : '')
    pick.type = 'button'; pick.className = 'pick'; pick.setAttribute('aria-pressed', filt === c)
    pick.innerHTML = '<span class="n"></span><span class="d"></span><b></b>'
    pick.querySelector('.n').textContent = name(c); pick.querySelector('.n').prepend(dot(c))
    pick.querySelector('.d').textContent = ks.length + (ks.length === 1 ? ' Tag' : ' Tage')
    pick.querySelector('b').textContent = fmt(sum(ks)) + ' h'
    pick.onclick = () => { filt = filt === c ? null : c; renderList() }
    // Abrechnungszeile: offen / gesendet / geändert seit Senden
    const bs = billState(c, m, tot), past = m < today().slice(0, 7), row = document.createElement('div'), st = document.createElement('span')
    row.className = 'bill'
    if (!billsOk) st.textContent = ''
    else if (bs.st === 'open') { st.className = 'mut'; st.textContent = past ? 'Offen' : 'Monat läuft noch' }
    else if (bs.st === 'sent') { st.className = 'sent'; st.textContent = '✓ Gesendet ' + fmtShort(bs.b.sent_at) }
    else { st.className = 'chg'; st.textContent = 'Geändert seit Senden (vorher ' + fmt(bs.b.hours) + ' h)' }
    sh.type = 'button'
    sh.className = (billsOk && past && bs.st !== 'sent') ? 'primary sm share' : 'sec share'
    sh.textContent = !billsOk ? 'Teilen' : bs.st === 'open' ? 'Abrechnen' : bs.st === 'sent' ? 'Erneut' : 'Neu senden'
    sh.setAttribute('aria-label', sh.textContent + ': ' + name(c) + ', ' + monthLabel(m))
    sh.onclick = () => openBill(c, m, ks)
    row.appendChild(st); row.appendChild(sh)
    card.appendChild(pick); card.appendChild(row); cards.appendChild(card)
  })
  if (Object.keys(byC).length > 1) {
    const r = document.createElement('div'); r.className = 'tot all'; r.innerHTML = '<span>Summe ' + MONTHS[+m.slice(5, 7) - 1] + '</span><b></b>'
    r.querySelector('b').textContent = fmt(sum(all)) + ' h'; cards.appendChild(r)
  }

  const f = $('#filt'); f.hidden = !filt; f.textContent = ''
  if (filt) {
    const t = document.createElement('span'); t.textContent = 'Nur ' + name(filt)
    const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Alle zeigen'
    b.onclick = () => { filt = null; renderList() }
    f.appendChild(t); f.appendChild(b)
  }

  // Tage, nach Kalenderwoche gegliedert
  const list = $('#list'); list.textContent = ''
  let ul = null, wk = null
  ;(filt ? byC[filt] : all).forEach(k => {
    const [c, d] = k.split('|'), w = isoWeek(d)
    if (w !== wk) {
      wk = w; const h = document.createElement('h2'); h.className = 'kw'; h.textContent = 'KW ' + w; list.appendChild(h)
      ul = document.createElement('ul'); list.appendChild(ul)
    }
    const li = document.createElement('li'), b = document.createElement('button')
    b.className = 'row'; b.innerHTML = '<span class="dt"></span><span class="cn"></span><b></b><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>'
    b.querySelector('.dt').textContent = dayLabel(d)
    b.querySelector('.cn').textContent = filt ? '' : name(c); if (!filt) b.querySelector('.cn').prepend(dot(c))
    b.querySelector('b').textContent = fmt(S.entries[k]) + ' h'
    b.setAttribute('aria-label', dayLabel(d) + ', ' + name(c) + ', ' + fmt(S.entries[k]) + ' Stunden, bearbeiten')
    b.onclick = () => { $('#dt').value = d; pin = c; show('erfassen') }
    li.appendChild(b); ul.appendChild(li)
  })
}

// ---------------------------------------------------------------- Auswertung

function renderStats() {
  const ys = [...new Set(Object.keys(S.entries).map(k => k.split('|')[1].slice(0, 4)).concat([today().slice(0, 4)]))].sort().reverse()
  const sel = $('#yr'), cur = sel.value; sel.textContent = ''
  ys.forEach(y => { const o = document.createElement('option'); o.value = o.textContent = y; sel.appendChild(o) })
  if (ys.includes(cur)) sel.value = cur
  const y = sel.value, M = Array.from({ length: 12 }, () => ({})), perC = {}; let all = 0
  Object.keys(S.entries).forEach(k => {
    const [c, d] = k.split('|'); if (d.slice(0, 4) !== y) return
    const i = +d.slice(5, 7) - 1, h = S.entries[k]; M[i][c] = (M[i][c] || 0) + h; perC[c] = (perC[c] || 0) + h; all += h
  })
  const tots = M.map(m => Object.values(m).reduce((a, b) => a + b, 0)), max = Math.max(1, ...tots)
  const yse = $('#ysum'); yse.textContent = ''; yse.classList.toggle('mut', !all)
  if (all) { const b = document.createElement('b'); b.textContent = fmt(all); yse.appendChild(b); yse.append(' Stunden in ' + y) }
  else yse.textContent = 'Keine Einträge in ' + y + '.'
  const ch = $('#mch'); ch.textContent = ''
  MN.forEach((n, i) => {
    const col = document.createElement('button')
    col.className = 'col'; col.setAttribute('aria-label', n + ' ' + y + ': ' + fmt(tots[i]) + ' Stunden')
    // Monatswert mit einer Kommastelle; ab 100 h ganzzahlig, sonst zu breit für die Spalte
    const v = document.createElement('span'); v.className = 'v'; v.textContent = !tots[i] ? '' : tots[i] < 100 ? (+tots[i]).toLocaleString('de-DE', { maximumFractionDigits: 1 }) : Math.round(tots[i])
    const bar = document.createElement('div'); bar.className = 'bar'; bar.style.height = Math.round(tots[i] / max * 140) + 'px'
    S.customers.forEach((c, ci) => { const h = M[i][c.id]; if (!h) return; const s = document.createElement('i'); s.style.flex = h + ' 1 0'; s.style.background = hc(c.id); bar.appendChild(s) })
    const l = document.createElement('span'); l.className = 'l'; l.textContent = n
    col.appendChild(v); col.appendChild(bar); col.appendChild(l)
    col.onclick = () => { $('#mo').value = y + '-' + String(i + 1).padStart(2, '0'); show('eintraege') }
    ch.appendChild(col)
  })
  const cb = $('#cbar'); cb.textContent = ''
  const list = S.customers.map((c, ci) => ({ c, ci, h: perC[c.id] || 0 })).filter(x => x.h > 0).sort((a, b) => b.h - a.h)
  if (!list.length) { const p = document.createElement('p'); p.className = 'mut'; p.textContent = 'Keine Daten für ' + y + '.'; cb.appendChild(p) }
  list.forEach(x => {
    const r = document.createElement('div'); r.className = 'cr'
    r.innerHTML = '<div class="t"><span><i class="d"></i><span class="n"></span></span><b></b></div><div class="tr"><i></i></div>'
    r.querySelector('.d').style.background = hc(x.c.id)
    r.querySelector('.n').textContent = x.c.name; r.querySelector('b').textContent = fmt(x.h) + ' h'
    const f = r.querySelector('.tr i'); f.style.width = (x.h / list[0].h * 100) + '%'; f.style.background = hc(x.c.id)
    cb.appendChild(r)
  })
}

// ---------------------------------------------------------------- Kunden

let openCust = null // Kunde, der gerade zum Bearbeiten aufgeklappt ist

// Ruhige Zeile; Antippen klappt Bearbeiten auf (Name ändern, aktiv/inaktiv)
function custRow(c) {
  const li = document.createElement('li'); li.className = 'cust' + (c.active ? '' : ' off')
  if (openCust !== c.id) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'crow'
    b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-label', c.name + ' bearbeiten')
    const n = document.createElement('span'); n.className = 'cn'; n.textContent = c.name
    b.appendChild(dot(c.id)); b.appendChild(n)
    b.insertAdjacentHTML('beforeend', '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>')
    b.onclick = () => { openCust = c.id; say($('#cmsg'), ''); renderCust(); const f = $('#ced'); if (f) f.focus() }
    li.appendChild(b); return li
  }
  li.classList.add('open')
  const close = () => { openCust = null; renderCust() }
  const ed = document.createElement('div'); ed.className = 'cedit'
  ed.innerHTML = '<label>Name<span class="cnw"><input type="text" id="ced" autocomplete="off"></span></label>'
    + '<div class="cbtn"><button type="button" class="primary sm">Speichern</button><button type="button" class="sec">Abbrechen</button></div>'
    + '<div class="ctog"><button type="button" class="link"></button><span class="mut"></span></div>'
  const i = ed.querySelector('input'); i.value = c.name
  ed.querySelector('.cnw').prepend(dot(c.id))
  const [sv, cc] = ed.querySelectorAll('.cbtn button'), t = ed.querySelector('.ctog button')
  const save = async () => {
    const v = i.value.trim()
    if (!v) return say($('#cmsg'), 'Der Name darf nicht leer sein.', 1)
    if (v === c.name) return close()
    sv.disabled = true
    const { error } = await supabase.from('customers').update({ name: v }).eq('id', c.id)
    sv.disabled = false
    if (error) return say($('#cmsg'), 'Umbenennen fehlgeschlagen: ' + errText(error), 1)
    const old = c.name; c.name = v; close(); say($('#cmsg'), '„' + old + '“ heißt jetzt „' + v + '“.')
  }
  sv.onclick = save; cc.onclick = close
  i.onkeydown = e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') close() }
  t.textContent = c.active ? 'Inaktiv setzen' : 'Aktivieren'
  ed.querySelector('.ctog .mut').textContent = c.active ? 'Erscheint dann nicht mehr beim Erfassen.' : 'Erscheint wieder beim Erfassen.'
  t.onclick = async () => {
    t.disabled = true
    const { error } = await supabase.from('customers').update({ active: !c.active }).eq('id', c.id)
    if (error) { t.disabled = false; return say($('#cmsg'), 'Ändern fehlgeschlagen: ' + errText(error), 1) }
    c.active = !c.active; close(); say($('#cmsg'), c.name + (c.active ? ' ist wieder aktiv.' : ' ist jetzt inaktiv.'))
  }
  li.appendChild(ed); return li
}
function renderCust() {
  const on = S.customers.filter(c => c.active), off = S.customers.filter(c => !c.active)
  const ul = $('#cl'); ul.textContent = ''; on.forEach(c => ul.appendChild(custRow(c)))
  const il = $('#icl'); il.textContent = ''; off.forEach(c => il.appendChild(custRow(c)))
  $('#inact').hidden = !off.length
  $('#who').textContent = user ? 'Angemeldet als ' + user.email : ''
}
async function addCust() {
  const v = $('#nn').value.trim(), m = $('#cmsg')
  if (!v) return say(m, 'Bitte einen Namen eingeben.', 1)
  $('#na').disabled = true
  const { data, error } = await supabase.from('customers').insert({ name: v }).select('id,name,active').single()
  $('#na').disabled = false
  if (error) return say(m, errText(error), 1)
  S.customers.push(data)
  $('#nn').value = ''; say(m, ''); renderCust()
}

// ---------------------------------------------------------------- Sicherung

function backup() {
  const t = JSON.stringify(S), ta = $('#bk'); ta.value = t
  const ok = () => say($('#bmsg'), 'Sicherung kopiert.')
  const fail = () => { ta.select(); say($('#bmsg'), 'Text markiert. Bitte manuell kopieren.') }
  try { navigator.clipboard.writeText(t).then(ok, fail) } catch (e) { fail() }
}

// Importiert eine Sicherung (auch aus der alten localStorage-Version).
// Kunden werden über den Namen zugeordnet, fehlende werden angelegt.
// Einträge am selben Tag/Kunden werden überschrieben.
async function restore() {
  const m = $('#bmsg')
  let p
  try {
    p = JSON.parse($('#bk').value)
    if (!p || !Array.isArray(p.customers) || !p.entries || typeof p.entries !== 'object') throw 0
  } catch (e) { return say(m, 'Der Text ist keine gültige Sicherung.', 1) }

  // Vorher sagen, was passiert: wie viele bestehende Einträge überschrieben würden
  const byName = {}; S.customers.forEach(c => { byName[c.name.toLowerCase()] = c.id })
  const oldName = {}; p.customers.forEach(c => { oldName[c.id] = String(c.name || '').trim().toLowerCase() })
  const keys = Object.keys(p.entries)
  const over = keys.filter(k => { const [oc, d] = k.split('|'), id = byName[oldName[oc]]; return id && S.entries[id + '|' + d] !== undefined }).length
  if (!confirm('Sicherung mit ' + keys.length + ' Einträgen importieren?' + (over ? '\n\n' + over + ' bestehende Einträge werden dabei überschrieben.' : ''))) return say(m, 'Import abgebrochen.')

  const btn = $('#rs'); btn.disabled = true; say(m, 'Importiert …')
  try {
    const idMap = {}
    for (const c of p.customers) {
      const nm = String(c.name || '').trim(); if (!nm) continue
      let hit = S.customers.find(x => x.name.toLowerCase() === nm.toLowerCase())
      if (!hit) {
        const { data, error } = await supabase.from('customers').insert({ name: nm }).select('id,name,active').single()
        if (error) throw error
        S.customers.push(data); hit = data
      }
      idMap[c.id] = hit.id
    }
    const rows = []
    Object.entries(p.entries).forEach(([k, h]) => {
      const [oc, d] = k.split('|'), cid = idMap[oc], v = Math.round(Number(h) * 100) / 100
      if (cid && /^\d{4}-\d{2}-\d{2}$/.test(d) && v > 0 && v <= 24) rows.push({ customer_id: cid, day: d, hours: v })
    })
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from('entries').upsert(rows.slice(i, i + 500), { onConflict: 'customer_id,day' })
      if (error) throw error
    }
    await loadAll(); renderCust()
    say(m, 'Importiert: ' + Object.keys(idMap).length + ' Kunden, ' + rows.length + ' Einträge.')
  } catch (e) {
    say(m, 'Import fehlgeschlagen: ' + errText(e), 1)
  } finally { btn.disabled = false }
}

// ---------------------------------------------------------------- Login

function setLoginMode(up) {
  signUpMode = up
  $('#lb').textContent = up ? 'Konto erstellen' : 'Anmelden'
  $('#ltog').textContent = up ? 'Schon ein Konto? Anmelden' : 'Noch kein Konto? Registrieren'
  $('#lmode').textContent = up ? 'Neues Konto erstellen.' : 'Melde dich an, um deine Stunden zu erfassen.'
  $('#lp').autocomplete = up ? 'new-password' : 'current-password'
  $('#lfgt').hidden = up
  say($('#lmsg'), '')
}
async function submitLogin(ev) {
  ev.preventDefault()
  const email = $('#le').value.trim(), password = $('#lp').value, m = $('#lmsg'), btn = $('#lb')
  btn.disabled = true; say(m, signUpMode ? 'Konto wird erstellt …' : 'Anmeldung …')
  try {
    if (signUpMode) {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } })
      if (error) throw error
      if (!data.session) say(m, 'Fast geschafft: Bitte bestätige deine E-Mail über den Link, den wir dir geschickt haben.')
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
    }
  } catch (e) { say(m, errText(e), 1) } finally { btn.disabled = false }
}
async function forgot() {
  const email = $('#le').value.trim(), m = $('#lmsg')
  if (!email) return say(m, 'Bitte zuerst die E-Mail-Adresse eingeben.', 1)
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
  say(m, error ? errText(error) : 'Wenn ein Konto existiert, haben wir dir einen Link zum Zurücksetzen geschickt.', !!error)
}
async function submitReset(ev) {
  ev.preventDefault()
  const { error } = await supabase.auth.updateUser({ password: $('#rp').value })
  if (error) return say($('#rmsg'), errText(error), 1)
  $('#rp').value = ''; recovering = false; await enterApp()
}

async function enterApp() {
  show('load')
  try {
    if (!loaded) await loadAll()
    show(recovering ? 'reset' : 'erfassen')
  } catch (e) {
    show('login'); say($('#lmsg'), 'Daten konnten nicht geladen werden: ' + errText(e), 1)
  }
}

// ---------------------------------------------------------------- Start

function bind() {
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => show(b.dataset.v))
  $('#goc').onclick = () => show('kunden')
  $('#cs').onchange = () => { $('#csd').style.background = hc($('#cs').value); rememberCust($('#cs').value); loadVal() }; $('#dt').onchange = loadVal
  $('#dtoday').onclick = () => setDay(today()); $('#dyest').onclick = () => setDay(addDays(today(), -1))
  $('#dprev').onclick = () => setDay(addDays($('#dt').value || today(), -1)); $('#dnext').onclick = () => setDay(addDays($('#dt').value || today(), 1))
  $('#mi').onclick = () => step(-.5); $('#pl').onclick = () => step(.5)
  $('#sv').onclick = saveEntry; $('#hr').oninput = () => syncSave(true); $('#mo').onchange = renderList; $('#mprev').onclick = () => shiftMonth(-1); $('#mnext').onclick = () => shiftMonth(1); $('#yr').onchange = renderStats
  $('#na').onclick = addCust; $('#nn').onkeydown = e => { if (e.key === 'Enter') addCust() }
  $('#cp').onclick = backup; $('#rs').onclick = restore
  $('#lf').onsubmit = submitLogin; $('#ltog').onclick = () => setLoginMode(!signUpMode); $('#lfgt').onclick = forgot
  $('#rf').onsubmit = submitReset
  $('#lo').onclick = () => { if (confirm('Wirklich abmelden?')) supabase.auth.signOut() }
}

let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return }
  // Nach mehr als 5 Minuten im Hintergrund: Erfassen neu aufbauen, damit keine alte Meldung stehen bleibt
  if (hiddenAt && Date.now() - hiddenAt > 5 * 60e3 && loaded && !$('#v-erfassen').hidden) renderForm()
})

if (!configured) {
  show('config')
} else {
  bind()
  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase empfiehlt, im Callback keine weiteren Supabase-Aufrufe direkt abzuwarten
    setTimeout(() => {
      if (event === 'PASSWORD_RECOVERY') { recovering = true; user = session?.user || null; return show('reset') }
      const nu = session?.user || null
      if (!nu) { user = null; loaded = false; S = { customers: [], entries: {}, bills: {} }; setLoginMode(false); return show('login') }
      const changed = !user || user.id !== nu.id
      user = nu
      // !loaded: nach einem Ladefehler muss eine erneute Anmeldung desselben Benutzers neu laden
      if ((changed || !loaded) && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) { loaded = false; enterApp() }
    }, 0)
  })
}
