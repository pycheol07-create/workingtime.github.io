// === js/staff-sale.js ===
// 직원출고(staff-sale.html, 2026-12-24) — 담당자가 상품을 찍어 금액(원가 + 부가세 10%)을 정리하고 저장·조회·엑셀.
//
// 읽는 것: mainConfig 1회(인원·내 이름) · 상품 DB(js/return-catalog.js) · 위치·재고 요약(ProductLoc) · 원가(ProductCost, 권한 location.cost 가 있을 때만)
//   · StaffSales 기간 조회(처음 = 최근 12개월 — 구매자 고르기 목록에도 쓴다). 구독(onSnapshot) 없음.
// 쓰는 것: StaffSales 만(transaction). 문서 id 는 새 건을 시작할 때 정한다 — 저장이 늦게 끝나 다시 눌러도 두 건이 되지 않는다.
// 권한 dash.staffSale 이 없으면 아무것도 읽지 않는다(permEnforce 가 warn 이면 page-gate 가 들여보내므로 여기서 다시 본다).
// ⚠️ 금액·이름을 콘솔·기기 저장(localStorage)에 남기지 않는다. 계정이 바뀌면 새로고침해 메모리의 원가를 버린다.
import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import {
    doc, getDoc, getDocsFromServer, collection, query, where, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { canFeature, currentPerm, onPerm } from './feature-gate.js?v=d4d2983d91c7-cda21766';
import { setShellContext, onBeforeLeave, leaveAlreadyConfirmed } from './app-shell-bridge.js?v=46a1a2e45ae0-82102f28';
import { memberNameFor } from './app-shell-data.js?v=de3b456ef5f4-43d8065b';
import { showConfirm, getActiveTeamMembers } from './utils.js?v=a4954994ca3e-a6b412f1';
import { S as PS, loadLoc, locOf, tsMs, fmtDateTime } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { ensureCatalog } from './return-catalog.js?v=9d3791d6be69-191a38c9';
import { loadAll as loadCosts, costOf, costMeta } from './product-cost-store.js?v=4bf010ecb46f-ca7856b7';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=25e0bc0396d2-21f87941';
import { stockFromLoc, isEtcSpot } from './lib/total-insp.js?v=43aae8977d51-a4419459';
import { hangulBarcodeHint } from './lib/supplies-io.js?v=bc94a259a987-f29708e5';
import { findOpenModal } from './lib/noti-popup.js?v=a01e8d07acd1-85d726e6';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { kstDate } from './lib/return-intake.js?v=d879450a1ffa-15cf9e53';
import {
    COL, FEATURE, QTY_MAX, UNIT_MAX, LINES_MAX, clean, splitCode, codeInNumber, isBad, isDate, won, unitOf, numIn, addLine, fillUnits, lineAmount, totals, checkSale, bodyOf, sameBody,
    rowOf, sortRows, peopleOf, findPeople, otherDepts, filterRows, byBuyer, byMonth, sheetsOf, fileName
} from './lib/staff-sale.js?v=2f0d577d3563-a987cfc0';

const { db, auth } = initializeFirebase();
const CONFIG_REF = doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig');
const TIMEOUT_MS = 15000;
const COST_OLD_MS = 3 * 86400000;
const SHOW_MAX = 200;                        // 내역에 그리는 건수(합계·엑셀은 전부)
const UNKNOWN_CODE_RE = /^S[0-9]{4,12}$/;    // 상품 DB 에 아직 없는 코드도 받는 모양(교환반품 스캔과 같음)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (e) => (e && (e.code || e.name)) || 'unknown';

let started = '';                // 시작한 계정 uid
let me = { email: '', name: '' };
let members = [];
let ready = false;               // 상품·위치·원가 읽기가 끝났나(그 전에 찍은 것은 줄 세워 기다린다)
let readyP = null;
let costOk = false;
let saving = false;
let asking = 0;
const rowsById = new Map();      // 읽은 기록(삭제 포함 안 함)
let range = null;                // 지난 기록 { from, to }
let loadSeq = 0;

const newId = () => doc(collection(db, COL)).id;
// 지금 만드는(고치는) 건. editing = { rev, body } 이면 고치는 중
// held = 찍었지만 넣지 못한 코드와 횟수 [{ t, n }](남아 있으면 저장을 막는다) · unsure = 저장했는데 결과를 모름
let cur = { id: newId(), editing: null, items: [], held: [], unsure: false };
let cands = [];
let autoDept = '';               // 이름을 고르며 저절로 채운 부서 — 이름을 바꾸면 비운다
let day = kstDate();             // 화면이 '오늘' 로 넣어 둔 날짜 — 밤새 켜 두면 rollDay 가 새 날짜로 바꾼다

const ask = async (msg, opts) => { asking++; try { return await showConfirm(msg, { enterOk: false, ...opts }); } finally { asking--; } };
let toastTimer = null;
function toast(msg, t = 2800) {
    const el = $('ss-toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), t);
}
const say = (id, text, kind = '') => { const el = $(id); el.textContent = text; el.className = `ss-msg ${kind}`; };
const rowsAll = () => [...rowsById.values()];
const people = () => peopleOf(rowsAll(), members);
const focusFind = () => { if (!$('ss-pane-input').hidden) $('ss-find').focus(); };

// ───────── 입력 ─────────
const formNow = () => ({ date: $('ss-date').value, name: $('ss-name').value, dept: $('ss-dept').value, items: cur.items, ezDone: $('ss-ez').checked });
/** 날이 바뀌었으면 '오늘' 로 넣어 둔 칸만 새 날짜로(사람이 고른 다른 날짜는 그대로) */
function rollDay() {
    const t = kstDate();
    if (t === day) return;
    if (!cur.editing && $('ss-date').value === day) $('ss-date').value = t;
    if ($('ss-to').value === day) $('ss-to').value = t;
    day = t;
}
/** 저장하지 않은 내용이 있나 */
function dirty() {
    if (finding || cur.held.length || cur.items.some(l => isBad(l))) return true;
    if (cur.editing) return !sameBody({ ...formNow(), name: clean($('ss-name').value), dept: clean($('ss-dept').value) }, cur.editing.body);
    return cur.items.length > 0 || !!clean($('ss-name').value);
}

function resetForm({ keepDate = false } = {}) {
    cur = { id: newId(), editing: null, items: [], held: [], unsure: false };
    rollDay();
    autoDept = '';
    $('ss-name').value = '';
    $('ss-dept').value = '';
    $('ss-ez').checked = false;
    if (!keepDate || !isDate($('ss-date').value)) $('ss-date').value = kstDate();
    clearFind();
    renderHeld();
    renderEditing();
    renderLines();
    renderPeople(false);
}
function renderEditing() {
    $('ss-editing').hidden = !cur.editing;
    if (cur.editing) $('ss-editing-text').textContent = '지난 기록을 고치는 중입니다. 이미 넣은 상품의 단가는 저장했던 값 그대로입니다.';
    $('ss-save').textContent = cur.editing ? '고친 내용 저장' : '저장';
    $('ss-clear').hidden = !!cur.editing;
}

function renderPeople(show) {
    const box = $('ss-people');
    const list = show ? findPeople(people(), $('ss-name').value) : [];
    box.hidden = !list.length;
    box.innerHTML = list.map(p => `<button type="button" class="ss-person" data-name="${esc(p.name)}" data-dept="${esc(p.dept)}">${esc(p.name)} <small>${esc(p.dept)}</small></button>`).join('');
    $('ss-depts').innerHTML = [...new Set(people().map(p => p.dept).filter(Boolean))].map(d => `<option value="${esc(d)}"></option>`).join('');
}
function pickPerson(name, dept) {
    $('ss-name').value = name;
    $('ss-dept').value = autoDept = dept;
    renderPeople(false);
    focusFind();
}

function spotText(c) {
    const L = locOf(c);
    const spots = ((L && L.spots) || []).filter(s => !isEtcSpot(s)).map(s => String(s[0] || '')).filter(Boolean);
    return spots.length ? spots[0] + (spots.length > 1 ? ` 외 ${spots.length - 1}` : '') : '-';
}
function stockText(c) {
    const s = stockFromLoc(locOf(c));
    return s.found ? won(s.qty) || '0' : '-';
}
const lineHtml = (l, isNew) => `<tr data-c="${esc(l.c)}"${isNew ? ' class="is-new"' : ''}>
    <td>${esc(l.n || '상품 DB에 없는 코드')}<small>${esc([l.o, l.c].filter(Boolean).join(' · '))}</small></td>
    <td class="nw">${esc(spotText(l.c))}</td>
    <td class="r">${esc(stockText(l.c))}</td>
    <td class="r"><input class="ss-input num-in q${isBad(l, 'q') ? ' bad' : ''}" data-k="q" type="text" inputmode="numeric" value="${esc(isBad(l, 'q') ? l.bad.q : l.q)}" aria-label="수량"></td>
    <td class="r"><input class="ss-input num-in${l.u == null || isBad(l, 'u') ? ' bad' : ''}" data-k="u" type="text" inputmode="numeric" value="${esc(isBad(l, 'u') ? l.bad.u : l.u == null ? '' : won(l.u))}" placeholder="직접 입력" aria-label="단가(부가세 포함)"><div class="ss-tag">${tagOf(l)}</div></td>
    <td class="r nw" data-amt>${amtOf(l)}</td>
    <td class="r"><button type="button" class="d-btn d-btn-sm" data-del aria-label="이 상품 빼기">빼기</button></td></tr>`;
const amtOf = (l) => (l.u == null || isBad(l) ? '-' : won(lineAmount(l)));
const tagOf = (l) => (isBad(l, 'u') ? '숫자가 아님' : l.u == null ? '원가 없음' : l.m ? '직접 입력' : '');
function renderLines(newCode = '') {
    $('ss-lines').innerHTML = cur.items.length ? cur.items.map(l => lineHtml(l, l.c === newCode)).join('')
        : '<tr><td colspan="7" class="ss-empty">상품 바코드를 찍으면 여기에 쌓입니다</td></tr>';
    renderTotal();
}
function renderTotal() {
    const t = totals(cur.items);
    $('ss-total').textContent = `${won(t.total)}원`;
    $('ss-total-n').textContent = t.n ? `${t.n}가지 ${won(t.qty)}개${t.noPrice ? ` · 단가 없는 상품 ${t.noPrice}가지` : ''}` : '';
}
/** 숫자 칸 하나를 고침 — 표를 다시 그리지 않는다(다음 칸으로 옮긴 커서가 사라지지 않게) */
function onNumber(input) {
    const tr = input.closest('tr');
    const i = cur.items.findIndex(l => l.c === tr.dataset.c);
    if (i < 0) return;
    const l = cur.items[i], k = input.dataset.k;
    const scanned = codeInNumber(input.value);
    const text = scanned ? scanned.head : clean(input.value);   // 숫자를 치고 바로 찍었으면 앞의 숫자는 이 칸, 코드는 상품으로
    const n = numIn(text, k === 'q' ? QTY_MAX : UNIT_MAX);
    const bad = { ...l.bad };
    say('ss-find-msg', '');
    say('ss-save-msg', '');
    let next = { ...l };
    const only = scanned && !text;                     // 칸에 바코드만 찍힘 — 칸은 전 상태 그대로
    if (!only) delete bad[k];
    if (only) { /* 그대로 */ }
    else if (k === 'u' && !text) next = { ...l, u: null, m: false };
    else if (n === null) {
        bad[k] = text;                                 // 친 글자를 남긴다 — 옛 값으로 되돌리면 고친 줄 알고 저장한다
        say('ss-find-msg', /^\d{8,}$/.test(text) ? '숫자 칸에 바코드가 찍힌 것 같습니다. 칸을 고친 뒤 상품 칸에서 다시 찍어 주세요.' : k === 'q' ? `수량은 1~${QTY_MAX} 숫자로 넣어 주세요.` : '단가는 숫자로만 넣어 주세요.', 'warn');
    } else if (k === 'q') next.q = n;
    else if (n !== l.u) next = { ...l, u: n, m: !(costOk && unitOf(costOf(l.c)[0]) === n) };
    next.bad = bad;
    cur.items[i] = next;
    input.value = isBad(next, k) ? bad[k] : k === 'q' ? next.q : next.u == null ? '' : won(next.u);
    input.classList.toggle('bad', isBad(next, k) || (k === 'u' && next.u == null));
    if (k === 'u') tr.querySelector('.ss-tag').textContent = tagOf(next);
    tr.querySelector('[data-amt]').textContent = amtOf(next);
    if (scanned) onFind(scanned.code);
    renderTotal();
}

function clearFind() {
    cands = [];
    $('ss-find').value = '';
    $('ss-cands').hidden = true;
    $('ss-cands').innerHTML = '';
    say('ss-find-msg', '');
}
/** 찍었지만 넣지 못한 코드 — 다음 것을 찍어도 남아 있고, 지우거나 다시 찍어 넣을 때까지 저장을 막는다 */
function hold(t) {
    const h = cur.held.find(x => x.t === t);
    if (h) h.n++;
    else if (splitCode(t)) cur.held.push({ t, n: 1 });     // 사람이 친 상품명은 남기지 않는다(본인이 보고 있다)
    renderHeld();
}
function renderHeld() {
    $('ss-held').hidden = !cur.held.length;
    $('ss-held-list').innerHTML = cur.held.map(({ t, n }, i) => `<span class="ss-held-one"><button type="button" class="d-btn d-btn-sm" data-hi="${i}" title="다시 찾기">${esc(t)}${n > 1 ? ` ×${n}` : ''}</button><button type="button" class="d-btn d-btn-sm" data-hx="${i}" aria-label="${esc(t)} 지우기">✕</button></span>`).join('');
}
const digits = (t) => String(t).replace(/\D/g, '');
/** 상품 한 줄 넣기. pick = 옵션 단추로 고름(from 을 찍은 횟수만큼 넣는다) */
function putItem(it, from = '', pick = false) {
    const mine = pick ? cur.held.find(h => h.t === from) : null;
    const r = addLine(cur.items, { ...it, cost: costOk ? costOf(it.c)[0] : null }, mine ? mine.n : 1);
    if (r.why) { if (!pick) hold(from || it.c); say('ss-find-msg', r.why === 'full' ? `상품은 한 번에 ${LINES_MAX}가지까지 넣을 수 있습니다. 저장한 뒤 새로 넣어 주세요.` : `수량은 ${QTY_MAX}개까지입니다.`, 'warn'); return; }
    cur.items = r.lines;
    const done = mine || cur.held.find(h => h.t === from || digits(h.t) === digits(it.c));   // 다시 찍어 들어감 — 한 번에 하나씩 줄인다
    if (done) { done.n = mine ? 0 : done.n - 1; cur.held = cur.held.filter(h => h.n > 0); }
    renderHeld();
    clearFind();
    renderLines(it.c);
    const l = cur.items[r.i];
    say('ss-find-msg', `${l.n || l.c} ${l.o ? `(${l.o}) ` : ''}${l.q}개${l.u == null ? ' — 원가가 없습니다. 단가를 직접 넣어 주세요.' : ''}`, l.u == null ? 'warn' : 'ok');
}
function renderCands() {
    const box = $('ss-cands');
    box.hidden = !cands.length;
    box.innerHTML = cands.map((c, ci) => `<div class="ss-cand"><b>${esc(c.name || c.pid)}</b>${c.gone ? ' <span class="ss-tag">지금은 없는 상품</span>' : ''}
        <div class="ss-opts">${c.opts.map((o, oi) => `<button type="button" class="d-btn d-btn-sm" data-ci="${ci}" data-oi="${oi}">${esc(o.option || '옵션 없음')}${o.gone ? ' (없어짐)' : ''}</button>`).join('')}</div></div>`).join('');
}
/** again = 못 넣은 목록에서 눌러 다시 찾음 — 찍은 횟수를 늘리지 않고, 찾으면 그 횟수만큼 넣는다 */
function find(text, again = false) {
    const t = clean(text);
    if (!t) return;
    const { items, more } = findCandidates(PS.products, t, { limit: 20 });
    const q = quickPick(items);
    if (q) { const c = items[q.ci], o = c.opts[q.oi]; putItem({ c: o.code, n: c.name, o: o.option }, t, again); return; }
    if (!items.length) {
        cands = []; renderCands();
        if (UNKNOWN_CODE_RE.test(t.toUpperCase())) { putItem({ c: t.toUpperCase(), n: '', o: '' }, t, again); return; }
        if (!again) hold(t);
        say('ss-find-msg', hangulBarcodeHint(t) ? '키보드가 한글로 되어 있는 것 같습니다. 한/영 키를 누르고 다시 찍어 주세요.' : `찾는 상품이 없습니다: ${t}`, 'warn');
        return;
    }
    cands = items;
    candsFrom = t;
    if (!again) hold(t);
    renderCands();
    say('ss-find-msg', more ? '옵션을 눌러 주세요. 더 많은 상품이 있으니 글자를 더 넣으면 줄어듭니다.' : '옵션을 눌러 주세요.');
}
let candsFrom = '';
let findChain = Promise.resolve();
let finding = 0;                 // 아직 넣지 못한 스캔 수 — 그 사이 저장하면 그 상품이 빠지므로 막는다
/** Enter 를 누른 글자를 순서대로 처리한다(빨리 연달아 찍어도 빠지지 않게) */
function onFind(text) {
    const t = text || $('ss-find').value;
    $('ss-find').value = '';
    if (!clean(t)) return;
    rollDay();
    const id = cur.id;
    finding++;
    if (!ready) say('ss-find-msg', '상품 정보를 불러오는 중입니다. 곧 넣습니다.');
    findChain = findChain.then(() => loadData()).then((okData) => {
        if (cur.id !== id) return;              // 기다리는 사이 다른 건으로 바뀜
        if (!okData) { hold(clean(t)); say('ss-find-msg', '상품 정보를 불러오지 못했습니다. 잠시 뒤 다시 찍어 주세요.', 'warn'); return; }
        find(t);
    }).catch((e) => { console.warn('[직원출고] 찾기 실패:', code(e)); say('ss-find-msg', '찾지 못했습니다. 다시 찍어 주세요.', 'warn'); })
        .finally(() => { finding--; });
}

// ───────── 자료 읽기 ─────────
function loadData() {
    if (ready) return Promise.resolve(true);
    if (!readyP) {
        readyP = Promise.all([
            withTimeout(ensureCatalog(db), 60000, '상품 정보'),
            withTimeout(loadLoc(), 30000, '위치·재고').catch((e) => console.warn('[직원출고] 위치·재고 읽기 실패:', code(e))),
            loadCostNow(),
        ]).then(() => { ready = true; renderBasis(); return true; })
            .catch((e) => { console.warn('[직원출고] 상품 정보 읽기 실패:', code(e)); readyP = null; return false; });
    }
    return readyP;
}
async function loadCostNow() {
    if (!canFeature('location.cost')) { costOk = false; renderCostMsg('원가를 볼 권한이 없어 단가를 직접 넣어야 합니다. 관리자에게 원가·공급가 보기 권한을 요청해 주세요.', false); return; }
    let r = { ok: false };
    try { r = await withTimeout(loadCosts(db), 30000, '원가'); } catch (e) { console.warn('[직원출고] 원가 읽기 실패:', code(e)); }
    costOk = !!r.ok;
    if (costOk) {
        cur.items = fillUnits(cur.items, (c) => costOf(c)[0]);
        renderLines();
    }
    renderCostMsg(costOk ? '' : '원가를 읽지 못했습니다. 다시 읽거나 단가를 직접 넣어 주세요.', true);
    renderBasis();
}
function renderCostMsg(text, retry) {
    $('ss-cost-msg').hidden = !text;
    $('ss-cost-text').textContent = text;
    $('ss-cost-retry').hidden = !retry;
}
function renderBasis() {
    const parts = ['단가 = 원가 + 부가세 10%'];
    const m = costOk ? costMeta() : null;
    const at = m ? Date.parse(m.lastRunAt || '') : NaN;
    if (Number.isFinite(at)) parts.push(`원가 ${fmtDateTime(at)} 기준${Date.now() - at > COST_OLD_MS ? '(오래됨 — 확인 필요)' : ''}`);
    const lat = PS.locMeta ? tsMs(PS.locMeta.at) : 0;
    if (lat) parts.push(`위치·재고 ${fmtDateTime(lat)} 기준`);
    $('ss-basis').textContent = parts.join(' · ');
}

async function loadRows(from, to) {
    const seq = ++loadSeq;
    const snap = await withTimeout(getDocsFromServer(query(collection(db, COL), where('date', '>=', from), where('date', '<=', to))), TIMEOUT_MS, '기록 읽기');
    if (seq !== loadSeq) return false;
    [...rowsById.values()].forEach(r => { if (r.date >= from && r.date <= to) rowsById.delete(r.id); });
    snap.forEach(d => { const r = rowOf(d.id, d.data()); if (r && !r.deleted) rowsById.set(r.id, r); });
    range = { from, to };
    return true;
}

// ───────── 저장 ─────────
const stamp = () => ({ at: serverTimestamp(), email: me.email, by: me.name.slice(0, 40) });
const LOST_TEXT = '저장하는 동안 찍은 상품은 들어가지 않았습니다. 다시 찍어 주세요.';
const failText = (e) => (code(e) === 'permission-denied' ? '저장할 권한이 없습니다. 관리자에게 직원출고 권한을 확인해 주세요.'
    : '저장됐는지 확인하지 못했습니다. 인터넷을 확인하고 [저장]을 다시 눌러 주세요. 두 번 들어가지 않습니다.');
let lostKeys = false, blockedAt = 0;    // 저장하는 동안 찍힌 글자가 있었나 · 마지막으로 막은 때
function lockForm(on) {
    saving = on;
    if (on) lostKeys = false;
    else if (lostKeys) toast(LOST_TEXT, 8000);      // 저장이 됐든 안 됐든 알린다
    $('ss-pane-input').inert = on;
    $('ss-save').textContent = on ? '저장 중…' : cur.editing ? '고친 내용 저장' : '저장';
}

async function save() {
    if (saving || asking) return;
    if (finding) { say('ss-save-msg', '방금 찍은 상품을 넣는 중입니다. 잠시 뒤 다시 눌러 주세요.', 'warn'); return; }
    rollDay();
    if (cur.held.length) { say('ss-save-msg', '넣지 못한 바코드가 있습니다. 바코드를 눌러 옵션을 고르거나, 살 것이 아니면 ✕로 지워 주세요.', 'warn'); return; }
    document.querySelectorAll('#ss-pane-input .ss-buyer .bad').forEach(el => el.classList.remove('bad'));
    const form = formNow();
    const bad = checkSale(form, kstDate());
    if (bad) {
        say('ss-save-msg', bad.msg, 'warn');
        const tr = bad.field === 'items' ? document.querySelectorAll('#ss-lines tr')[bad.i] : null;
        const el = tr ? tr.querySelector('input.bad') || tr.querySelector('input') : $({ date: 'ss-date', name: 'ss-name', dept: 'ss-dept', find: 'ss-find' }[bad.field]);
        if (el) { if (!tr && bad.field !== 'find') el.classList.add('bad'); el.focus(); }
        return;
    }
    if (navigator.onLine === false) { say('ss-save-msg', '인터넷이 끊겨 저장할 수 없습니다. 연결된 뒤 다시 눌러 주세요.', 'warn'); return; }
    const depts = cur.editing ? [] : otherDepts(people(), form.name, form.dept);
    if (depts.length && !(await ask(`지난 기록에는 이 이름이 ${depts.join(', ')} 부서로 있습니다.\n지금 적은 부서: ${clean(form.dept)}\n\n이 부서로 저장할까요?`, { title: '부서 확인', okText: '이 부서로 저장', cancelText: '돌아가기' }))) return;
    const uid = auth.currentUser ? auth.currentUser.uid : '';
    if (!uid || uid !== started) return;
    const body = bodyOf(formNow());
    const { id, editing } = cur;
    lockForm(true);
    say('ss-save-msg', '');
    let r, late = false;
    try {
        const job = runTransaction(db, async (tx) => {
            const ref = doc(db, COL, id);
            const s = await tx.get(ref);
            const old = s.exists() ? s.data() : null;
            if (!editing) {
                if (old) return { kind: 'exists', old };
                tx.set(ref, { ...body, deleted: false, rev: 1, createdAt: serverTimestamp(), createdEmail: me.email, ...stamp() });
                return { kind: 'ok', rev: 1 };
            }
            if (!old || old.deleted) return { kind: 'gone' };
            if (old.rev !== editing.rev) return { kind: 'exists', old };
            tx.set(ref, { ...body, deleted: false, rev: old.rev + 1, createdAt: old.createdAt, createdEmail: old.createdEmail, ...stamp() });
            return { kind: 'ok', rev: old.rev + 1 };
        });
        // 기다리기를 그만둔 뒤에 들어갔으면 알려 준다(비우고 다시 넣어 두 번 기록되지 않게)
        job.then((x) => {
            if (!late || x.kind !== 'ok') return;
            rowsById.set(id, { ...rowOf(id, body), rev: x.rev, at: Date.now(), by: me.name });
            toast(`앞서 누른 저장이 들어갔습니다 — ${body.dept} ${body.name}. 다시 넣지 않아도 됩니다.`, 8000);
        }).catch(() => {});
        r = await withTimeout(job, TIMEOUT_MS, '저장');
    } catch (e) {
        late = true;
        if (code(e) !== 'permission-denied') cur.unsure = true;
        console.warn('[직원출고] 저장 실패:', code(e));
        lockForm(false);
        say('ss-save-msg', failText(e), 'warn');
        return;
    }
    lockForm(false);
    if (r.kind === 'exists') {
        // 앞서 '확인 못함' 으로 끝난 저장이 실제로는 들어갔다 — 같은 내용이면 끝, 다르면(그 사이 고침) 고치기로 이어 간다
        const mine = r.old.email === me.email && r.old.rev === (editing ? editing.rev + 1 : 1);
        if (mine && !r.old.deleted && sameBody(r.old, body)) r = { kind: 'ok', rev: r.old.rev };
        else if (mine && !r.old.deleted && !editing) {
            cur.editing = { rev: r.old.rev, body: bodyOf(r.old) };
            renderEditing();
            say('ss-save-msg', '앞서 누른 저장이 이미 들어가 있었습니다. 지금 화면의 내용으로 바꾸려면 [고친 내용 저장]을 눌러 주세요.', 'warn');
            return;
        } else r = { kind: 'stale' };
    }
    if (r.kind === 'gone') { say('ss-save-msg', '이 기록은 이미 삭제됐습니다. [고치기 그만]을 눌러 주세요.', 'warn'); return; }
    if (r.kind === 'stale') { say('ss-save-msg', '다른 곳에서 먼저 고친 기록이라 저장하지 않았습니다. 지난 기록에서 [고치기]를 다시 눌러 주세요.', 'warn'); return; }
    rowsById.set(id, { ...rowOf(id, body), rev: r.rev, at: Date.now(), by: me.name });
    resetForm({ keepDate: !editing });
    say('ss-save-msg', `저장했습니다 — ${body.dept} ${body.name} · ${won(body.qty)}개 · ${won(body.total)}원${lostKeys ? `. ${LOST_TEXT}` : ''}`, lostKeys ? 'warn' : 'ok');
    if (editing) { showTab('list'); if (!lostKeys) toast('고친 내용을 저장했습니다'); } else $('ss-name').focus();
}

/** 기록 한 칸(재고 처리·삭제)만 바꾼다 — 지금 서버 내용 위에 */
async function patchRow(id, patch) {
    return withTimeout(runTransaction(db, async (tx) => {
        const ref = doc(db, COL, id);
        const s = await tx.get(ref);
        const old = s.exists() ? s.data() : null;
        if (!old || old.deleted) return null;
        tx.set(ref, { ...old, ...patch, rev: old.rev + 1, ...stamp() });
        return { ...old, ...patch, rev: old.rev + 1 };
    }), TIMEOUT_MS, '저장');
}
const busyRows = new Set();
async function changeRow(id, patch, done) {
    if (busyRows.has(id)) return;
    if (cur.editing && cur.id === id) { toast('입력 화면에서 고치는 중인 기록입니다. 먼저 저장하거나 [고치기 그만]을 눌러 주세요.', 4500); renderList(); return; }
    busyRows.add(id);
    try {
        const d = await patchRow(id, patch);
        if (!d || d.deleted) rowsById.delete(id);
        else rowsById.set(id, { ...rowOf(id, d), at: Date.now(), by: me.name });
        toast(d ? done : '이미 삭제된 기록입니다');
    } catch (e) {
        console.warn('[직원출고] 바꾸기 실패:', code(e));
        toast('바꾸지 못했습니다. [보기]를 눌러 지금 상태를 확인해 주세요.', 4500);
    } finally { busyRows.delete(id); renderList(); }
}

const UNSURE_TEXT = '앞서 누른 저장이 들어갔는지 확인하지 못했습니다. 버리고 다시 넣으면 두 번 기록될 수 있으니 [지난 기록]에서 먼저 확인해 주세요.\n\n';
async function startEdit(id) {
    const r = rowsById.get(id);
    if (!r || saving || asking) return;
    if (dirty() && !(await ask((cur.unsure ? UNSURE_TEXT : '') + '입력 화면에 저장하지 않은 내용이 있습니다.\n버리고 이 기록을 고칠까요?', { title: '저장하지 않은 내용', okText: '버리고 고치기', cancelText: '돌아가기' }))) return;
    resetForm();
    cur = { ...cur, id: r.id, editing: { rev: r.rev, body: bodyOf(r) }, items: r.items.map(l => ({ ...l })) };
    $('ss-name').value = r.name;
    $('ss-dept').value = r.dept;
    $('ss-date').value = r.date;
    $('ss-ez').checked = r.ezDone;
    say('ss-save-msg', '');
    renderEditing();
    renderLines();
    showTab('input');
}

// ───────── 지난 기록 ─────────
const listRows = () => sortRows(range ? rowsAll().filter(r => r.date >= range.from && r.date <= range.to) : []);
const shownRows = () => filterRows(listRows(), { dept: $('ss-f-dept').value, q: $('ss-f-q').value });
const table = (head, rows) => `<table class="ss-table"><thead><tr>${head.map(([t, r]) => `<th${r ? ' class="r"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
function renderList() {
    const all = listRows();
    const sel = $('ss-f-dept'), keep = sel.value;
    const depts = [...new Set(all.map(r => r.dept))].sort((a, b) => a.localeCompare(b, 'ko'));
    sel.innerHTML = '<option value="">전체</option>' + depts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    sel.value = depts.includes(keep) ? keep : '';
    const rows = shownRows();
    const sum = rows.reduce((s, r) => s + r.total, 0);
    say('ss-list-msg', rows.length ? `${rows.length}건 · ${won(rows.reduce((s, r) => s + r.qty, 0))}개 · ${won(sum)}원${rows.length > SHOW_MAX ? ` (내역은 최근 ${SHOW_MAX}건만 보입니다. 엑셀에는 모두 들어갑니다)` : ''}` : '이 기간에 기록이 없습니다.');
    $('ss-by-buyer').innerHTML = table([['이름'], ['부서'], ['건수', 1], ['수량', 1], ['금액', 1]],
        byBuyer(rows).map(g => `<tr><td>${esc(g.name)}</td><td>${esc(g.dept)}</td><td class="r">${g.n}</td><td class="r">${won(g.qty)}</td><td class="r nw">${won(g.total)}</td></tr>`));
    $('ss-by-month').innerHTML = table([['월'], ['건수', 1], ['수량', 1], ['금액', 1]],
        byMonth(rows).map(g => `<tr><td class="nw">${esc(g.month)}</td><td class="r">${g.n}</td><td class="r">${won(g.qty)}</td><td class="r nw">${won(g.total)}</td></tr>`));
    $('ss-rows').innerHTML = rows.slice(0, SHOW_MAX).map(r => `<div class="ss-sale" data-id="${esc(r.id)}">
        <div class="ss-sale-head"><span class="num">${esc(r.date)}</span><b>${esc(r.name)}</b><span class="t-2">${esc(r.dept)}</span><span class="amt">${won(r.total)}원</span>
            <span class="ss-grow"></span>
            <label class="ss-check"><input type="checkbox" data-ez${r.ezDone ? ' checked' : ''}> 재고 처리함</label>
            <button type="button" class="d-btn d-btn-sm" data-edit>고치기</button>
            <button type="button" class="d-btn d-btn-sm d-btn-risk" data-remove>삭제</button></div>
        <div class="ss-table-wrap">${table([['상품'], ['수량', 1], ['단가', 1], ['금액', 1]], r.items.map(l => `<tr><td>${esc(l.n || '상품 DB에 없는 코드')}<small>${esc([l.o, l.c].filter(Boolean).join(' · '))}</small></td><td class="r">${l.q}</td><td class="r nw">${won(l.u)}${l.m ? '<div class="ss-tag">직접 입력</div>' : ''}</td><td class="r nw">${won(lineAmount(l))}</td></tr>`))}</div></div>`).join('')
        || '<div class="ss-empty">기록이 없습니다</div>';
}
async function reloadList() {
    const from = $('ss-from').value, to = $('ss-to').value;
    if (!isDate(from) || !isDate(to) || from > to) { say('ss-list-msg', '기간을 확인해 주세요.', 'warn'); return; }
    $('ss-load').disabled = true;
    say('ss-list-msg', '불러오는 중…');
    try { if (await loadRows(from, to)) renderList(); }
    catch (e) { console.warn('[직원출고] 기록 읽기 실패:', code(e)); say('ss-list-msg', '기록을 불러오지 못했습니다. [보기]를 다시 눌러 주세요.', 'warn'); }
    finally { $('ss-load').disabled = false; }
}
function excel() {
    const rows = shownRows();
    if (!rows.length) { toast('받을 기록이 없습니다'); return; }
    if (typeof XLSX === 'undefined') { toast('엑셀 도구를 아직 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); return; }
    try {
        const wb = XLSX.utils.book_new();
        sheetsOf(rows).forEach(s => {
            const ws = XLSX.utils.aoa_to_sheet(s.aoa);
            ws['!cols'] = s.cols.map(w => ({ wch: w }));
            XLSX.utils.book_append_sheet(wb, ws, s.name);
        });
        XLSX.writeFile(wb, fileName(range.from, range.to));
        toast('엑셀을 받았습니다. 직원 이름과 금액이 들어 있으니 회사 밖으로 보내지 마세요.', 4500);
    } catch (e) { console.warn('[직원출고] 엑셀 실패:', code(e)); toast('엑셀을 만들지 못했습니다. 다시 눌러 주세요.'); }
}

function showTab(t) {
    document.querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === t; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
    rollDay();
    $('ss-pane-input').hidden = t !== 'input';
    $('ss-pane-list').hidden = t !== 'list';
    if (t === 'list') { renderList(); reloadList(); } else if (!clean($('ss-name').value)) $('ss-name').focus(); else focusFind();
}

// ───────── 연결 ─────────
function wire() {
    document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { if (!saving) showTab(b.dataset.tab); }));
    const name = $('ss-name'), dept = $('ss-dept');
    name.addEventListener('focus', () => renderPeople(true));
    name.addEventListener('input', () => { name.classList.remove('bad'); if (autoDept && dept.value === autoDept) dept.value = ''; autoDept = ''; renderPeople(true); });
    name.addEventListener('change', () => {   // 이름을 다 치고 넘어감 — 한 사람뿐이면 부서를 채운다
        const hit = people().filter(p => p.name === clean(name.value));
        if (hit.length === 1 && !clean(dept.value)) dept.value = autoDept = hit[0].dept;
    });
    dept.addEventListener('focus', () => renderPeople(false));
    dept.addEventListener('input', () => dept.classList.remove('bad'));
    // 이름·부서 칸에 바코드를 찍음 — 이름으로 저장되지 않게 비우고 상품으로 넣는다
    const enterText = (el, next) => (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        const sc = splitCode(el.value);
        if (sc) {
            el.value = sc.head;
            renderPeople(false);
            $('ss-find').focus();
            onFind(sc.code);
            if (sc.head) { el.classList.add('bad'); say('ss-save-msg', `${el === name ? '이름' : '부서'} 칸에 바코드가 같이 찍혀 상품으로 옮겼습니다. 칸에 남은 글자가 맞는지 확인해 주세요.`, 'warn'); }
            return;
        }
        next();
    };
    name.addEventListener('keydown', enterText(name, () => {
        const hit = people().filter(p => p.name === clean(name.value));
        if (hit.length === 1) pickPerson(hit[0].name, clean(dept.value) || hit[0].dept);
        else if (!hit.length) dept.focus();      // 처음 사는 사람 — 부서를 적는다. 동명이인이면 고르게 둔다
    }));
    dept.addEventListener('keydown', enterText(dept, focusFind));
    $('ss-people').addEventListener('click', (e) => { const b = e.target.closest('.ss-person'); if (b) pickPerson(b.dataset.name, b.dataset.dept); });
    $('ss-find').addEventListener('focus', () => renderPeople(false));
    $('ss-find').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onFind(); } });
    $('ss-find-btn').addEventListener('click', () => { onFind(); focusFind(); });
    // 날짜 칸에 커서가 있을 때 찍음 — 숫자가 날짜를 바꾸므로, 빠르게 이어 친 글자 + Enter 면 날짜를 되돌리고 상품으로 넣는다
    let typed = '', typedAt = 0, before = '';
    $('ss-date').addEventListener('keydown', (e) => {
        const now = performance.now();
        if (e.key === 'Enter') {
            e.preventDefault();
            if (typed.length >= 6 && now - typedAt < 100) { $('ss-date').value = before; onFind(typed); }
            typed = '';
            focusFind();
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
            if (now - typedAt > 100) { typed = ''; before = $('ss-date').value; }
            typed += e.key;
            typedAt = now;
        }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !saving) rollDay(); });
    $('ss-cands').addEventListener('click', (e) => {
        const b = e.target.closest('[data-ci]');
        const c = b && cands[Number(b.dataset.ci)], o = c && c.opts[Number(b.dataset.oi)];
        if (o) { putItem({ c: o.code, n: c.name, o: o.option }, candsFrom, true); focusFind(); }
    });
    $('ss-held-list').addEventListener('click', (e) => {
        const b = e.target.closest('[data-hi]'), x = e.target.closest('[data-hx]');
        if (x) { const [h] = cur.held.splice(Number(x.dataset.hx), 1); if (h && h.t === candsFrom) clearFind(); renderHeld(); } else if (b && ready && cur.held[Number(b.dataset.hi)]) find(cur.held[Number(b.dataset.hi)].t, true);
        if (x || b) focusFind();
    });
    $('ss-lines').addEventListener('focusin', (e) => { if (e.target.dataset.k) e.target.select(); });
    $('ss-lines').addEventListener('change', (e) => { if (e.target.dataset.k) onNumber(e.target); });
    $('ss-lines').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.k) { e.preventDefault(); focusFind(); } });
    $('ss-lines').addEventListener('click', (e) => {
        if (!e.target.closest('[data-del]')) return;
        const c = e.target.closest('tr').dataset.c;
        cur.items = cur.items.filter(l => l.c !== c);
        renderLines();
        focusFind();
    });
    $('ss-cost-retry').addEventListener('click', async () => { $('ss-cost-retry').disabled = true; await loadCostNow(); $('ss-cost-retry').disabled = false; focusFind(); });
    $('ss-save').addEventListener('click', save);
    $('ss-clear').addEventListener('click', async () => {
        if (saving || asking) return;
        if (dirty() && !(await ask((cur.unsure ? UNSURE_TEXT : '') + '입력한 내용을 모두 지울까요?', { title: '비우기', okText: '비우기' }))) return;
        resetForm(); say('ss-save-msg', ''); $('ss-name').focus();
    });
    $('ss-edit-cancel').addEventListener('click', async () => {
        if (saving || asking) return;
        if (dirty() && !(await ask('고친 내용을 저장하지 않고 그만둘까요?', { title: '고치기 그만', okText: '그만두기', cancelText: '계속 고치기' }))) return;
        resetForm(); say('ss-save-msg', ''); showTab('list');
    });
    $('ss-load').addEventListener('click', reloadList);
    $('ss-f-dept').addEventListener('change', renderList);
    $('ss-f-q').addEventListener('input', renderList);
    $('ss-excel').addEventListener('click', excel);
    $('ss-rows').addEventListener('click', async (e) => {
        const box = e.target.closest('[data-id]');
        const r = box && rowsById.get(box.dataset.id);
        if (!r) return;
        if (e.target.closest('[data-edit]')) startEdit(r.id);
        else if (e.target.closest('[data-remove]') && !asking
            && await ask(`${r.date} ${r.dept} ${r.name} 기록을 삭제할까요?\n합계와 엑셀에서도 빠지고, 화면에서 되살릴 수 없습니다.`, { title: '기록 삭제', okText: '삭제', danger: true })) changeRow(r.id, { deleted: true }, '삭제했습니다');
    });
    $('ss-rows').addEventListener('change', (e) => {
        const box = e.target.matches('[data-ez]') && e.target.closest('[data-id]');
        if (box) changeRow(box.dataset.id, { ezDone: e.target.checked }, e.target.checked ? '재고 처리함으로 표시했습니다' : '재고 처리 표시를 풀었습니다');
    });
    // 저장하는 동안(그리고 그때 찍기 시작한 바코드의 나머지) 글자는 버리고 알린다 — 뒷부분만 이름 칸에 들어가지 않게
    document.addEventListener('keydown', (e) => {
        if ((e.key.length !== 1 && e.key !== 'Enter' && e.key !== 'Process') || e.ctrlKey || e.altKey || e.metaKey) return;
        const now = performance.now();
        if (!saving && now - blockedAt > 120) return;
        blockedAt = now;
        lostKeys = true;
        e.preventDefault();
        e.stopImmediatePropagation();
    }, true);
    // 커서가 칸 밖(단추·바탕)에 있을 때 찍으면 상품 칸이 받는다 — 스캐너 Enter 가 [저장]을 누르지 않게
    document.addEventListener('keydown', (e) => {
        if (e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey || $('ss-main').hidden || $('ss-pane-input').hidden || asking || saving) return;
        const el = e.target && e.target.closest ? e.target : document.body;
        if (el.closest('input:not([type=checkbox]), select, textarea, [contenteditable]') || findOpenModal(document)) return;
        $('ss-find').focus();
    }, true);
    const net = () => { $('ss-offline').hidden = navigator.onLine !== false; };
    window.addEventListener('online', net); window.addEventListener('offline', net); net();
    window.addEventListener('beforeunload', (e) => { if (!(saving || dirty()) || leaveAlreadyConfirmed() || !started) return; e.preventDefault(); e.returnValue = ''; });
    onBeforeLeave(() => !(saving || dirty()) || confirm('저장하지 않은 직원출고 내용이 있습니다.\n저장하지 않고 넘어갈까요?'));
}

