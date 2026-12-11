// === js/worktime.js ===
// 🕘 출퇴근 기록표 — 팀 업무 기록과 완전히 분리된 외부 인원용 근무표.
//
// ⚠️ 이 화면은 팀 데이터에 손대지 않는다.
//    daily_data / history / partTimers / memberWages 어디에도 쓰지 않으며,
//    인건비·생산성·FTE·팀 결산 계산에도 들어가지 않는다.
//    (팀 알바는 기존 '알바 추가' 기능이 따로 있다. 그쪽과 섞이면
//     원가구조·결산 숫자가 흔들리므로 저장 경로부터 갈라 둔다.)
//
// 저장
//   persistent_data/worktime_people          명부 { people: [...] }
//   persistent_data/worktime_2026-09         그 달 기록 { records: { [personId]: { "01": {...} } }, extras?: { [personId]: [별도수당] } }
//     별도수당(2026-11-30) = { id, label, cny(위안, 빼면 음수), at, by } — 위안화 환산 금액에 더해 '합계(위안)' 를 만든다
//   → 달마다 문서를 나눈다. 한 문서에 몇 년치를 쌓으면 화면을 열 때마다 전부 읽는다.

import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import { setShellContext, goHome, onBeforeLeaveSave, leaveAlreadyConfirmed } from './app-shell-bridge.js?v=a34fa97eb8f6-738406a2';
import { memberNameFor } from './app-shell-data.js?v=c0969c70b4dc-5c2d130c';
import { escapeHtml as esc, showConfirm } from './utils.js?v=65bb3512764f-e315797c';
import { onPerm, canFeature } from './feature-gate.js?v=0a46999e5fad-cda21766';
import { doc, getDoc, setDoc, collection, getDocs, query, orderBy, startAt, endAt, documentId, FieldPath, deleteField }
    from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const { db, auth } = initializeFirebase();
const ROOT = ['artifacts', 'team-work-logger-v2', 'persistent_data'];
const peopleRef = () => doc(db, ...ROOT, 'worktime_people');
const monthRef = (ym) => doc(db, ...ROOT, `worktime_${ym}`);

const $ = (id) => document.getElementById(id);
const num = (v) => Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, '')) || 0;
const fmt = (v) => num(v).toLocaleString();
const uid = () => 'wt-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const pad2 = (n) => String(n).padStart(2, '0');
const DAY_NAME = ['일', '월', '화', '수', '목', '금', '토'];

let people = [];          // [{ id, name, wage, memo, active }]
let records = {};         // { [personId]: { "01": { in, out, breakMin, memo } } }
let extras = {};          // 그 달 별도수당 { [personId]: [{ id, label, cny, at, by }] } — records 와 같은 문서에 같이 저장
let recordsYm = '';       // records 가 어느 달 것인지(불러오는 중엔 currentYm 과 다를 수 있다)
let currentYm = '';       // 'YYYY-MM'
let currentPid = '';
let currentUser = '';
let editingPid = null;
let saveTimer = null;
// 불러오기에 성공한 것만 저장한다(실패한 채 빈 값으로 저장하면 문서 전체를 덮어쓴다)
let peopleOk = false;
const okMonths = new Set();
let wageTimer = null;     // 시급 저장은 기록 저장과 따로 예약(서로 취소하지 않게)
let pendingWage = false;  // 시급 저장이 예약돼 아직 안 보냈다
let inflight = 0;         // 보냈지만 응답을 아직 못 받은 저장 수(기록·명부) — 나가기 경고 판단용
let fx = { rate: 0, date: '' };   // 당일 위안 환율 (1 CNY = ? 원)
let selected = new Set();         // 일괄 처리 대상 날짜 키('01', '02' …)
// 편집 권한(worktime.edit, 권한 개편 2 — 2026-11-30). 판정(js/page-gate.js window.__perm) 전·없으면 보기만:
//   기록·확인·일괄·시급·인원·별도수당을 고치지 않는다(입력칸 잠금 + 저장 함수도 거부). 달 이동·엑셀·PDF 는 그대로.
let canEdit = false;
const RO_MSG = '출퇴근 기록표 편집 권한이 없습니다(보기만 할 수 있습니다). 필요하면 관리자에게 요청하세요.';
const RO_WAIT_MSG = '권한을 확인하는 중이거나 확인하지 못했습니다. 잠시 뒤 다시 하거나, 위쪽 안내의 [다시 시도]를 눌러 주세요.';
const editOk = () => {
    if (canEdit) return true;
    toast((typeof window !== 'undefined' && window.__perm) ? RO_MSG : RO_WAIT_MSG, true);   // 판정 전·실패는 권한 문제로 안내하지 않는다
    return false;
};

// ── 시간 계산 ────────────────────────────────────────────────────
/** 'HH:MM' → 분. 형식이 아니면 null. */
const toMin = (s) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
};

// 정규 근무(08:30~17:30) — 이 시간대로 꽉 채운 날만 휴게 60분이 자동으로 잡힌다.
const FULL_IN = '08:30', FULL_OUT = '17:30', FULL_BREAK = 60;

/** 휴게시간 기본값. 기본은 0이고, 정규 근무시간과 정확히 같은 날만 60분.
 *  (짧게 일한 날까지 자동으로 깎이면 실제와 어긋난다) */
const autoBreak = (rec) => {
    if (!rec) return 0;
    return (String(rec.in || '').trim() === FULL_IN && String(rec.out || '').trim() === FULL_OUT)
        ? FULL_BREAK : 0;
};

/** 하루치 계산. { gross, breakMin, worked } (분). 값이 없으면 null. */
const calcDay = (rec) => {
    if (!rec) return null;
    const i = toMin(rec.in), o = toMin(rec.out);
    if (i == null || o == null) return null;
    // 퇴근이 출근보다 이르면 자정을 넘긴 것으로 본다
    const gross = o >= i ? o - i : (24 * 60 - i) + o;
    const breakMin = (rec.breakMin === '' || rec.breakMin == null)
        ? autoBreak(rec) : Math.max(0, num(rec.breakMin));
    return { gross, breakMin, worked: Math.max(0, gross - breakMin) };
};

// ── 근무 확인 ────────────────────────────────────────────────────
// 한 달치 일정을 미리 넣어 두므로, 그날 정말 그대로 근무했는지 하루씩 확인해 표시한다.
// rec.ok = true 이면 확인됨(누가·언제 확인했는지도 함께 남긴다).
const isOk = (rec) => !!(rec && rec.ok);

/** 오늘(로컬) YYYY-MM-DD */
const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

/** 그날이 이미 지났는가(오늘은 아직 근무 중일 수 있으므로 제외) */
const isPastDay = (ym, day) => `${ym}-${pad2(day)}` < todayStr();

/** 확인이 필요한 날 — 지난 날짜인데 기록(일정)이 있고 아직 확인하지 않은 날 */
const needsCheck = (rec, ym, day) => {
    const c = calcDay(rec);
    return !!c && !isOk(rec) && isPastDay(ym, day);
};

const hoursText = (min) => {
    const v = Math.max(0, Math.round(min || 0));
    return `${Math.floor(v / 60)}:${pad2(v % 60)}`;
};
const hoursDecimal = (min) => (Math.max(0, min || 0) / 60);

