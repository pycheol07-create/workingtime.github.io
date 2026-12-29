// === js/staff-sale.js ===
// 직원출고(staff-sale.html, 2026-12-24) — 담당자가 한 사람씩 상품을 찍어 금액(원가 + 부가세 10%)을 정리한다. [완료] = 저장하고 비워 다음 사람.
//   지난 기록 보기·삭제·재고 처리 표시·엑셀은 데이터 관리 '직원출고 이력'(js/ui-history-staff-sale.js). 고치기는 거기서 ?edit=<문서 id> 로 이 화면을 연다.
//
// 읽는 것: mainConfig 1회(인원·내 이름) · 상품 DB(js/return-catalog.js) · 위치·재고 요약(ProductLoc) · 원가(ProductCost, 권한 location.cost 가 있을 때만)
//   · StaffSales 기간 조회(처음 = 최근 12개월 — 구매자 고르기 목록에도 쓴다). 구독(onSnapshot)은 로케이션 파일 업로드 시각(js/loc-upload-stamp.js)과 출고 가능 판단 자료(Locations/SALE_CHECK, js/lib/sale-check.js) 둘뿐.
// 쓰는 것: StaffSales 만(transaction). 문서 id 는 새 건을 시작할 때 정한다 — 저장이 늦게 끝나 다시 눌러도 두 건이 되지 않는다.
// 권한 dash.staffSale 이 없으면 아무것도 읽지 않는다(permEnforce 가 warn 이면 page-gate 가 들여보내므로 여기서 다시 본다).
// ⚠️ 금액·이름을 콘솔·기기 저장(localStorage)에 남기지 않는다. 계정이 바뀌면 새로고침해 메모리의 원가를 버린다.
import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import {
    onSnapshot, doc, getDoc, getDocFromServer, getDocsFromServer, collection, query, where, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { canFeature, currentPerm, onPerm } from './feature-gate.js?v=4fdc7446f788-cda21766';
import { setShellContext, onBeforeLeave, leaveAlreadyConfirmed } from './app-shell-bridge.js?v=46a1a2e45ae0-82102f28';
import { memberNameFor } from './app-shell-data.js?v=9b61ce78b3b7-220faae5';
import { showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { S as PS, loadLoc, locOf, tsMs, fmtDateTime } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { ensureCatalog } from './return-catalog.js?v=9d3791d6be69-191a38c9';
import { watchLocUpload, locUploadAt } from './loc-upload-stamp.js?v=7ec85bff74e4-4bcaec2c';
import { loadAll as loadCosts, costOf, costMeta } from './product-cost-store.js?v=4bf010ecb46f-ca7856b7';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=e7093e5181c4-1dd53053';
import { stockFromLoc, isEtcSpot } from './lib/total-insp.js?v=43aae8977d51-a4419459';
import { scanCode, keyChar } from './lib/hangul-keys.js?v=a55695793692-11a77aee';
import { findOpenModal } from './lib/noti-popup.js?v=a01e8d07acd1-85d726e6';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { CHECK_DOC, parseCheck, judge, isStale, itemInZone } from './lib/sale-check.js?v=971359924ae2-842e31e4';
import { zoneDocIdOf } from './lib/locrec-apply.js?v=22769af8df27-7d023de8';
import { kstDate } from './lib/return-intake.js?v=4fbcf4a5bcee-15cf9e53';
import { cameraSession, LOST_TEXT as CAM_LOST_TEXT } from './lib/camera-session.js?v=655639a4302c-f3894323';
import { makeSeen } from './lib/waybill-scan.js?v=309f95847e5b-5a3d2193';
import {
    COL, FEATURE, VIEW_FEATURE, QTY_MAX, UNIT_MAX, LINES_MAX, clean, splitCode, codeInNumber, isBad, won, isDate, unitOf, numIn, addLine, fillUnits, lineAmount, totals, checkSale, bodyOf, sameBody,
    kindOf, sameLine, pastBuy, autoUnit, rowOf, peopleOf, findPeople, recentBuyers, otherDepts, deptChoices
} from './lib/staff-sale.js?v=49d12bbdc0f4-333f40b6';

const { db, auth } = initializeFirebase();
const CONFIG_REF = doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig');
const TIMEOUT_MS = 15000;
const COST_OLD_MS = 3 * 86400000;
const HIST_URL = 'history.html#tab=rawdata&sub=staffsale';
const canHist = () => canFeature('data.view') && canFeature(VIEW_FEATURE);   // 지난 기록 보기·고치기 = 데이터 관리의 직원출고 이력(2026-12-28)
const UNKNOWN_CODE_RE = /^S[0-9]{4,12}$/;    // 상품 DB 에 아직 없는 코드도 받는 모양(교환반품 스캔과 같음)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (e) => (e && (e.code || e.name)) || 'unknown';

let started = '';                // 시작한 계정 uid
let me = { email: '', name: '' };
let ready = false;               // 상품·위치·원가 읽기가 끝났나(그 전에 찍은 것은 줄 세워 기다린다)
let readyP = null;
let costOk = false;
let saving = false;
let asking = 0;
const rowsById = new Map();      // 읽은 기록(삭제 포함 안 함)
let pastOk = false;              // 지난 기록을 읽었나 — 못 읽었으면 '산 기록 없음' 이라고 말하지 않는다
let last = null;                 // 방금 저장한 건 { id, text } — 맨 위에 보이고 [고치기]로 다시 연다

const newId = () => doc(collection(db, COL)).id;
// 지금 만드는(고치는) 건. editing = { rev, body, back } 이면 고치는 중(back = 이력 화면에서 왔다 — 끝나면 돌아간다)
// held = 찍었지만 넣지 못한 코드와 횟수 [{ t, n }](남아 있으면 저장을 막는다) · unsure = 저장했는데 결과를 모름
// mode = 판매·반품·교환(고치는 중에는 못 바꾼다) · side = 교환에서 지금 찍는 쪽(in 돌려받음 | out 새로 가져감)
// 줄의 auto = 단가를 저절로 넣음(저장하지 않는 표시) — 구매자를 바꾸거나 원가·지난 기록이 늦게 오면 다시 셈한다. 사람이 고친 단가와 저장했던 단가는 그대로 둔다
// picked = 옵션을 골라 넣은 바코드 → 상품코드
const blank = () => ({ id: newId(), editing: null, items: [], held: [], picked: {}, unsure: false, mode: 'sale', side: 'in' });
let cur = blank();
const backNow = () => cur.mode === 'return' || (cur.mode === 'exchange' && cur.side === 'in');   // 지금 찍는 것이 돌려받는 상품인가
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
const people = () => peopleOf(rowsAll());
const isTouch = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
/** 상품 칸으로. 휴대폰·카메라를 켠 동안은 커서를 두지 않는다(자판이 화면을 가린다) — 그래도 스캐너로 찍으면 상품 칸이 받는다 */
function focusFind() {
    if (!isTouch() && !scanCam.wanted()) $('ss-find').focus();
    else if (document.activeElement) document.activeElement.blur();
}
const focusName = () => { if (!isTouch()) $('ss-name').focus(); window.scrollTo(0, 0); };

// ───────── 입력 ─────────
// ezDone(옛 재고 처리 표시)은 화면에서 없앴다(2026-12-28) — 규칙의 16칸이라 false 로 두고, 고칠 때는 있던 값 그대로
const formNow = () => ({ date: $('ss-date').value, name: $('ss-name').value, dept: $('ss-dept').value, items: cur.items, mode: cur.mode, ezDone: !!(cur.editing && cur.editing.body.ezDone) });
/** 날이 바뀌었으면 '오늘' 로 넣어 둔 칸만 새 날짜로(사람이 고른 다른 날짜는 그대로) */
function rollDay() {
    const t = kstDate();
    if (t === day) return;
    if (!cur.editing && $('ss-date').value === day) $('ss-date').value = t;
    day = t;
    renderDateNote();
}
/** 저장하지 않은 내용이 있나 */
function dirty() {
    if (finding || cur.held.length || cur.items.some(l => isBad(l))) return true;
    if (cur.editing) return !sameBody({ ...formNow(), name: clean($('ss-name').value), dept: clean($('ss-dept').value) }, cur.editing.body);
    return cur.items.length > 0 || !!clean($('ss-name').value);
}

function resetForm({ keepDate = false } = {}) {
    stopScan();
    cur = blank();
    rollDay();
    autoDept = '';
    $('ss-name').value = '';
    $('ss-dept').value = '';
    if (!keepDate || !isDate($('ss-date').value)) $('ss-date').value = kstDate();
    clearFind();
    renderHeld();
    renderEditing();
    renderLines();
    renderPeople(false);
    renderDateNote();
}
/** 오늘이 아닌 날짜면 알린다 — 지난 종이를 몰아 넣을 수 있게 날짜는 다음 사람에게 이어진다 */
const renderDateNote = () => { const d = $('ss-date').value; $('ss-date-note').hidden = !isDate(d) || d === kstDate(); };
const saveLabel = () => (cur.editing ? '고친 내용 저장' : '완료');
const MODE_NOTE = { sale: '', return: '돌려받는 상품을 찍으면 돌려줄 금액이 나옵니다. 산 기록이 있으면 살 때 단가로 계산합니다.', exchange: '돌려받는 상품과 새로 가져가는 상품을 나눠 찍으면 차액이 나옵니다.' };
function renderMode() {
    const mark = (sel, k, on) => document.querySelectorAll(sel).forEach(b => { b.classList.toggle('is-on', b.dataset[k] === on); b.setAttribute('aria-pressed', String(b.dataset[k] === on)); });
    mark('[data-mode]', 'mode', cur.mode);
    mark('[data-side]', 'side', cur.side);
    document.querySelectorAll('[data-mode]').forEach(b => { b.disabled = !!cur.editing && b.dataset.mode !== cur.mode; });
    $('ss-mode-note').textContent = cur.editing ? '고치는 중에는 종류를 바꿀 수 없습니다. 잘못 골랐으면 이력에서 삭제하고 다시 넣어 주세요.' : MODE_NOTE[cur.mode];
    $('ss-sides').hidden = cur.mode !== 'exchange';
}
/** 찍는 쪽이 바뀌기 전에 — 아직 넣지 못한 바코드가 다른 쪽으로 들어가지 않게 먼저 정리하게 한다 */
function canSwitch() {
    if (saving || asking) return false;
    commitNumber();
    if (!finding && !cur.held.length) return true;
    say('ss-find-msg', finding ? '방금 찍은 상품을 넣는 중입니다. 잠시 뒤 다시 눌러 주세요.' : '아직 넣지 못한 바코드가 있습니다. 먼저 옵션을 고르거나 ✕로 지워 주세요.', 'warn');
    return false;
}
function afterSwitch() {
    // 카메라의 '방금 읽은 바코드' 는 비우지 않는다 — 아직 비추고 있는 상품이 반대쪽으로 들어간다. 맞교환은 치웠다가 다시 비춘다
    clearFind();
    renderMode();
    reprice();
    renderLines();
    if (clean($('ss-name').value)) focusFind(); else focusName();
}
async function setMode(m) {
    if (m === cur.mode || cur.editing || !canSwitch()) return;
    const id = cur.id, back = m === 'return';
    if (cur.mode === 'exchange') {
        const drop = cur.items.filter(l => !!l.r !== back).length;
        if (drop && drop < cur.items.length) {
            if (!(await ask(`${back ? '새로 가져가는' : '돌려받는'} 상품 ${drop}가지는 빼고 ${back ? '반품' : '판매'}(으)로 바꿀까요?`, { title: '종류 바꾸기', okText: '바꾸기', cancelText: '돌아가기' })) || cur.id !== id || !canSwitch()) return;
            cur.items = cur.items.filter(l => !!l.r === back);
        }
    }
    if (m === 'exchange') cur.side = cur.items.some(l => l.r) ? 'out' : 'in';
    else cur.items = cur.items.map(({ r, ...l }) => (back ? { ...l, r: true } : l));   // 넣은 상품은 그대로 두고 종류만 바꾼다
    cur.mode = m;
    afterSwitch();
}
function setSide(side) {
    if (side === cur.side || !canSwitch()) return;
    cur.side = side;
    afterSwitch();
}

/** 돌려받은 줄 — 이 사람이 지난 기록에서 그 상품을 산 것 */
const pastOf = (l) => (l.r ? pastBuy(rowsAll(), $('ss-name').value, $('ss-dept').value, l.c, cur.id) : null);
const priceOf = (l) => autoUnit(l, pastOf(l), costOk ? costOf(l.c)[0] : null);
/** 저절로 넣은 단가를 다시 셈한다 — 표를 새로 그리지 않고 칸만 고친다(옮겨 가던 커서가 사라지지 않게) */
function reprice() {
    const old = cur.items;
    cur.items = old.map(l => (l.auto && !isBad(l, 'u') ? { ...l, ...priceOf(l) } : l));
    document.querySelectorAll('#ss-lines tr[data-c]').forEach(tr => {
        const i = cur.items.findIndex(x => sameLine(x, tr.dataset.c, tr.dataset.r)), l = cur.items[i], el = tr.querySelector('[data-k=u]');
        if (!l) return;
        // 치고 있는 숫자는 두고, 커서만 있으면 새 단가로
        if (!isBad(l, 'u') && (el !== document.activeElement || el.value === (old[i].u == null ? '' : won(old[i].u)))) { el.value = l.u == null ? '' : won(l.u); el.classList.toggle('bad', l.u == null); }
        tr.querySelector('.ss-tag').textContent = tagOf(l);
        tr.querySelector('[data-amt]').textContent = amtOf(l);
    });
    renderTotal();
}

function renderEditing() {
    renderMode();
    $('ss-editing').hidden = !cur.editing;
    if (cur.editing) $('ss-editing-text').textContent = '지난 기록을 고치는 중입니다. 이미 넣은 상품의 단가는 저장했던 값 그대로입니다.';
    $('ss-save').textContent = saveLabel();
    $('ss-save-note').hidden = !!cur.editing;
    $('ss-clear').hidden = !!cur.editing;
    $('ss-done').hidden = !last || !!cur.editing;
    if (last) $('ss-done-text').textContent = last.text;
}

/** 최근 구매자 단추 — 한 번 저장한 이름+부서. 이름이 비어 있고 부서를 고르는 중이 아닐 때만. 기기에 저장하지 않고 지난 기록에서 뽑는다 */
function renderRecent() {
    const box = $('ss-recent');
    const list = recentOn() ? recentBuyers(people()) : [];
    box.hidden = !list.length;
    box.innerHTML = list.length ? `<span class="ss-recent-h">최근 구매자</span>${list.map(personBtn).join('')}` : '';
}
const recentOn = () => !clean($('ss-name').value) && !cur.editing && $('ss-depts').hidden;
const personBtn = (p) => `<button type="button" class="ss-person" data-name="${esc(p.name)}" data-dept="${esc(p.dept)}">${esc(p.name)} <small>${esc(p.dept)}</small></button>`;
function renderPeople(show) {
    const box = $('ss-people');
    // 이름이 비어 있으면 '최근 구매자'가 이미 보인다(같은 사람이 두 번 나오지 않게)
    const list = show && (clean($('ss-name').value) || cur.editing) ? findPeople(people(), $('ss-name').value) : [];
    box.hidden = !list.length;
    box.innerHTML = list.map(personBtn).join('');
    showDepts(false);
}
/** 부서 단추 — 부서 칸에 커서가 있는 동안 */
function showDepts(on) {
    const box = $('ss-depts');
    box.hidden = !on;
    if (on) { $('ss-people').hidden = true; box.innerHTML = deptChoices(people()).map(d => `<button type="button" class="ss-person" data-dept="${esc(d)}">${esc(d)}</button>`).join(''); }
    renderRecent();
}
function pickPerson(name, dept) {
    $('ss-name').value = name;
    $('ss-dept').value = autoDept = dept;
    reprice();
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
// 출고 가능 판단 — 새로 내보내는 줄만 본다(돌려받는 줄, 고치는 중 이미 저장돼 있던 수량까지는 안 본다)
let chk = null, chkState = 'wait';      // 'wait' 읽는 중 · 'ok' · 'none' 아직 올린 적 없음 · 'fail'
function watchCheck() {
    onSnapshot(doc(db, 'Locations', CHECK_DOC), (s) => {
        if (!s.exists() && s.metadata.fromCache) return;
        chk = s.exists() ? parseCheck(s.data()) : null;
        chkState = chk ? 'ok' : s.exists() ? 'fail' : 'none';
        after = [];
        renderChecks();
        loadAfter();
    }, (e) => { console.warn('[직원출고] 출고 가능 자료 읽기 실패:', code(e)); chk = null; chkState = 'fail'; renderChecks(); });
}
// 판단 파일을 올린 뒤 저장된 직원출고(다른 기기 것도) — 파일 재고에 아직 안 빠져 있으니 남는 수량에서 뺀다
let after = [];
async function loadAfter() {
    if (!chk) return;
    const base = chk;
    try {
        const snap = await withTimeout(getDocsFromServer(query(collection(db, COL), where('at', '>', new Date(base.at)))), 6000, '올린 뒤 직원출고');
        if (chk !== base) return;
        after = snap.docs.map(d => ({ id: d.id, d: d.data() })).filter(({ d }) => !d.deleted && tsMs(d.createdAt) > base.at && Array.isArray(d.items));
        renderChecks();
    } catch (e) { console.warn('[직원출고] 올린 뒤 직원출고 읽기 실패:', code(e)); }
}
/** 고치는 기록은 넣어 두고 늘린 수량만 본다. 새 건은 빼고 — 저장 결과를 모른 채 다시 누를 때 자기 것에 막히지 않게 */
const usedOf = (c) => after.filter(x => cur.editing || x.id !== cur.id).reduce((s, x) => s + x.d.items.reduce((n, l) => n + (l && l.c === c && l.r !== true ? Number(l.q) || 0 : 0), 0), 0);
function checkOf(l) {
    if (l.r || isBad(l, 'q')) return null;
    const old = cur.editing && cur.editing.body.items.find(x => sameLine(x, l.c, l.r)), more = l.q - (old ? old.q : 0);
    const d = $('ss-date').value, today = kstDate(), day = isDate(d) && d < today ? d : today;
    if (more <= 0) return null;
    const r = judge(chk, l.c, more, day, { used: usedOf(l.c), past: day < today, failed: chkState === 'fail' });
    if (!isStale(chk, locUploadAt())) return r;
    const late = '판단 자료가 마지막에 올린 파일보다 오래됨(파일을 다시 올려 주세요)';
    return { k: r.k === 'ok' ? 'unknown' : r.k, why: [r.why, late].filter(Boolean).join(' · ') };
}
function checkHtml(l) {
    const r = checkOf(l);
    if (!r || chkState === 'wait') return '';
    return r.k === 'ok' ? '<span class="ss-chk ok">출고 가능</span>' : `<span class="ss-chk ${r.k}"><b>${r.k === 'no' ? '출고불가' : '확인 필요'}</b> ${esc(r.why)}</span>`;
}
/** 표를 다시 그리지 않고 판단만 바꾼다 — 치던 숫자·커서가 그대로 있게 */
function renderChecks() {
    document.querySelectorAll('#ss-lines tr[data-c]').forEach((tr) => {
        const l = cur.items.find(x => sameLine(x, tr.dataset.c, tr.dataset.r));
        if (l) tr.querySelector('[data-chk]').innerHTML = checkHtml(l);
    });
    renderBasis();
}
/** 지금 원가 — 화면에만 보인다(저장·엑셀에 넣지 않음). 권한이 없거나 못 읽었으면 null */
const costNow = (c) => { const v = costOk ? costOf(c)[0] : null; return unitOf(v) === null ? null : v; };
const nameHtml = (l) => `${esc(l.n || '상품 DB에 없는 코드')}<small>${esc([l.o, l.c].filter(Boolean).join(' · '))}</small>`;
const lineHtml = (l, isNew) => `<tr data-c="${esc(l.c)}"${l.r ? ' data-r="1"' : ''}${isNew ? ' class="is-new"' : ''}>
    <td>${l.r ? '<span class="ss-back">돌려받음</span>' : ''}<span data-nm>${nameHtml(l)}</span><div data-chk>${checkHtml(l)}</div></td>
    <td class="nw">${esc(spotText(l.c))}</td>
    <td class="r">${esc(stockText(l.c))}</td>
    <td class="r"><input class="ss-input num-in q${isBad(l, 'q') ? ' bad' : ''}" data-k="q" type="text" inputmode="numeric" value="${esc(isBad(l, 'q') ? l.bad.q : l.q)}" aria-label="수량"></td>
    <td class="r nw" data-cost>${costNow(l.c) === null ? '-' : won(costNow(l.c))}</td>
    <td class="r"><input class="ss-input num-in${l.u == null || isBad(l, 'u') ? ' bad' : ''}" data-k="u" type="text" inputmode="numeric" value="${esc(isBad(l, 'u') ? l.bad.u : l.u == null ? '' : won(l.u))}" placeholder="직접 입력" aria-label="단가(부가세 포함)"><div class="ss-tag">${tagOf(l)}</div></td>
    <td class="r nw" data-amt>${amtOf(l)}</td>
    <td class="r"><button type="button" class="d-btn d-btn-sm" data-del aria-label="이 상품 빼기">빼기</button></td></tr>`;
const amtOf = (l) => (l.u == null || isBad(l) ? '-' : won(lineAmount(l)));
const tagOf = (l) => (l.r ? backTag(l) : saleTag(l));
/** 돌려받은 줄의 꼬리말 — 단가가 어디서 왔나 + 산 수량보다 많이 돌려받나(막지는 않는다: 앱에 넣기 전에 산 것일 수 있다) */
function backTag(l) {
    if (isBad(l, 'u') || l.u == null) return saleTag(l);
    const p = pastOf(l), from = p && p.u === l.u ? '살 때 단가' : l.m ? '직접 입력' : '';
    const warn = !pastOk ? '산 기록 확인 못함' : !p ? '산 기록 없음' : p.left <= 0 ? '이미 돌려받은 상품' : l.q > p.left ? `산 수량 ${won(p.left)}개보다 많음` : '';
    return [from, warn].filter(Boolean).join(' · ');
}
const saleTag = (l) => (isBad(l, 'u') ? '숫자가 아님' : l.u == null ? (costNow(l.c) === null ? '원가 없음' : '단가 없음') : l.m ? '직접 입력' : costNow(l.c) !== null && unitOf(costNow(l.c)) !== l.u ? '저장한 단가' : '');
/** 찍은 뒤 안내에 붙는 가격 — 원가로 셈한 단가가 아니면 무엇인지 같이 말한다 */
function priceText(l) {
    const c = costNow(l.c), tag = tagOf(l);
    if (isBad(l, 'u')) return ' — 단가 칸이 숫자가 아닙니다. 고쳐 주세요.';
    if (l.u == null) return c === null ? ' — 원가가 없습니다. 단가를 직접 넣어 주세요.' : ` — 원가 ${won(c)}원, 단가가 비어 있습니다. 넣어 주세요.`;
    if (tag || c === null) return ` — ${c === null ? '' : `원가 ${won(c)}원, `}단가 ${won(l.u)}원${tag ? `(${tag})` : ''}`;
    return ` — 원가 ${won(c)}원, 부가세 포함 ${won(l.u)}원`;
}
function renderLines(newLine = null) {
    $('ss-lines').innerHTML = cur.items.length ? cur.items.map(l => lineHtml(l, !!newLine && sameLine(l, newLine.c, newLine.r))).join('')
        : '<tr><td colspan="8" class="ss-empty">상품 바코드를 찍으면 여기에 쌓입니다</td></tr>';
    renderTotal();
}
function renderTotal() {
    const t = totals(cur.items);
    $('ss-total').textContent = `${won(Math.abs(t.total))}원`;
    $('ss-total-n').textContent = t.n ? `${cur.mode === 'sale' ? '' : `${moneyWord(t.total)} · `}${countText(cur.items)}${t.noPrice ? ` · 단가 없는 상품 ${t.noPrice}가지` : ''}` : '';
}
const moneyWord = (n) => (n < 0 ? '돌려줄 금액' : n > 0 ? '받을 금액' : '차액 없음');
/** '2가지 3개', 교환이면 '돌려받음 1개 · 새 상품 2개' */
function countText(items) {
    const n = (back) => won(items.filter(l => !!l.r === back).reduce((s, l) => s + l.q, 0));
    return kindOf(items) === 'exchange' ? `돌려받음 ${n(true)}개 · 새 상품 ${n(false)}개` : `${items.length}가지 ${won(items.reduce((s, l) => s + l.q, 0))}개`;
}
/** 지금 치고 있는 숫자 칸 */
const typingNumber = () => { const el = document.activeElement; return el && el.dataset && el.dataset.k && $('ss-lines').contains(el) ? el : null; };
/** 표를 다시 그리기 전에 치던 숫자를 먼저 넣는다 — 그리면서 칸이 없어지면 화면 숫자와 저장되는 숫자가 달라진다 */
const commitNumber = () => { const el = typingNumber(); if (el) el.blur(); };
/** 숫자 칸 하나를 고침 — 표를 다시 그리지 않는다(다음 칸으로 옮긴 커서가 사라지지 않게) */
function onNumber(input) {
    const tr = input.closest('tr');
    const i = cur.items.findIndex(l => sameLine(l, tr.dataset.c, tr.dataset.r));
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
    else if (k === 'u' && !text) next = { ...l, u: null, m: false, auto: false };
    else if (n === null) {
        bad[k] = text;                                 // 친 글자를 남긴다 — 옛 값으로 되돌리면 고친 줄 알고 저장한다
        say('ss-find-msg', /^\d{8,}$/.test(text) ? '숫자 칸에 바코드가 찍힌 것 같습니다. 칸을 고친 뒤 상품 칸에서 다시 찍어 주세요.' : k === 'q' ? `수량은 1~${QTY_MAX} 숫자로 넣어 주세요.` : '단가는 숫자로만 넣어 주세요.', 'warn');
    } else if (k === 'q') next.q = n;
    else if (n !== l.u) {
        const old = cur.editing && cur.editing.body.items.find(x => sameLine(x, l.c, l.r)), p = pastOf(l);   // 저장했던(살 때) 단가로 되돌리면 구분도 그때대로
        next = { ...l, auto: false, u: n, m: old && old.u === n ? !!old.m : p && p.u === n ? p.m : !(costOk && unitOf(costOf(l.c)[0]) === n) };
    }
    next.bad = bad;
    cur.items[i] = next;
    input.value = isBad(next, k) ? bad[k] : k === 'q' ? next.q : next.u == null ? '' : won(next.u);
    input.classList.toggle('bad', isBad(next, k) || (k === 'u' && next.u == null));
    if (k === 'u' || next.r) tr.querySelector('.ss-tag').textContent = tagOf(next);
    if (k === 'q') tr.querySelector('[data-chk]').innerHTML = checkHtml(next);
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
    commitNumber();
    const mine = pick ? cur.held.find(h => h.t === from) : null;
    const back = backNow(), had = cur.items.some(l => sameLine(l, it.c, back));
    const r = addLine(cur.items, { ...it, r: back, cost: costOk ? costOf(it.c)[0] : null }, mine ? mine.n : 1);
    if (r.why) { if (!pick) hold(from || it.c); say('ss-find-msg', r.why === 'full' ? `상품은 한 번에 ${LINES_MAX}가지까지 넣을 수 있습니다. 저장한 뒤 새로 넣어 주세요.` : `수량은 ${QTY_MAX}개까지입니다.`, 'warn'); return; }
    cur.items = had ? r.lines : r.lines.map((l, i) => (i === r.i ? { ...l, ...priceOf(l), auto: true } : l));
    if (pick && from) cur.picked[from] = it.c;
    const done = mine || cur.held.find(h => h.t === from || digits(h.t) === digits(it.c));   // 다시 찍어 들어감 — 한 번에 하나씩 줄인다
    if (done) { done.n = mine ? 0 : done.n - 1; cur.held = cur.held.filter(h => h.n > 0); }
    renderHeld();
    clearFind();
    const l = cur.items[r.i];
    renderLines(l);
    const j = checkOf(l), stop = j && j.k === 'no';
    say('ss-find-msg', `${stop ? `출고불가 — ${j.why} · ` : ''}${l.r ? '[돌려받음] ' : cur.mode === 'exchange' ? '[새 상품] ' : ''}${l.n || l.c} ${l.o ? `(${l.o}) ` : ''}${l.q}개${priceText(l)}`, stop ? 'risk' : l.u == null || isBad(l, 'u') ? 'warn' : 'ok');
}
function renderCands() {
    const box = $('ss-cands');
    box.hidden = !cands.length;
    box.innerHTML = cands.map((c, ci) => `<div class="ss-cand"><b>${esc(c.name || c.pid)}</b>${c.gone ? ' <span class="ss-tag">지금은 없는 상품</span>' : ''}
        <div class="ss-opts">${c.opts.map((o, oi) => `<button type="button" class="d-btn d-btn-sm" data-ci="${ci}" data-oi="${oi}">${esc(o.option || '옵션 없음')}${o.gone ? ' (없어짐)' : ''}</button>`).join('')}</div></div>`).join('');
}
/** again = 못 넣은 목록에서 눌러 다시 찾음 — 찍은 횟수를 늘리지 않고, 찾으면 그 횟수만큼 넣는다 */
// 상품 DB 에 아직 없는 새 상품 — 줄은 코드로 바로 넣고, 이름·옵션은 로케이션 데이터(그 상품이 있는 자리)에서 찾는 대로 그 줄의 글자만 채운다.
//   기다렸다 넣으면 그 사이 찍거나 치던 글자가 지워진다. 저장은 이름 찾기가 끝난 뒤(건마다 최대 5초).
const naming = new Map();
function fillName(c) {
    if (naming.has(c)) return;
    naming.set(c, nameFromLoc(c).then((it) => {
        const mine = it ? cur.items.filter(l => l.c === c && !l.n) : [];
        if (!mine.length) return;
        cur.items = cur.items.map(l => (mine.includes(l) ? { ...l, n: it.n, o: it.o } : l));
        document.querySelectorAll('#ss-lines tr[data-c]').forEach((tr) => {
            const l = tr.dataset.c === c && cur.items.find(x => sameLine(x, c, tr.dataset.r));
            if (l) tr.querySelector('[data-nm]').innerHTML = nameHtml(l);
        });
    }).catch(() => {}).finally(() => naming.delete(c)));
}
async function nameFromLoc(c) {
    const at = chk && Object.prototype.hasOwnProperty.call(chk.codes, c) ? chk.codes[c][3] : '';      // 마지막 파일의 자리 먼저, 없으면 아침 위치 요약
    const spots = [...new Set([at, ...((locOf(c) || {}).spots || []).map(s => s && s[0])].map(s => String(s || '')).filter(Boolean))].slice(0, 3);
    for (const spot of spots) {
        try {
            const s = await withTimeout(getDoc(doc(db, 'Locations', zoneDocIdOf(spot))), 5000, '자리');
            const it = itemInZone(s.exists() ? s.data() : null, spot, c);
            if (it) return it;
        } catch (e) { console.warn('[직원출고] 자리에서 상품명 읽기 실패:', code(e)); return null; }
    }
    return null;
}
function find(text, again = false, cam = false) {
    const t = clean(text);
    if (!t) return;
    // 카메라는 같은 상품이 화면에 다시 들어오기만 해도 읽힌다 — 이미 넣은 상품의 수량은 사람이 고친다
    const had = (c) => {
        const l = cam && cur.items.find(x => sameLine(x, c, backNow()));
        if (l) say('ss-find-msg', `이미 넣은 상품입니다 — ${l.n || l.c}${l.o ? ` (${l.o})` : ''}. 여러 개면 수량을 고쳐 주세요.${cur.picked[t] ? ' 다른 옵션이면 아래에서 골라 주세요.' : ''}`);
        return !!l;
    };
    if (cam && cur.held.some(h => h.t === t)) { if (candsFrom !== t || !cands.length) find(t, true); return; }   // 옵션을 고르는 중인 바코드
    const { items, more } = findCandidates(PS.products, t, { limit: 20 });
    if (had(cur.picked[t])) { cands = items; candsFrom = t; renderCands(); return; }   // 바코드가 같은 다른 옵션일 수 있다 — 고를 수 있게 다시 연다(저장은 막지 않음)
    const q = quickPick(items);
    if (q) { const c = items[q.ci], o = c.opts[q.oi]; if (had(o.code)) return; putItem({ c: o.code, n: c.name, o: o.option }, t, again); return; }
    if (!items.length) {
        cands = []; renderCands();
        if (UNKNOWN_CODE_RE.test(t.toUpperCase())) {
            const c = t.toUpperCase();
            if (had(c)) return;
            putItem({ c, n: '', o: '' }, t, again);
            fillName(c);
            return;
        }
        if (!again) hold(t);
        say('ss-find-msg', `찾는 상품이 없습니다: ${t}`, 'warn');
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
function onFind(text, cam = false) {
    const t = scanCode(text || $('ss-find').value);   // 키보드가 한글이어도 찍은 코드로 읽는다
    $('ss-find').value = '';
    if (!clean(t)) return;
    rollDay();
    const id = cur.id;
    finding++;
    if (!ready) say('ss-find-msg', '상품 정보를 불러오는 중입니다. 곧 넣습니다.');
    findChain = findChain.then(() => loadData()).then((okData) => {
        if (cur.id !== id) return;              // 기다리는 사이 다른 건으로 바뀜
        if (!okData) { if (!cam || !cur.held.some(h => h.t === clean(t))) hold(clean(t)); say('ss-find-msg', '상품 정보를 불러오지 못했습니다. 잠시 뒤 다시 찍어 주세요.', 'warn'); return; }
        find(t, false, cam);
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
    commitNumber();
    costOk = !!r.ok;
    if (costOk) {
        cur.items = fillUnits(cur.items, (c) => costOf(c)[0]);
        reprice();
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
    parts.push({ wait: '출고 가능 판단 자료 읽는 중', none: '출고 가능 판단 자료 없음 — 로케이션관리를 새로고침한 뒤 오늘 재고 파일을 다시 올려 주세요', fail: '출고 가능 판단 자료를 읽지 못함' }[chkState]
        || `출고 가능 판단 ${fmtDateTime(chk.at)} 파일 기준${chk.hasStart ? '' : '(파일에 판매시작일이 없어 재고만 봅니다)'}${isStale(chk, locUploadAt()) ? '(마지막에 올린 파일보다 오래됨 — 로케이션관리를 새로고침한 뒤 다시 올려 주세요)' : ''}`);
    $('ss-basis').textContent = parts.join(' · ');
}

/** 지난 기록 — 이름을 고르면 부서를 채우고, 부서가 다르면 묻는 데 쓴다 */
async function loadPast(from, to) {
    const snap = await withTimeout(getDocsFromServer(query(collection(db, COL), where('date', '>=', from), where('date', '<=', to))), TIMEOUT_MS, '기록 읽기');
    snap.forEach(d => { const r = rowOf(d.id, d.data()); if (r && !r.deleted && !rowsById.has(r.id)) rowsById.set(r.id, r); });   // 그 사이 저장한 건이 더 새것이다
    pastOk = true;
    reprice();
    renderRecent();
}

// ───────── 저장 ─────────
const stamp = () => ({ at: serverTimestamp(), email: me.email, by: me.name.slice(0, 40) });
const LOST_TEXT = '저장하는 동안 찍은 상품은 들어가지 않았습니다. 다시 찍어 주세요.';
const failText = (e) => (code(e) === 'permission-denied' ? '저장할 권한이 없습니다. 관리자에게 직원출고 권한을 확인해 주세요.'
    : '저장됐는지 확인하지 못했습니다. 인터넷을 확인하고 같은 단추를 다시 눌러 주세요. 두 번 들어가지 않습니다.');
let lostKeys = false, blockedAt = 0;    // 저장하는 동안 찍힌 글자가 있었나 · 마지막으로 막은 때
function lockForm(on) {
    saving = on;
    if (on) lostKeys = false;
    else if (lostKeys) toast(LOST_TEXT, 8000);      // 저장이 됐든 안 됐든 알린다
    $('ss-pane-input').inert = on;
    $('ss-save').textContent = on ? '저장 중…' : saveLabel();
}

async function save() {
    if (saving || asking) return;
    commitNumber();                  // 아이폰은 단추를 눌러도 숫자 칸의 커서가 남는다
    reprice();                       // 이름·부서 칸도 — 커서가 남아 change 가 안 났으면 앞 구매자 기준 단가다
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
    let lost = false;
    if (naming.size || (chk && cur.items.some(l => !l.r))) {      // 그 사이 다른 기기에서 저장한 것까지 보고 판단한다. 못 읽으면 마지막으로 본 것으로
        lockForm(true);
        try { await Promise.all([loadAfter(), ...naming.values()]); } finally { lost = lostKeys; lockForm(false); }
    }
    if (chkState === 'wait') { say('ss-save-msg', '출고 가능 여부를 확인하는 중입니다. 잠시 뒤 다시 눌러 주세요.', 'warn'); return; }
    const judged = cur.items.map(l => ({ l, r: checkOf(l) })).filter(x => x.r), stopped = judged.filter(x => x.r.k === 'no');
    if (stopped.length) { say('ss-save-msg', `출고불가 상품이 있어 저장하지 않았습니다 — ${stopped.map(({ l, r }) => `${l.n || l.c}${l.o ? ` (${l.o})` : ''}: ${r.why}`).join(' / ')}. 빼거나 수량을 줄여 주세요.`, 'risk'); return; }
    const unsure = judged.filter(x => x.r.k === 'unknown');
    if (unsure.length && !(await ask(`출고해도 되는지 확인하지 못한 상품이 있습니다.\n\n${unsure.slice(0, 8).map(({ l, r }) => `· ${l.n || l.c}${l.o ? ` (${l.o})` : ''} — ${r.why}`).join('\n')}${unsure.length > 8 ? `\n· 외 ${unsure.length - 8}가지` : ''}\n\n재고와 판매시작일을 직접 확인했으면 저장해 주세요.`, { title: '출고 가능 확인', okText: '확인했음, 저장', cancelText: '돌아가기' }))) return;
    if (navigator.onLine === false) { say('ss-save-msg', '인터넷이 끊겨 저장할 수 없습니다. 연결된 뒤 다시 눌러 주세요.', 'warn'); return; }
    const depts = cur.editing ? [] : otherDepts(people(), form.name, form.dept);
    if (depts.length && !(await ask(`지난 기록에는 이 이름이 ${depts.join(', ')} 부서로 있습니다.\n지금 적은 부서: ${clean(form.dept)}\n\n이 부서로 저장할까요?`, { title: '부서 확인', okText: '이 부서로 저장', cancelText: '돌아가기' }))) return;
    const uid = auth.currentUser ? auth.currentUser.uid : '';
    if (!uid || uid !== started) return;
    const body = bodyOf(formNow());
    const { id, editing } = cur;
    lockForm(true);
    lostKeys = lost;                 // 위에서 확인하는 동안 찍은 것도 저장 뒤 글에 남긴다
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
            tx.set(ref, { ...body, v: Math.max(Number(old.v) || 1, body.v), deleted: false, rev: old.rev + 1, createdAt: old.createdAt, createdEmail: old.createdEmail, ...stamp() });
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
    if (r.kind === 'stale') { cur.unsure = false; say('ss-save-msg', editing ? '다른 곳에서 먼저 고친 기록이라 저장하지 않았습니다. [고치기 그만]을 누른 뒤 다시 열어 주세요.'
        : '이미 저장된 뒤 다른 곳에서 고치거나 삭제한 기록입니다. 다시 저장하지 않았으니 [비우기]를 눌러 주세요.', 'warn'); return; }
    rowsById.set(id, { ...rowOf(id, body), rev: r.rev, at: Date.now(), by: me.name });
    loadAfter();
    last = { id, text: `${{ sale: '저장했습니다', return: '반품을 저장했습니다', exchange: '교환을 저장했습니다' }[kindOf(body.items)]} — ${body.dept} ${body.name} · ${countText(body.items).replace(/^\d+가지 /, '')} · ${body.v === 1 ? '' : `${moneyWord(body.total)} `}${won(Math.abs(body.total))}원${body.date === kstDate() ? '' : ` · ${body.date} 날짜로`}` };
    resetForm({ keepDate: !editing });
    say('ss-save-msg', lostKeys ? LOST_TEXT : '', 'warn');
    if (editing && editing.back && !lostKeys) location.href = HIST_URL;
    else focusName();
}

const UNSURE_TEXT = '앞서 누른 저장이 들어갔는지 확인하지 못했습니다. 버리고 다시 넣으면 두 번 기록될 수 있으니 데이터 관리의 [직원출고 이력]에서 먼저 확인해 주세요.\n\n';
async function startEdit(id, back = false) {
    const r = rowsById.get(id);
    if (!r || saving || asking) return;
    if (dirty() && !(await ask((cur.unsure ? UNSURE_TEXT : '') + '입력 화면에 저장하지 않은 내용이 있습니다.\n버리고 이 기록을 고칠까요?', { title: '저장하지 않은 내용', okText: '버리고 고치기', cancelText: '돌아가기' }))) return;
    resetForm();
    cur = { ...cur, id: r.id, editing: { rev: r.rev, body: bodyOf(r), back }, items: r.items.map(l => ({ ...l })), mode: r.kind, side: 'in' };
    $('ss-name').value = r.name;
    $('ss-dept').value = r.dept;
    $('ss-date').value = r.date;
    renderDateNote();
    renderPeople(false);   // resetForm 이 띄운 최근 구매자를 거둔다 — 고치는 중에 잘못 누르면 산 사람이 바뀐다
    say('ss-save-msg', '');
    renderEditing();
    renderLines();
    focusFind();
}
/** 이력 화면에서 [고치기] — 주소의 ?edit=<문서 id> 를 서버에서 새로 읽어 연다 */
async function openEdit(id) {
    history.replaceState(null, '', location.pathname);
    $('ss-pane-input').inert = true;       // 다 읽기 전에 빈 화면에 다른 건을 넣지 않게
    say('ss-save-msg', '');
    $('ss-opening').hidden = false;
    let r = null;
    try {
        const s = await withTimeout(getDocFromServer(doc(db, COL, id)), TIMEOUT_MS, '기록 읽기');
        r = s.exists() ? rowOf(id, s.data()) : null;
        if (!r || r.deleted) { r = null; say('ss-save-msg', '고칠 기록이 없습니다. 이미 삭제된 기록입니다.', 'warn'); }
    } catch (e) { console.warn('[직원출고] 고칠 기록 읽기 실패:', code(e)); say('ss-save-msg', '고칠 기록을 불러오지 못했습니다. 직원출고 이력에서 다시 눌러 주세요.', 'warn'); }
    $('ss-pane-input').inert = false;
    $('ss-opening').hidden = true;
    if (r) { rowsById.set(id, r); await startEdit(id, true); }
}

// ───────── 카메라 바코드 스캔(html5-qrcode — js/return-intake.js 와 같은 판·SRI, 누를 때 받음) ─────────
const QR_LIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js';
const QR_LIB_SRI = 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+';
let qrLibP = null;
function loadQrLib() {
    if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
    qrLibP = qrLibP || new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = QR_LIB_URL; s.integrity = QR_LIB_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.Html5Qrcode ? resolve(window.Html5Qrcode) : reject(new Error('Html5Qrcode 없음')));
        s.onerror = () => { qrLibP = null; s.remove(); reject(new Error('html5-qrcode 를 불러오지 못함')); };
        document.head.appendChild(s);
    });
    return qrLibP;
}
let seen = makeSeen();
function setScanUi(on) {
    $('ss-cam').setAttribute('aria-pressed', String(on));
    $('ss-cam').textContent = on ? '스캔 끄기' : '스캔';
    $('ss-reader-wrap').hidden = !on;
}
const scanCam = cameraSession({
    reader: 'ss-reader',
    lib: loadQrLib,
    options: () => {
        const F = window.Html5QrcodeSupportedFormats;
        const formats = F ? [F.CODE_128, F.CODE_39, F.EAN_13, F.QR_CODE].filter(v => v !== undefined) : undefined;
        return { formatsToSupport: formats, verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } };
    },
    constraints: { facingMode: 'environment' },
    config: { fps: 10, qrbox: (w, h) => ({ width: Math.floor(w * 0.9), height: Math.max(100, Math.min(170, Math.floor(h * 0.5))) }) },
    allow: () => canFeature(FEATURE),
    onText: (text) => {
        const t = clean(text), now = Date.now();
        if (!t) return;
        if (asking || typingNumber()) {   // 묻는 창이 떠 있거나 숫자를 치는 중 — 새로 비친 것은 끝난 뒤 받는다
            if (seen.has(t, now)) seen(t, now, true);
            else if (!asking) say('ss-find-msg', '숫자를 넣는 중이라 찍지 않았습니다. 칸 밖을 누른 뒤 다시 비춰 주세요.', 'warn');
            return;
        }
        if (seen(t, now, true)) return;                                     // 같은 바코드를 비추는 동안은 한 번만
        if (saving) { lostKeys = true; return; }
        onFind(t, true);
    },
    onOff: (why, e) => {
        setScanUi(false);
        if (why === 'gone' || why === 'denied') return;
        console.warn('[직원출고] 카메라 꺼짐:', code(e));
        say('ss-find-msg', why === 'lib' ? '스캐너 도구를 불러오지 못했습니다. 인터넷을 확인한 뒤 다시 눌러 주세요.'
            : why === 'lost' ? CAM_LOST_TEXT : '카메라를 켤 수 없습니다. 카메라 권한을 확인해 주세요. 상품코드나 상품명을 쳐서 넣을 수도 있습니다.', 'warn');
    },
});
function startScan() {
    if (scanCam.wanted() || saving) return;
    seen = makeSeen();
    setScanUi(true);
    if (document.activeElement) document.activeElement.blur();   // 떠 있던 자판을 내린다
    scanCam.start();
}
function stopScan() {
    if (scanCam.wanted()) scanCam.stop();
    setScanUi(false);
}


// ───────── 연결 ─────────
function wire() {
    $('ss-cam').addEventListener('click', () => { if (scanCam.wanted()) { stopScan(); focusFind(); } else startScan(); });
    window.addEventListener('pagehide', stopScan);
    $('ss-last-edit').addEventListener('click', () => { if (last) startEdit(last.id); });
    const name = $('ss-name'), dept = $('ss-dept');
    name.addEventListener('focus', () => renderPeople(true));
    name.addEventListener('input', () => { name.classList.remove('bad'); if (autoDept && dept.value === autoDept) dept.value = ''; autoDept = ''; renderPeople(true); });
    for (const el of [name, dept]) el.addEventListener('change', reprice);   // 구매자가 바뀜 — 살 때 단가를 다시 찾는다
    document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
    document.querySelectorAll('[data-side]').forEach(b => b.addEventListener('click', () => setSide(b.dataset.side)));
    name.addEventListener('change', () => {   // 이름을 다 치고 넘어감 — 한 사람뿐이면 부서를 채운다
        const hit = people().filter(p => p.name === clean(name.value));
        if (hit.length === 1 && !clean(dept.value)) { dept.value = autoDept = hit[0].dept; reprice(); }
    });
    dept.addEventListener('focus', () => showDepts(true));
    $('ss-depts').addEventListener('click', (e) => { const b = e.target.closest('[data-dept]'); if (b) { dept.value = b.dataset.dept; autoDept = ''; dept.classList.remove('bad'); reprice(); showDepts(false); focusFind(); } });
    dept.addEventListener('input', () => dept.classList.remove('bad'));
    // 이름·부서 칸에 바코드를 찍음 — 이름으로 저장되지 않게 비우고 상품으로 넣는다
    const enterText = (el, next) => (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        const sc = splitCode(el.value);
        if (sc) {
            el.value = sc.head;
            reprice();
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
    for (const id of ['ss-people', 'ss-recent']) $(id).addEventListener('click', (e) => { const b = e.target.closest('.ss-person'); if (b) pickPerson(b.dataset.name, b.dataset.dept); });
    $('ss-find').addEventListener('focus', () => renderPeople(false));
    $('ss-find').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onFind(); } });
    $('ss-find-btn').addEventListener('click', () => { onFind(); focusFind(); });
    $('ss-date').addEventListener('change', () => { renderDateNote(); renderChecks(); });
    // 날짜 칸에 커서가 있을 때 찍음 — 숫자가 날짜를 바꾸므로, 빠르게 이어 친 글자 + Enter 면 날짜를 되돌리고 상품으로 넣는다
    let typed = '', typedAt = 0, before = '';
    $('ss-date').addEventListener('keydown', (e) => {
        const now = performance.now();
        if (e.key === 'Enter') {
            e.preventDefault();
            if (typed.length >= 6 && now - typedAt < 100) { $('ss-date').value = before; renderDateNote(); onFind(typed); }
            typed = '';
            focusFind();
        } else if (keyChar(e).length === 1 && !e.ctrlKey && !e.metaKey) {
            if (now - typedAt > 100) { typed = ''; before = $('ss-date').value; }
            typed += keyChar(e);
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
        const { c, r } = e.target.closest('tr').dataset;
        commitNumber();
        cur.items = cur.items.filter(l => !sameLine(l, c, r));
        renderLines();
        focusFind();
    });
    $('ss-cost-retry').addEventListener('click', async () => { $('ss-cost-retry').disabled = true; await loadCostNow(); $('ss-cost-retry').disabled = false; focusFind(); });
    $('ss-save').addEventListener('click', save);
    $('ss-clear').addEventListener('click', async () => {
        if (saving || asking) return;
        if (dirty() && !(await ask((cur.unsure ? UNSURE_TEXT : '') + '입력한 내용을 모두 지울까요?', { title: '비우기', okText: '비우기' }))) return;
        resetForm(); say('ss-save-msg', ''); focusName();
    });
    $('ss-edit-cancel').addEventListener('click', async () => {
        if (saving || asking) return;
        if (dirty() && !(await ask('고친 내용을 저장하지 않고 그만둘까요?', { title: '고치기 그만', okText: '그만두기', cancelText: '계속 고치기' }))) return;
        const back = cur.editing && cur.editing.back;
        resetForm(); say('ss-save-msg', '');
        if (back) location.href = HIST_URL; else focusName();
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
        if (keyChar(e).length !== 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey || $('ss-main').hidden || asking || saving) return;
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
    $('ss-hist').hidden = !canHist();
    const today = kstDate(), yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4) === '-02-29' ? '-03-01' : today.slice(4)}`;
    resetForm();
    renderBasis();
    watchLocUpload(db, 'ss-loc-up', user.uid, renderChecks);
    watchCheck();
    const edit = new URLSearchParams(location.search).get('edit') || '';
    const wantsEdit = /^[A-Za-z0-9]{1,40}$/.test(edit), opening = wantsEdit && canHist() ? openEdit(edit) : null;
    if (wantsEdit && !opening) { history.replaceState(null, '', location.pathname); say('ss-save-msg', '지난 기록을 고치려면 「직원출고 이력」 권한도 필요합니다.', 'warn'); }
    loadData().then((okData) => { if (okData) { commitNumber(); renderLines(); } else say('ss-find-msg', '상품 정보를 불러오지 못했습니다. 상품을 찍으면 다시 시도합니다.', 'warn'); });
    await Promise.all([
        getDoc(CONFIG_REF).then((s) => {
            const cfg = s.exists() ? s.data() : {};
            me.name = memberNameFor(cfg.memberEmails, me.email) || '';
            setShellContext({ signedIn: true, uid: user.uid, ...(me.name ? { memberName: me.name } : {}) });
        }).catch((e) => console.warn('[직원출고] 설정 읽기 실패:', code(e))),
        loadPast(yearAgo, today).catch((e) => { console.warn('[직원출고] 기록 읽기 실패:', code(e)); if (!opening) say('ss-save-msg', '지난 기록을 불러오지 못했습니다. 저장은 할 수 있습니다.', 'warn'); }),
    ]);
    await opening;
    if (cur.editing) return;
    renderPeople(document.activeElement === $('ss-name'));
    if (document.activeElement === document.body && !scanCam.wanted()) focusName();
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