function gate(title, text) {
    $('ss-loading').hidden = true;
    $('ss-main').hidden = true;
    $('ss-gate').hidden = false;
    $('ss-gate-title').textContent = title;
    $('ss-gate-text').textContent = text;
}
async function start(user) {
    started = user.uid;
    me = { email: String(user.email || '').toLowerCase(), name: '' };
    PS.db = db;
    $('ss-gate').hidden = true;
    $('ss-loading').hidden = true;
    $('ss-main').hidden = false;
    const today = kstDate();
    $('ss-to').value = today;
    $('ss-from').value = `${Number(today.slice(0, 4)) - 1}${today.slice(4) === '-02-29' ? '-03-01' : today.slice(4)}`;
    resetForm();
    renderBasis();
    loadData().then((okData) => { if (okData) renderLines(); else say('ss-find-msg', '상품 정보를 불러오지 못했습니다. 상품을 찍으면 다시 시도합니다.', 'warn'); });
    await Promise.all([
        getDoc(CONFIG_REF).then((s) => {
            const cfg = s.exists() ? s.data() : {};
            members = getActiveTeamMembers(cfg);
            me.name = memberNameFor(cfg.memberEmails, me.email) || '';
            setShellContext({ signedIn: true, uid: user.uid, ...(me.name ? { memberName: me.name } : {}) });
        }).catch((e) => console.warn('[직원출고] 설정 읽기 실패:', code(e))),
        loadRows($('ss-from').value, $('ss-to').value).catch((e) => { console.warn('[직원출고] 기록 읽기 실패:', code(e)); say('ss-save-msg', '지난 기록을 불러오지 못했습니다. 저장은 할 수 있습니다.', 'warn'); }),
    ]);
    renderPeople(document.activeElement === $('ss-name'));
    if (document.activeElement === document.body) $('ss-name').focus();
}
let user = null, authKnown = false;
function boot() {
    if (!authKnown) return;
    if (started && (!user || user.uid !== started)) { cur.items = []; cur.editing = null; $('ss-name').value = ''; started = ''; location.reload(); return; }
    if (!user) { gate('로그인이 필요합니다', '메인 앱(업무관리)에서 먼저 로그인한 뒤 이 페이지를 열어 주세요.'); return; }
    if (!currentPerm()) return;                       // 판정이 나오면 onPerm 이 다시 부른다
    if (!canFeature(FEATURE)) { gate('권한이 필요합니다', '직원출고 화면은 담당자만 쓸 수 있습니다. 관리자에게 권한을 요청해 주세요.'); return; }
    if (!started) start(user);
}

wire();
onPerm(boot);
onAuthStateChanged(auth, (u) => {
    user = u;
    authKnown = true;
    setShellContext(u ? { signedIn: true, uid: u.uid } : { signedIn: false });
    boot();
});