// ── 날짜 ─────────────────────────────────────────────────────────
const thisYm = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`; };
const daysInMonth = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m, 0).getDate();
};
const weekdayOf = (ym, day) => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, day).getDay();
};
const shiftYm = (ym, delta) => {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
};

// ── 저장·불러오기 ────────────────────────────────────────────────
const toast = (msg, bad = false) => {
    const el = $('toast');
    el.textContent = msg;
    el.className = `fixed bottom-6 left-1/2 -translate-x-1/2 text-white text-sm px-4 py-2.5 rounded-xl shadow-lg z-[60] ${bad ? 'bg-red-600' : 'bg-slate-800'}`;
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2200);
    el.classList.remove('hidden');
};

/** 불러오기 실패 안내 — 토스트는 금방 사라지므로 화면 위에 계속 띄운다(저장은 막혀 있다). */
const showLoadError = (on) => {
    let el = $('wt-load-err');
    if (!on) { if (el) el.remove(); return; }
    if (!el) {
        el = document.createElement('div');
        el.id = 'wt-load-err';
        el.className = 'mx-2 mt-2 lg:mx-4 px-3 py-2 rounded-lg bg-red-50 border border-red-300 text-red-700 text-sm';
        el.textContent = '기록을 불러오지 못했습니다 — 저장은 막혀 있습니다. 새로고침해 주세요.';
        $('main').before(el);
    }
};

async function loadPeople() {
    const snap = await getDoc(peopleRef());
    people = (snap.exists() ? (snap.data().people || []) : []).map(p => ({
        id: p.id || uid(), name: p.name || '', wage: num(p.wage),
        memo: p.memo || '', active: p.active !== false
    }));
    peopleOk = true;
}

async function savePeople() {
    if (!canEdit) throw new Error(RO_MSG);
    if (!peopleOk) throw new Error('명부를 불러오지 못한 상태라 저장하지 않았습니다. 새로고침해 주세요.');
    inflight++;
    try {
        await setDoc(peopleRef(), {
            people, updatedAt: new Date().toISOString(), updatedBy: currentUser
        });
    } finally { inflight--; }
}

async function loadMonth(ym) {
    okMonths.delete(ym);
    const snap = await getDoc(monthRef(ym));
    if (ym !== currentYm) return;   // 그사이 다른 달로 옮겼으면 버린다(옛 달 기록이 새 달에 섞이지 않게)
    records = snap.exists() ? (snap.data().records || {}) : {};
    extras = snap.exists() ? cleanExtras(snap.data().extras) : {};
    recordsYm = ym;
    okMonths.add(ym);
}

async function saveMonth(ym = recordsYm, recs = records) {
    if (!canEdit) throw new Error(RO_MSG);
    if (!okMonths.has(ym)) throw new Error('이 달 기록을 불러오지 못한 상태라 저장하지 않았습니다. 새로고침해 주세요.');
    // records 칸만 통째로 바꾼다(mergeFields) — 같은 문서의 별도수당(extras)은 건드리지 않는다(다른 사람이 넣은 수당이 지워지지 않게, 2026-11-30)
    await setDoc(monthRef(ym), {
        records: recs, updatedAt: new Date().toISOString(), updatedBy: currentUser
    }, { mergeFields: ['records', 'updatedAt', 'updatedBy'] });
}

/** 한 사람의 별도수당 목록만 쓴다(extras.{pid} 칸 하나 — 다른 사람·records 는 그대로). 빈 목록이면 칸을 지운다 */
async function saveExtras(ym, pid, list) {
    if (!canEdit) throw new Error(RO_MSG);
    if (!okMonths.has(ym)) throw new Error('이 달 기록을 불러오지 못한 상태라 저장하지 않았습니다. 새로고침해 주세요.');
    inflight++;
    try {
        await setDoc(monthRef(ym), {
            extras: { [pid]: list.length ? list : deleteField() }, updatedAt: new Date().toISOString(), updatedBy: currentUser
        }, { mergeFields: [new FieldPath('extras', pid), 'updatedAt', 'updatedBy'] });
    } finally { inflight--; }
}
/** 화면 목록을 바꾸고 바로 저장 — 실패하면 화면도 되돌린다 */
async function setExtras(pid, next, doneMsg) {
    const ym = currentYm, prev = extrasOf(pid);
    if (next.length) extras[pid] = next; else delete extras[pid];
    renderSummary();
    try {
        await saveExtras(ym, pid, next);
        if (doneMsg) toast(doneMsg);
    } catch (e) {
        console.error(e);
        if (recordsYm === ym) { if (prev.length) extras[pid] = prev; else delete extras[pid]; renderSummary(); }
        toast('별도수당 저장 실패: ' + (e.message || e), true);
    }
}

// ── 별도수당(2026-11-30) ─────────────────────────────────────────
const round2 = (v) => Math.round(v * 100) / 100;
/** 저장값 → { pid: [{ id, label, cny, at, by }] } — 모양이 틀린 줄은 버린다 */
function cleanExtras(v) {
    const out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(pid => {
        const list = (Array.isArray(v[pid]) ? v[pid] : [])
            .filter(x => x && typeof x === 'object' && Number.isFinite(Number(x.cny)) && Number(x.cny) !== 0)
            .map(x => ({ id: String(x.id || uid()), label: String(x.label || '').slice(0, 40), cny: round2(Number(x.cny)), at: x.at || '', by: x.by || '' }));
        if (list.length) out[pid] = list;
    });
    return out;
}
const extrasOf = (pid) => extras[pid] || [];
const extrasSum = (pid) => round2(extrasOf(pid).reduce((s, x) => s + Number(x.cny || 0), 0));
const yuan = (v) => '¥ ' + Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
/** 월 위안화 = 환산(소수 2자리) + 별도수당. 환율이 없으면 base·total 이 null */
function cnyTotals(pid, pay) {
    const base = fx.rate > 0 ? round2(pay / fx.rate) : null;
    const extra = extrasSum(pid);
    return { base, extra, total: base == null ? null : round2(base + extra) };
}

/** 칸을 고칠 때마다 저장하면 요청이 너무 잦다. 잠깐 모았다가 한 번에 보낸다.
 *  달·기록은 예약하는 순간 잡아 둔다(그사이 달을 옮겨도 원래 달에 저장). */
let pendingSave = null;   // 예약된 저장 { ym, recs } — 달을 옮길 때 바로 보낸다
const runSave = async (p) => {
    inflight++;
    try { await saveMonth(p.ym, p.recs); } catch (e) { console.error(e); toast('저장 실패: ' + (e.message || e), true); }
    finally { inflight--; }
};
const queueSave = () => {
    const p = { ym: recordsYm, recs: records };
    clearTimeout(saveTimer);
    pendingSave = p;
    saveTimer = setTimeout(() => {
        if (pendingSave === p) pendingSave = null;
        runSave(p);
    }, 700);
};
/** 이 달 기록을 불러온 상태인가(불러오는 중·실패면 입력을 받지 않는다 — 다른 달 기록에 섞이지 않게) */
const monthReady = () => {
    if (!editOk()) return false;   // 이 함수는 고치는 동작에서만 부른다
    if (okMonths.has(currentYm) && recordsYm === currentYm) return true;
    toast('기록을 불러오는 중이거나 불러오지 못했습니다. 잠시 후 다시 해 주세요.', true);
    return false;
};
/** 예약된 기록 저장이 있으면 기다리지 않고 지금 보낸다(달 이동 전에 — 다른 달 예약에 취소되지 않게).
 *  달 이동은 응답을 기다리지 않는다(오프라인이면 달 이동이 멈춘다). 달·기록은 예약 때 잡아 두었고, 실패는 runSave 가 토스트.
 *  보낸 저장의 Promise 를 돌려준다(나가기 전 저장이 기다린다). 보낼 것이 없으면 undefined. */
const flushSave = () => {
    if (!pendingSave) return;
    const p = pendingSave;
    pendingSave = null;
    clearTimeout(saveTimer);
    return runSave(p);
};
/** 예약된 시급 저장이 있으면 지금 보낸다. 보낼 것이 없으면 undefined. */
const flushWage = () => {
    if (!pendingWage) return;
    pendingWage = false;
    clearTimeout(wageTimer);
    return savePeople().catch(err => toast('시급 저장 실패: ' + (err.message || err), true));
};

// ── 나가기 전 저장(2026-10-22) ──
// 칸을 고치고 0.7초 안에 메뉴로 옮기거나 탭을 닫으면 예약된 저장이 사라졌다.
// 공통 상단바 이동: 셸이 이 Promise 를 최대 3초 기다린 뒤 옮긴다.
onBeforeLeaveSave(() => Promise.all([flushSave(), flushWage()].filter(Boolean)));
// 탭 닫기·새로고침: 보낼 것이 남았거나 응답을 못 받았으면 지금 보내고 브라우저 경고를 띄운다(셸에서 이미 확인받았으면 묻지 않음)
window.addEventListener('beforeunload', (e) => {
    if (!(pendingSave || pendingWage || inflight > 0) || leaveAlreadyConfirmed()) return;
    flushSave(); flushWage();
    e.preventDefault();
    e.returnValue = '';
});
// 탭을 숨기면(모바일 홈 버튼·앱 전환) 바로 보낸다 — 그대로 종료될 수 있다
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { flushSave(); flushWage(); }
});

// ── 환율 ─────────────────────────────────────────────────────────
// 앱이 매일 아침 history/{날짜}.management.cnyRate 에 그날 환율을 넣어 둔다.
// 여기서는 **읽기만** 한다 — 팀 데이터를 건드리지 않는다는 원칙 그대로다.
//
// 월 총액을 '당일 환율' 하나로 환산한다. 오늘 값이 없으면(주말·휴일 등)
// 며칠 거슬러 올라가 가장 가까운 기록을 쓴다.
const FX_CACHE_KEY = 'worktime_cny_today';

async function loadRate() {
    try {
        const c = JSON.parse(localStorage.getItem(FX_CACHE_KEY) || 'null');
        if (c && c.rate > 0 && Date.now() - c.at < 6 * 3600 * 1000) { fx = c; return; }
    } catch (e) { /* 캐시가 깨졌으면 새로 읽는다 */ }

    fx = { rate: 0, date: '', at: Date.now() };
    const d = new Date();
    // 오늘부터 최대 7일 거슬러 올라간다. 보통은 첫 번째(오늘)에서 찾는다.
    for (let i = 0; i < 7; i++) {
        const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
        try {
            const snap = await getDoc(doc(db, 'artifacts', 'team-work-logger-v2', 'history', key));
            const r = snap.exists() ? num(snap.data()?.management?.cnyRate) : 0;
            if (r > 0) { fx = { rate: r, date: key, at: Date.now() }; break; }
        } catch (e) {
            console.warn('환율을 읽지 못했습니다:', e); break;
        }
        d.setDate(d.getDate() - 1);
    }
    try { localStorage.setItem(FX_CACHE_KEY, JSON.stringify(fx)); } catch (e) { }
}

// ── 그리기 ───────────────────────────────────────────────────────
const activePeople = () => people.filter(p => p.active);
const personById = (id) => people.find(p => p.id === id) || null;

function renderTabs() {
    const host = $('person-tabs');
    const list = activePeople();
    if (list.length === 0) {
        host.innerHTML = '<div class="text-[11px] text-slate-400 px-1 py-2">등록된 근무자가 없습니다.</div>';
        return;
    }
    host.innerHTML = list.map(p => {
        const t = monthTotals(p.id);
        return `<button class="p-card ${p.id === currentPid ? 'on' : ''}" data-pid="${esc(p.id)}">
            <div class="nm truncate" title="${esc(p.name || '')}">${esc(p.name || '이름없음')}</div>
            <div class="sub">${esc(t.days)}일 · ${esc(hoursText(t.workedMin))}</div>
        </button>`;
    }).join('');
}

function renderSheet() {
    const body = $('sheet-body');
    const p = personById(currentPid);
    if (!p) { body.innerHTML = ''; renderBulkBar(); renderSummary(); return; }
    const ro = canEdit ? '' : 'disabled';   // 보기 전용이면 칸 잠금

    const rec = records[p.id] || {};
    const n = daysInMonth(currentYm);
    const rows = [];
    for (let d = 1; d <= n; d++) {
        const key = pad2(d);
        const r = rec[key] || {};
        const wd = weekdayOf(currentYm, d);
        const calc = calcDay(r);
        let cls = wd === 0 ? 'sun' : wd === 6 ? 'sat' : '';
        if (needsCheck(r, currentYm, d)) cls += ' todo';
        rows.push(`
            <tr class="${cls}" data-day="${esc(key)}">
                <td><input type="checkbox" class="chk" ${selected.has(key) ? 'checked' : ''} ${ro}></td>
                <td><b>${esc(d)}</b> <span class="day-name">${esc(DAY_NAME[wd])}</span></td>
                <td><input class="t-in" data-f="in"  type="time" value="${esc(r.in || '')}" ${ro}></td>
                <td><input class="t-in" data-f="out" type="time" value="${esc(r.out || '')}" ${ro}></td>
                <td><input class="t-in b-in" data-f="breakMin" inputmode="numeric" ${ro}
                           placeholder="${esc(calc ? autoBreak(r) : '')}"
                           value="${r.breakMin === '' || r.breakMin == null ? '' : esc(r.breakMin)}"></td>
                <td class="tabular-nums ${calc ? 'font-bold text-slate-800' : 'text-slate-300'}">
                    ${esc(calc ? hoursText(calc.worked) : '-')}</td>
                <td>${okCellHtml(r, currentYm, d)}</td>
                <td><input class="t-in m-in" data-f="memo"
                           maxlength="30" value="${esc(r.memo || '')}" ${ro}></td>
            </tr>`);
    }
    body.innerHTML = rows.join('');
    renderBulkBar();
    renderSummary();
}

/** 확인 칸 HTML — 기록이 없는 날은 체크할 것이 없으므로 비워 둔다 */
function okCellHtml(rec, ym, day) {
    const c = calcDay(rec);
    if (!c) return '<span class="text-slate-300">-</span>';
    const done = isOk(rec);
    const todo = needsCheck(rec, ym, day);
    const tip = done
        ? `확인함${rec.okBy ? ' · ' + rec.okBy : ''}${rec.okAt ? ' · ' + rec.okAt : ''}`
        : (todo ? '아직 확인하지 않은 날입니다' : '근무 후 확인해 주세요');
    return `<label class="ok-cell" title="${esc(tip)}">
        <input type="checkbox" class="ok-box" ${done ? 'checked' : ''} ${canEdit ? '' : 'disabled'}>
        <span class="ok-txt ${esc(done ? 'ok-done' : (todo ? 'ok-todo' : 'text-slate-400'))}">${esc(done ? '확인' : (todo ? '미확인' : ''))}</span>
    </label>`;
}

/** 확인 상태 기록/해제 */
function setDayOk(pid, key, on) {
    const rec = (records[pid] || {})[key];
    if (!rec) return false;
    if (on) {
        if (!calcDay(rec)) return false;          // 출퇴근 시간이 없으면 확인할 것이 없다
        rec.ok = true;
        rec.okBy = String(currentUser || '').split('@')[0];
        rec.okAt = todayStr();
    } else {
        delete rec.ok; delete rec.okBy; delete rec.okAt;
    }
    return true;
}

/** 그 사람의 그 달 확인 현황 { done, target, todo } */
function checkStats(pid) {
    const rec = records[pid] || {};
    const n = daysInMonth(currentYm);
    let done = 0, target = 0, todo = 0;
    for (let d = 1; d <= n; d++) {
        const r = rec[pad2(d)];
        if (!calcDay(r)) continue;
        target++;
        if (isOk(r)) done++;
        else if (isPastDay(currentYm, d)) todo++;
    }
    return { done, target, todo };
}

function monthTotals(pid) {
    const rec = records[pid] || {};
    let workedMin = 0, days = 0;
    Object.keys(rec).forEach(k => {
        const c = calcDay(rec[k]);
        if (c && c.worked > 0) { workedMin += c.worked; days++; }
    });
    return { workedMin, days };
}

function renderSummary() {
    const p = personById(currentPid);
    if (!p) {
        $('summary').innerHTML = ''; $('fx-note').textContent = ''; renderExtras();
        const m = $('summary-mini'); if (m) m.textContent = '요약';
        return;
    }
    const { workedMin, days } = monthTotals(p.id);
    const hours = hoursDecimal(workedMin);
    // 총금액은 분 단위까지 그대로 곱한 뒤 원 단위에서 버린다
    const pay = Math.floor(hours * num(p.wage));

    // 왼쪽에 세로로 쌓이는 카드 — 좁은 화면에서는 2열로 접힌다
    const card = (label, value, sub = '', color = 'text-slate-800') => `
        <div class="bg-white rounded-xl border border-slate-200 px-3 py-2 text-center">
            <div class="text-[11px] text-slate-500 mb-0.5">${esc(label)}</div>
            <div class="text-lg font-extrabold ${esc(color)} tabular-nums leading-tight">${esc(value)}</div>
            ${sub ? `<div class="text-[10px] text-slate-400 mt-0.5 leading-tight">${esc(sub)}</div>` : ''}
        </div>`;

    // 월 총액을 당일 환율 하나로 환산한다 + 별도수당(위안)
    const ct = cnyTotals(p.id, pay);
    const cnyText = ct.base > 0 ? yuan(ct.base) : '-';

    const ck = checkStats(p.id);
    const ckColor = ck.todo > 0 ? 'text-amber-600' : (ck.target > 0 && ck.done === ck.target ? 'text-emerald-600' : 'text-slate-800');
    const ckSub = ck.todo > 0 ? `지난 날짜 중 ${ck.todo}일 미확인` : (ck.target === 0 ? '기록 없음' : '모두 확인함');

    const mini = $('summary-mini');
    if (mini) mini.textContent = `${days}일 · ${hoursText(workedMin)}${ck.todo > 0 ? ` · 미확인 ${ck.todo}` : ''}`;

    $('summary').innerHTML =
        card('근무 확인', `${ck.done} / ${ck.target}일`, ckSub, ckColor)
        + card('근무 일수', days + '일')
        + card('월 총 근무시간', hoursText(workedMin), hours.toFixed(2) + ' 시간')
        + card('월 총금액', fmt(pay) + '원', '연장·야간·주휴수당 미포함', 'text-indigo-700')
        + card('위안화 환산', cnyText, '당일 환율 기준', 'text-slate-800')
        + (ct.extra !== 0
            ? card('합계(위안)', ct.total == null ? '-' : yuan(ct.total),
                   `별도수당 ${ct.extra > 0 ? '+' : ''}${yuan(ct.extra)}${ct.total == null ? ' · 환율 없음' : ''}`, 'text-emerald-700')
            : '');
    renderExtras();

    // 어떤 환율이 쓰였는지 밝힌다. 숫자만 보여주면 근거를 알 수 없다.
    const note = $('fx-note');
    if (!note) return;
    if (fx.rate <= 0) {
        note.innerHTML = '<span class="text-amber-600">환율 기록을 찾지 못해 위안화로 환산하지 못했습니다.</span>';
        return;
    }
    const today = `${new Date().getFullYear()}-${pad2(new Date().getMonth() + 1)}-${pad2(new Date().getDate())}`;
    const stale = fx.date && fx.date !== today ? ` <span class="text-amber-600">(오늘 환율이 아직 없어 ${esc(fx.date)} 값을 씁니다)</span>` : '';
    note.innerHTML = `적용 환율 1위안 = ${esc(fx.rate.toLocaleString())}원 · ${esc(fx.date)} 기준${stale}`;
}

/** 별도수당 목록 + 추가 칸(왼쪽 요약 아래). 금액은 위안, 빼려면 음수 */
function renderExtras() {
    const box = $('extras');
    if (!box) return;
    const p = personById(currentPid);
    if (!p) { box.innerHTML = ''; return; }
    // 입력 중인 값은 다시 그려도 남긴다(시간 칸을 고칠 때마다 요약을 다시 그린다) — 사람·달이 바뀌면 비운다
    const same = box.dataset.pid === p.id && box.dataset.ym === currentYm;
    const keepLabel = same && $('extra-label') ? $('extra-label').value : '';
    const keepCny = same && $('extra-cny') ? $('extra-cny').value : '';
    const focusId = same && document.activeElement && ['extra-label', 'extra-cny'].includes(document.activeElement.id) ? document.activeElement.id : '';
    box.dataset.pid = p.id; box.dataset.ym = currentYm;
    const list = extrasOf(p.id);
    const rows = list.map(x => `
        <div class="flex items-center gap-1.5 text-xs py-1 border-b border-slate-100 last:border-0">
            <span class="flex-1 min-w-0 truncate text-slate-700" title="${esc(x.label)}">${esc(x.label || '별도수당')}</span>
            <span class="tabular-nums font-bold ${x.cny < 0 ? 'text-red-600' : 'text-slate-800'}">${x.cny > 0 ? '+' : ''}${esc(yuan(x.cny))}</span>
            <button type="button" data-extra-del="${esc(x.id)}" class="text-slate-400 hover:text-red-600 px-1" title="이 수당 지우기">✕</button>
        </div>`).join('');
    box.innerHTML = `
        <div class="bg-white rounded-xl border border-slate-200 px-2.5 py-2">
            <div class="text-[11px] font-bold text-slate-500 mb-1">별도수당 (위안)</div>
            ${rows || '<div class="text-[11px] text-slate-400 py-1">없음 — 추가하면 합계(위안)에 더해집니다</div>'}
            <div class="wt-edit flex flex-col gap-1 mt-1.5">
                <input id="extra-label" maxlength="40" placeholder="항목 (예: 교통비)" class="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg">
                <div class="flex gap-1">
                    <input id="extra-cny" inputmode="decimal" placeholder="금액 ¥ (빼면 -)" class="flex-1 min-w-0 px-2 py-1 text-xs border border-slate-300 rounded-lg text-right">
                    <button type="button" id="btn-extra-add" class="shrink-0 text-xs font-bold px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white">추가</button>
                </div>
            </div>
        </div>`;
    $('extra-label').value = keepLabel;
    $('extra-cny').value = keepCny;
    if (focusId) $(focusId).focus();
}

$('extras')?.addEventListener('click', async (e) => {
    const p = personById(currentPid);
    if (!p) return;
    const del = e.target.closest('[data-extra-del]');
    if (del) {
        if (!monthReady()) return;
        const pid = p.id, ym = currentYm;
        const x = extrasOf(pid).find(v => v.id === del.dataset.extraDel);
        if (!x) return;
        if (!(await showConfirm(`별도수당 “${x.label || '별도수당'} ${yuan(x.cny)}” 을 지울까요?`, { title: '별도수당 지우기', okText: '지우기' }))) return;
        if (!monthReady() || currentPid !== pid || currentYm !== ym) return;   // 확인창 사이에 달·사람을 옮겼으면 그만
        setExtras(pid, extrasOf(pid).filter(v => v.id !== x.id), '지웠습니다.');
        return;
    }
    if (e.target.closest('#btn-extra-add')) addExtra();
});
$('extras')?.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;   // 한글 조합 중 Enter 는 두 번 온다(두 번째만 받음)
    if (e.key === 'Enter' && (e.target.id === 'extra-cny' || e.target.id === 'extra-label')) { e.preventDefault(); addExtra(); }
});
function addExtra() {
    const p = personById(currentPid);
    if (!p || !monthReady()) return;
    const label = String($('extra-label').value || '').trim().slice(0, 40);
    const raw = String($('extra-cny').value || '').replace(/[,\s¥]/g, '');
    const v = /^[+-]?\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;   // 0x10·1e3 같은 표기는 받지 않는다
    if (!raw || !Number.isFinite(v) || round2(v) === 0) { toast('금액(위안)을 숫자로 넣어 주세요. 빼려면 앞에 - 를 붙입니다.', true); $('extra-cny').focus(); return; }
    if (Math.abs(v) >= 1e7) { toast('금액이 너무 큽니다.', true); return; }
    const next = [...extrasOf(p.id), { id: uid(), label: label || '별도수당', cny: round2(v), at: new Date().toISOString(), by: currentUser }];
    $('extra-label').value = ''; $('extra-cny').value = '';
    setExtras(p.id, next, `별도수당 ${yuan(round2(v))} 추가`);
    $('extra-label')?.focus();
}

function renderAll() {
    const list = activePeople();
    if (list.length === 0) {
        currentPid = '';
        $('empty-state').classList.remove('hidden');
    } else {
        if (!list.some(p => p.id === currentPid)) currentPid = list[0].id;
        $('empty-state').classList.add('hidden');
    }
    const [ly, lm] = currentYm.split('-');
    $('month-label').textContent = `${ly}년 ${Number(lm)}월`;
    const p = personById(currentPid);
    $('wage-input').value = p ? fmt(p.wage) : '';
    $('wage-input').disabled = !p || !canEdit;
    renderTabs();
    renderSheet();
}

// ── 입력 처리 ────────────────────────────────────────────────────
$('sheet-body').addEventListener('input', (e) => {
    const el = e.target.closest('[data-f]');
    if (!el || !currentPid) return;
    const tr = el.closest('tr');
    const day = tr?.dataset.day;
    if (!day) return;
    if (!monthReady()) return;

    if (!records[currentPid]) records[currentPid] = {};
    const rec = records[currentPid][day] || (records[currentPid][day] = {});
    const f = el.dataset.f;
    rec[f] = f === 'breakMin' ? el.value.replace(/[^0-9]/g, '') : el.value;

    // 시간을 고치면 이전 확인은 무효 — 다시 확인하도록 해제한다
    if (f !== 'memo' && isOk(rec)) {
        setDayOk(currentPid, day, false);
        const box = tr.querySelector('.ok-box');
        if (box) box.checked = false;
        const txt = tr.querySelector('.ok-txt');
        if (txt) { txt.textContent = '미확인'; txt.className = 'ok-txt ok-todo'; }
        toast('시간이 바뀌어 확인 표시를 해제했습니다.');
    }

    // 아무 값도 없는 날은 저장하지 않는다(빈 칸이 문서에 쌓이지 않도록)
    if (!rec.in && !rec.out && !rec.memo && !rec.breakMin) delete records[currentPid][day];

    // 근무시간 칸과 합계만 다시 그린다 — 표 전체를 다시 그리면 입력 흐름이 끊긴다
    const calc = calcDay(records[currentPid][day]);
    const cell = tr.children[5];
    cell.textContent = calc ? hoursText(calc.worked) : '-';
    cell.className = `tabular-nums ${calc ? 'font-bold text-slate-800' : 'text-slate-300'}`;
    const bIn = tr.querySelector('[data-f="breakMin"]');
    if (bIn) bIn.placeholder = calc ? String(autoBreak(records[currentPid][day])) : '';

    renderSummary();
    queueSave();
});

// ── 일괄 입력·수정·삭제 ──────────────────────────────────────────
// 여러 날을 체크해 한 번에 넣거나 지운다.
// 비워 둔 칸은 건드리지 않는다 — '출근만 일괄 수정' 같은 쓰임을 막지 않기 위함.
function renderBulkBar() {
    const bar = $('bulk-bar');
    if (!bar) return;
    const n = selected.size;
    bar.classList.toggle('hidden', n === 0 || !canEdit);
    const cnt = $('bulk-count');
    if (cnt) cnt.textContent = `${n}일 선택됨`;

    // 전체 선택 체크박스 상태(일부만 선택되면 중간 표시)
    const all = $('chk-all');
    if (all) {
        const total = daysInMonth(currentYm);
        all.checked = n > 0 && n === total;
        all.indeterminate = n > 0 && n < total;
    }
}

/** 체크 상태를 화면에 반영한다(표를 다시 그리지 않는다 — 입력 중인 칸이 날아가지 않도록) */
function syncCheckboxes() {
    document.querySelectorAll('#sheet-body tr').forEach(tr => {
        const box = tr.querySelector('.chk');
        if (box) box.checked = selected.has(tr.dataset.day);
    });
    renderBulkBar();
}

const dayHasData = (key) => {
    const r = (records[currentPid] || {})[key];
    return !!(r && (r.in || r.out || r.memo || r.breakMin));
};

document.querySelectorAll('.sel-btn').forEach(btn => btn.addEventListener('click', () => {
    if (!currentPid) return;
    const mode = btn.dataset.sel;
    selected = new Set();
    if (mode !== 'none') {
        const n = daysInMonth(currentYm);
        for (let d = 1; d <= n; d++) {
            const key = pad2(d), wd = weekdayOf(currentYm, d);
            const isWeekend = wd === 0 || wd === 6;
            if (mode === 'all'
                || (mode === 'weekday' && !isWeekend)
                || (mode === 'weekend' && isWeekend)
                || (mode === 'filled' && dayHasData(key))) selected.add(key);
        }
    }
    syncCheckboxes();
}));

$('chk-all')?.addEventListener('change', (e) => {
    if (!currentPid) return;
    selected = new Set();
    if (e.target.checked) {
        const n = daysInMonth(currentYm);
        for (let d = 1; d <= n; d++) selected.add(pad2(d));
    }
    syncCheckboxes();
});

$('sheet-body').addEventListener('change', (e) => {
    // 근무 확인 체크
    const okBox = e.target.closest('.ok-box');
    if (okBox) {
        const key = okBox.closest('tr')?.dataset.day;
        if (!key || !currentPid) return;
        if (!monthReady()) { okBox.checked = !okBox.checked; return; }
        if (!setDayOk(currentPid, key, okBox.checked)) { okBox.checked = false; return; }
        renderSheet();
        renderSummary();
        queueSave();
        return;
    }

    const box = e.target.closest('.chk');
    if (!box) return;
    const key = box.closest('tr')?.dataset.day;
    if (!key) return;
    if (box.checked) selected.add(key); else selected.delete(key);
    renderBulkBar();
});

$('btn-bulk-apply').addEventListener('click', async () => {
    if (!currentPid || selected.size === 0) return;
    const vIn = $('bulk-in').value.trim();
    const vOut = $('bulk-out').value.trim();
    const vBreak = $('bulk-break').value.replace(/[^0-9]/g, '');
    if (!vIn && !vOut && !vBreak) { toast('넣을 값을 하나 이상 입력해 주세요.', true); return; }
    if (!monthReady()) return;

    if (!records[currentPid]) records[currentPid] = {};
    selected.forEach(key => {
        const rec = records[currentPid][key] || (records[currentPid][key] = {});
        if (vIn) rec.in = vIn;
        if (vOut) rec.out = vOut;
        if (vBreak !== '') rec.breakMin = vBreak;
        // 시간이 바뀌었으므로 이전 확인은 무효
        delete rec.ok; delete rec.okBy; delete rec.okAt;
    });

    renderSheet();
    try { await saveMonth(); toast(`${selected.size}일에 적용했습니다.`); }
    catch (e) { toast('저장 실패: ' + (e.message || e), true); }
});

// 선택한 날짜를 한 번에 확인 처리 / 해제
const bulkOk = async (on) => {
    if (!currentPid || selected.size === 0) return;
    if (!monthReady()) return;
    let n = 0;
    selected.forEach(key => { if (setDayOk(currentPid, key, on)) n++; });
    if (n === 0) { toast(on ? '확인할 기록이 없습니다.' : '해제할 기록이 없습니다.'); return; }
    renderSheet();
    try { await saveMonth(); toast(`${n}일을 ${on ? '확인 처리' : '확인 해제'}했습니다.`); }
    catch (e) { toast('저장 실패: ' + (e.message || e), true); }
};
$('btn-bulk-ok')?.addEventListener('click', () => bulkOk(true));
$('btn-bulk-unok')?.addEventListener('click', () => bulkOk(false));

$('btn-bulk-clear').addEventListener('click', async () => {
    if (!currentPid || selected.size === 0) return;
    if (!monthReady()) return;
    const withData = [...selected].filter(dayHasData).length;
    if (withData === 0) { toast('선택한 날에 지울 기록이 없습니다.'); return; }
    if (!(await showConfirm(`선택한 ${selected.size}일 중 기록이 있는 ${withData}일을 지웁니다.

되돌릴 수 없습니다. 계속할까요?`, { okText: '지우기', danger: true }))) return;

    selected.forEach(key => { if (records[currentPid]) delete records[currentPid][key]; });
    renderSheet();
    try { await saveMonth(); toast(`${withData}일을 지웠습니다.`); }
    catch (e) { toast('저장 실패: ' + (e.message || e), true); }
});

// 📱 모바일에서 접어 둔 영역(요약 · 선택/시급 도구) 열고 닫기. PC 에서는 CSS 가 무시한다.
const bindMobileToggle = (btnId, panelIds) => {
    const btn = $(btnId);
    if (!btn) return;
    btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(open));
        panelIds.forEach(id => $(id)?.classList.toggle('m-collapsed', !open));
        const arrow = btn.lastChild;
        if (arrow && arrow.nodeType === Node.TEXT_NODE) arrow.textContent = arrow.textContent.replace(/[▾▴]\s*$/, open ? '▴' : '▾');
    });
};
bindMobileToggle('btn-m-summary', ['m-summary-panel']);
bindMobileToggle('btn-m-tools', ['m-tools-sel', 'm-tools-wage']);

$('person-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pid]');
    if (!btn) return;
    currentPid = btn.dataset.pid;
    selected = new Set();
    renderAll();
});

$('wage-input').addEventListener('input', (e) => {
    const p = personById(currentPid);
    if (!p || !editOk()) return;
    p.wage = num(e.target.value);
    renderSummary();
    clearTimeout(wageTimer);
    pendingWage = true;
    wageTimer = setTimeout(async () => {
        pendingWage = false;
        try { await savePeople(); } catch (err) { toast('시급 저장 실패: ' + (err.message || err), true); }
    }, 700);
});
$('wage-input').addEventListener('blur', (e) => {
    const p = personById(currentPid);
    if (p) e.target.value = fmt(p.wage);
});

// ── 월 이동 ──────────────────────────────────────────────────────
const goMonth = async (ym) => {
    flushSave();
    currentYm = ym;
    selected = new Set();
    try {
        await Promise.all([loadMonth(ym), loadRate()]);
    } catch (e) {
        console.error(e); toast('기록을 불러오지 못했습니다.', true);
        if (ym === currentYm) { records = {}; extras = {}; recordsYm = ym; }
    }
    if (ym !== currentYm) return;   // 그사이 다른 달로 옮겼으면 그쪽이 그린다
    showLoadError(!peopleOk || !okMonths.has(currentYm));
    renderAll();
};
$('btn-prev').addEventListener('click', () => goMonth(shiftYm(currentYm, -1)));
$('btn-next').addEventListener('click', () => goMonth(shiftYm(currentYm, 1)));
$('btn-this').addEventListener('click', () => goMonth(thisYm()));

// ── 인원 등록·수정 ───────────────────────────────────────────────
const openPersonModal = (pid) => {
    editingPid = pid || null;
    const p = pid ? personById(pid) : null;
    $('person-modal-title').textContent = p ? '인원 수정' : '인원 등록';
    $('p-name').value = p ? p.name : '';
    $('p-wage').value = p ? fmt(p.wage) : '';
    $('p-memo').value = p ? p.memo : '';
    $('p-active').checked = p ? p.active : true;
    $('btn-delete-person').classList.toggle('hidden', !p);
    $('person-modal').classList.remove('hidden');
    setTimeout(() => $('p-name').focus(), 30);
};
const closePersonModal = () => $('person-modal').classList.add('hidden');

$('btn-add-person').addEventListener('click', () => { if (editOk()) openPersonModal(null); });
$('btn-add-person-side')?.addEventListener('click', () => { if (editOk()) openPersonModal(null); });
$('btn-edit-person').addEventListener('click', () => { if (currentPid && editOk()) openPersonModal(currentPid); });
document.querySelectorAll('[data-close-person]').forEach(b => b.addEventListener('click', closePersonModal));
$('person-modal').addEventListener('click', (e) => { if (e.target === $('person-modal')) closePersonModal(); });

$('btn-save-person').addEventListener('click', async () => {
    const name = $('p-name').value.trim();
    if (!name) { toast('이름을 입력해 주세요.', true); return; }
    const data = { name, wage: num($('p-wage').value), memo: $('p-memo').value.trim(), active: $('p-active').checked };

    if (editingPid) {
        const p = personById(editingPid);
        if (p) Object.assign(p, data);
    } else {
        const p = { id: uid(), ...data };
        people.push(p);
        currentPid = p.id;
    }
    try {
        await savePeople();
        closePersonModal();
        renderAll();
        toast('저장했습니다.');
    } catch (e) { toast('저장 실패: ' + (e.message || e), true); }
});

// 삭제는 기록까지 사라지므로 한 번 더 묻는다.
// 보통은 '사용 중' 을 꺼서 숨기는 편이 안전하다(기록 보존).
$('btn-delete-person').addEventListener('click', async () => {
    const p = personById(editingPid);
    if (!p) return;
    const { workedMin, days } = monthTotals(p.id);
    const warn = days > 0
        ? `\n\n이번 달에 ${days}일(${hoursText(workedMin)}) 기록이 있습니다.`
        : '';
    if (!(await showConfirm(`'${p.name}' 을(를) 명부에서 지울까요?${warn}\n\n지난달 기록은 그대로 남지만 화면에서 볼 수 없게 됩니다.\n숨기기만 하려면 '사용 중' 을 끄세요.`,
        { title: '명부에서 지울까요?', okText: '지우기', danger: true }))) return;

    people = people.filter(x => x.id !== p.id);
    try {
        await savePeople();
        closePersonModal();
        renderAll();
        toast('삭제했습니다.');
    } catch (e) { toast('삭제 실패: ' + (e.message || e), true); }
});

// ── 엑셀 ─────────────────────────────────────────────────────────
$('btn-excel').addEventListener('click', () => {
    const p = personById(currentPid);
    if (!p) { toast('인원을 먼저 등록해 주세요.', true); return; }
    const rec = records[p.id] || {};
    const n = daysInMonth(currentYm);
    const rows = [];
    for (let d = 1; d <= n; d++) {
        const key = pad2(d), r = rec[key] || {}, c = calcDay(r);
        rows.push({
            '날짜': `${currentYm}-${key}`,
            '요일': DAY_NAME[weekdayOf(currentYm, d)],
            '출근': r.in || '', '퇴근': r.out || '',
            '휴게(분)': c ? c.breakMin : '',
            '근무시간': c ? hoursText(c.worked) : '',
            '확인': c ? (r.ok ? '확인' : '미확인') : '',
            '확인일': r.okAt || '',
            '근무시간(소수)': c ? Number(hoursDecimal(c.worked).toFixed(2)) : '',
            '금액(원)': c ? Math.floor(hoursDecimal(c.worked) * num(p.wage)) : '',
            '메모': r.memo || ''
        });
    }
    const { workedMin, days } = monthTotals(p.id);
    const hours = hoursDecimal(workedMin);
    const pay = Math.floor(hours * num(p.wage));
    rows.push({});
    rows.push({ '날짜': '합계', '요일': `${days}일`, '근무시간': hoursText(workedMin),
                '근무시간(소수)': Number(hours.toFixed(2)), '금액(원)': pay });
    rows.push({ '날짜': '시급(원)', '금액(원)': num(p.wage) });
    const ct = cnyTotals(p.id, pay);
    if (fx.rate > 0) {
        rows.push({ '날짜': `환율(${fx.date})`, '금액(원)': fx.rate });
        rows.push({ '날짜': '금액(위안)', '금액(원)': ct.base });
    }
    extrasOf(p.id).forEach(x => rows.push({ '날짜': '별도수당(위안)', '요일': x.label || '', '금액(원)': x.cny }));
    if (ct.extra !== 0) rows.push({ '날짜': '합계(위안)', '금액(원)': ct.total == null ? '' : ct.total, '메모': ct.total == null ? `환율 없음 — 별도수당 합 ${ct.extra}위안` : '' });
    rows.push({ '날짜': '참고', '메모': '연장·야간·주휴수당 미포함 · 위안화는 당일 환율로 총액 환산' + (ct.extra !== 0 ? ' · 합계(위안) = 금액(위안) + 별도수당' : '') });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, currentYm);
    XLSX.writeFile(wb, `출퇴근기록표_${p.name}_${currentYm}.xlsx`);
});

// ── PDF ──────────────────────────────────────────────────────────
// 엑셀과 같은 내용을 A4 세로 한 장으로(그 달 모든 날 + 합계·시급·금액·환율). 화면을 캡처하지 않고 인쇄용 표를 따로 그린다.
// 결산 PDF(js/ui-history-settlement.js)에서 겪은 함정을 그대로 피한다 — 이 화면도 body 가 h-screen·overflow-hidden 이다.
//   · 임시 상자는 문서 흐름 안 · body 맨 앞(fixed/absolute 거나 화면 아래로 밀리면 높이 0·어긋난 캡처)
//   · 캡처하는 동안 body·html 의 overflow 를 푼다
//   · 표 폭은 A4 인쇄 폭(190mm = 96dpi 에서 718px)에 맞춘다 — html2pdf 가 그 폭의 상자에 넣어 가운데 정렬하므로,
//     더 넓으면 오른쪽이 잘린다. html2canvas 의 windowWidth 는 건드리지 않는다(실제 창 폭과 다르면 가운데 정렬 위치가
//     어긋나 넓은 화면에서 왼쪽이 통째로 잘렸다 — 2026-10-30 실제 사고). 폭·높이(width/height)만 상자 크기로 준다
//   · pagebreak.avoid 는 이 방식에서 듣지 않으므로 넘치면 글자·여백을 줄여 한 장에 맞춘다
const PDF_W = 718;                                // A4 세로 인쇄 폭 190mm ↔ 718px (96dpi, html2pdf 의 기준)
const PDF_PAGE_H = Math.floor(PDF_W * 277 / 190);  // 인쇄 높이 277mm(여백 10mm×2 제외) — 같은 비율
$('btn-pdf').addEventListener('click', async () => {
    const p = personById(currentPid);
    if (!p) { toast('인원을 먼저 등록해 주세요.', true); return; }
    if (typeof html2pdf === 'undefined') { toast('PDF 라이브러리를 불러오지 못했습니다. 새로고침 후 다시 해 주세요.', true); return; }
    const btn = $('btn-pdf');
    btn.disabled = true;
    let wrap = null;
    const prevBody = document.body.style.overflow, prevHtml = document.documentElement.style.overflow;
    try {
        const rec = records[p.id] || {};
        const n = daysInMonth(currentYm);
        const [y, m] = currentYm.split('-');
        const td = 'border:1px solid #CBD5E1;padding:var(--pad) 6px;';
        let body = '';
        for (let d = 1; d <= n; d++) {
            const key = pad2(d), r = rec[key] || {}, c = calcDay(r);
            const wd = weekdayOf(currentYm, d);
            const bg = wd === 0 || wd === 6 ? 'background:#F1F5F9;color:#64748B;' : '';
            body += `<tr style="${esc(bg)}">`
                + `<td style="${esc(td)}text-align:center;">${Number(m)}/${esc(d)}</td>`
                + `<td style="${esc(td)}text-align:center;">${esc(DAY_NAME[wd])}</td>`
                + `<td style="${esc(td)}text-align:center;">${esc(r.in || '')}</td>`
                + `<td style="${esc(td)}text-align:center;">${esc(r.out || '')}</td>`
                + `<td style="${esc(td)}text-align:right;">${esc(c ? c.breakMin + '분' : '')}</td>`
                + `<td style="${esc(td)}text-align:right;">${c ? esc(hoursText(c.worked)) : ''}</td>`
                + `<td style="${esc(td)}text-align:right;">${esc(c ? fmt(Math.floor(hoursDecimal(c.worked) * num(p.wage))) : '')}</td>`
                + `<td style="${esc(td)}text-align:center;">${esc(c ? (r.ok ? '확인' : '미확인') : '')}</td>`
                + `<td style="${esc(td)}word-break:break-all;">${esc(r.memo || '')}</td></tr>`;
        }
        const { workedMin, days } = monthTotals(p.id);
        const pay = Math.floor(hoursDecimal(workedMin) * num(p.wage));
        const ct = cnyTotals(p.id, pay);   // 요약·엑셀과 같은 반올림
        const th = `${td}background:#E2E8F0;font-weight:700;text-align:center;`;
        const sumRow = (label, value) =>   // 글자를 받아 여기서 한 번만 escape
            `<tr><td style="${esc(td)}background:#F8FAFC;font-weight:700;width:40%;">${esc(label)}</td><td style="${esc(td)}text-align:right;">${esc(value)}</td></tr>`;
        const cols = [['날짜', 9], ['요일', 6], ['출근', 9], ['퇴근', 9], ['휴게', 8], ['근무시간', 10], ['금액(원)', 12], ['확인', 8], ['메모', 29]];
        wrap = document.createElement('div');
        wrap.style.cssText = 'height:0;overflow:hidden;';
        const holder = document.createElement('div');
        holder.style.cssText = `width:${PDF_W}px;box-sizing:border-box;background:#fff;color:#0F172A;padding:12px 16px;`
            + 'font-family:"Pretendard","Malgun Gothic",sans-serif;font-size:11px;line-height:1.35;--pad:3px;';
        holder.innerHTML = `<div style="font-size:17px;font-weight:800;margin-bottom:2px;">출퇴근 기록표 — ${esc(p.name)}</div>`
            + `<div style="color:#475569;margin-bottom:8px;">${Number(y)}년 ${Number(m)}월 · 출력 ${esc(new Date().toLocaleDateString('ko-KR'))}</div>`
            + `<table style="width:100%;table-layout:fixed;border-collapse:collapse;"><colgroup>${cols.map(([, w]) => `<col style="width:${esc(w)}%">`).join('')}</colgroup>`
            + `<thead><tr>${cols.map(([h]) => `<th style="${esc(th)}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`
            + `<table style="width:55%;border-collapse:collapse;margin-top:10px;margin-left:auto;">`
            + sumRow('근무일', `${days}일`)
            + sumRow('근무시간 합계', hoursText(workedMin))
            + sumRow('시급', `${fmt(p.wage)}원`)
            + sumRow('금액', `${fmt(pay)}원`)
            + (ct.base != null ? sumRow(`환율(${fx.date})`, `1위안 = ${fx.rate}원`) + sumRow('금액(위안)', `${ct.base.toFixed(2)} 위안`) : '')
            + extrasOf(p.id).map(x => sumRow(`별도수당 · ${x.label || ''}`, `${x.cny > 0 ? '+' : ''}${x.cny.toFixed(2)} 위안`)).join('')
            + (ct.extra !== 0 ? sumRow('합계(위안)', ct.total != null ? `${ct.total.toFixed(2)} 위안` : '환율 없음') : '')
            + `</table><div style="color:#64748B;margin-top:6px;font-size:10px;">연장·야간·주휴수당 미포함 · 위안화는 당일 환율로 총액 환산</div>`;
        wrap.appendChild(holder);
        document.body.insertBefore(wrap, document.body.firstChild);
        document.body.style.overflow = 'visible';
        document.documentElement.style.overflow = 'visible';

        // 한 장에 안 들어가면(메모가 길게 접힌 날이 많을 때) 글자·줄 여백을 조금씩 줄인다
        for (let i = 0; i < 6 && holder.scrollHeight > PDF_PAGE_H; i++) {
            holder.style.fontSize = `${10.5 - i * 0.5}px`;
            holder.style.setProperty('--pad', `${Math.max(0, 2 - i * 0.5)}px`);
        }
        // 그래도 넘치면 표를 넓힌다 — 메모 줄바꿈이 줄고, PDF 는 폭에 맞춰 줄여 넣으므로 세로/가로 비율이 A4 안에 들면 한 장이 된다
        for (let w = PDF_W; w < 1600 && holder.scrollHeight / holder.scrollWidth > PDF_PAGE_H / PDF_W; ) {
            w += 120;
            holder.style.width = `${w}px`;
        }
        const capW = Math.ceil(holder.scrollWidth), capH = Math.ceil(holder.scrollHeight);
        if (capH < 50) throw new Error('내용 높이를 계산하지 못했습니다');
        await html2pdf().from(holder).set({
            margin: [10, 10, 10, 10],
            filename: `출퇴근기록표_${p.name}_${currentYm}.pdf`.replace(/[\\/:*?"<>|]/g, ''),
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0,
                           width: capW, height: capH },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            pagebreak: { mode: [] }
        }).save();
    } catch (e) {
        console.error('출퇴근 기록표 PDF 저장 실패:', e && e.message ? e.message : e);
        toast('PDF 저장 중 오류가 발생했습니다.', true);
    } finally {
        document.body.style.overflow = prevBody;
        document.documentElement.style.overflow = prevHtml;
        if (wrap) wrap.remove();
        btn.disabled = false;
    }
});

$('btn-close').addEventListener('click', () => goHome());   // '닫기' → '홈으로'(2026-10-16, 같은 탭 이동)

// 공통 상단바 개인 알림(P2) — mainConfig 를 한 번 읽어 memberEmails 로 이름을 찾아 넘긴다.
// 이름은 메모리에만(캐시·로그에 남기지 않는다). 기다리지 않고, 실패해도 화면은 그대로 쓴다.
function pushShellMemberName(user) {
    getDoc(doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig')).then((snap) => {
        const memberName = memberNameFor(snap.exists() ? snap.data().memberEmails : null, user.email);
        if (memberName && auth.currentUser && auth.currentUser.uid === user.uid) setShellContext({ signedIn: true, uid: user.uid, memberName });
    }).catch((e) => console.warn('[worktime] 알림용 설정 읽기 실패:', e && e.code));
}

// ── 편집 권한 ────────────────────────────────────────────────────
// 판정이 나올 때마다(로그인 바뀜 포함) 잠금을 다시 맞춘다. 판정 전에는 canEdit=false(닫는 쪽).
onPerm(() => {
    const was = canEdit;
    canEdit = canFeature('worktime.edit');
    document.documentElement.classList.toggle('wt-ro', !canEdit);
    if (was !== canEdit && peopleOk) renderAll();
});

// ── 시작 ─────────────────────────────────────────────────────────
onAuthStateChanged(auth, async (user) => {
    setShellContext(user ? { signedIn: true, uid: user.uid } : { signedIn: false });   // 공통 상단바(메뉴는 캐시)
    if (!user) {
        $('auth-gate').classList.remove('hidden');
        $('main').classList.add('hidden');
        return;
    }
    pushShellMemberName(user);
    currentUser = user.email || user.uid || '';
    $('auth-gate').classList.add('hidden');
    $('main').classList.remove('hidden');
    currentYm = thisYm();
    try {
        await loadPeople();
        await Promise.all([loadMonth(currentYm), loadRate()]);
    } catch (e) {
        console.error(e);
        toast('불러오지 못했습니다: ' + (e.message || e), true);
    }
    showLoadError(!peopleOk || !okMonths.has(currentYm));
    renderAll();
});
