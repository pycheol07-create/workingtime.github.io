// === js/ui-return-carrier.js — 데이터 관리 '교환반품 입고 이력' 위쪽 카드: 택배사 반품 목록 올리기·미입고 보기(2026-12-23) ===
// 엑셀은 이 브라우저 안에서만 읽는다: 네 열(원번호·반품번호·이름·상태)만 꺼내 이름을 가린 뒤 저장하고, 읽은 통합문서·파일 칸은 바로 비운다.
//   전화·주소·주문번호·품명·금액은 꺼내지 않는다. 원래 이름을 화면·콘솔·기기 저장소 어디에도 내지 않는다.
//   저장·읽기 js/return-carrier-store.js · 계산 js/lib/return-carrier.js.
//   권한: 보기 = dash.defect|dash.defectEdit(이 화면에 들어올 수 있는 사람), 올리기 = dash.defectEdit(관리자 포함).
// ⚠️ 대화상자 역할 속성·act 데이터 속성 금지(업무마감봇·업무예상알림 선택자 — tests/history-sections.test.js 가 본다).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml as esc, showToast, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { histCan, histEditOk } from './history-perm.js?v=6dc39103cbde-de6b3da0';
import { fmtWaybill, kstDate } from './lib/return-intake.js?v=d879450a1ffa-15cf9e53';
import { MAX_FILE, KEEP_DAYS, DONE, findCols, readRows, union, missing } from './lib/return-carrier.js?v=38073fdd6c0b-4ff8e046';
import { readCarrier, saveCarrier, sweepExpired, receivedOf, fillParcels } from './return-carrier-store.js?v=23f1c31967b9-a577d6ca';

const LIST_MAX = 500;
const canView = () => histCan('dash.defect') || histCan('dash.defectEdit');
const user = () => (State.auth && State.auth.currentUser) || null;
const uidNow = () => (user() && user().uid) || '';
const n = (x) => Number(x || 0).toLocaleString();
const BTN = 'text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px] disabled:opacity-50';
const FIELD = 'text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white';

let box = null, view = null, owner = '';   // view = 다시 그리는 칸 — 파일 칸은 그 밖에 한 번만 만든다(파일 창이 떠 있는 동안 다시 그려도 고른 파일을 잃지 않게)
let docs = null;               // 기한 안의 문서들(null = 아직·못 읽음)
let failed = false;
let busy = '';                 // '' | 'up' | 'miss'
let seq = 0;
let miss = null;               // 미입고 목록(null = 안 봄)
let search = '', dayPick = '';
let swept = false;
let unfilled = false;   // 입고 기록 빈칸을 덜 채웠다(연결 끊김 등) — 카드를 다시 열 때 또 채운다

const WHY = {
    empty: '반품 줄이 하나도 없습니다.',
    number: '송장번호가 12자리가 아닌 줄이 절반을 넘습니다. 택배사 반품 상세 파일이 맞는지 확인해 주세요.',
    state: '상태 칸의 모양이 예전과 다릅니다. 택배사 반품 상세 파일이 맞는지 확인해 주세요.',
    many: '줄이 너무 많습니다. 기간을 나눠 받은 파일로 올려 주세요.'
};
const say = (e) => (e && e.code === 'permission-denied' ? '저장이 거부됐습니다. 이 PC의 날짜와 시각이 맞는지 확인하고, 맞으면 관리자에게 교환반품 기록 권한을 요청해 주세요.'
    : e && e.code === 'many' ? '오늘 올린 건을 모두 합치면 8,000건이 넘어 저장하지 않았습니다. 기간을 줄여 받은 파일로 올려 주세요.'
    : '저장하지 못했습니다. 연결을 확인하고 다시 올려 주세요.');
const hm = (ms) => (ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

// ───────── 그리기 ─────────
function statusText() {
    if (failed) return '<span class="text-red-600">목록을 불러오지 못했습니다. 화면을 다시 열어 주세요.</span>';
    if (!docs) return '불러오는 중…';
    if (!docs.length) return '올린 목록이 없습니다.';
    const rows = union(docs, Date.now()), last = docs.reduce((a, b) => (a.day > b.day ? a : b));
    return `지금 <b>${n(rows.length)}건</b> · 배송완료 ${n(rows.filter(x => x.t === DONE).length)}건 · 마지막 올림 ${esc(hm(last.at))}`;
}
function draw() {
    if (!view) return;
    const edit = histCan('dash.defectEdit');
    view.innerHTML = `<div id="return-carrier" class="m-4 md:mx-6 md:mt-6 mb-0 p-4 border border-gray-200 rounded-lg bg-white flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-2">
            <h4 class="text-sm font-bold text-gray-700">택배사 반품 목록</h4>
            <span id="rc-status" class="text-sm text-gray-600">${statusText()}</span>
            <span class="flex-1"></span>
            ${edit ? `<button id="rc-up" type="button" class="${BTN}" ${busy ? 'disabled' : ''}>${busy === 'up' ? '올리는 중…' : '엑셀 올리기'}</button>` : ''}
            <button id="rc-miss" type="button" class="${BTN}" ${busy || !docs || !docs.length ? 'disabled' : ''}>${busy === 'miss' ? '확인하는 중…' : miss ? '미입고 다시 확인' : '미입고 보기'}</button>
            ${miss ? `<button id="rc-miss-close" type="button" class="${BTN}">접기</button>` : ''}
        </div>
        <div class="text-xs text-gray-500">[입고] 스캔에서 운송장 바코드를 찍으면 원운송장번호와 보내는분이 채워집니다. 목록보다 먼저 저장한 입고 기록의 빈칸도 채웁니다. 이름은 가려서(박*철) 저장하고 전화·주소는 저장하지 않습니다. 마지막으로 올린 날부터 ${KEEP_DAYS}일 뒤 지워집니다.</div>
        <div id="rc-missbox"></div>
    </div>`;
    drawMiss();
}
const shownMiss = () => {
    const q = search.trim().toLowerCase(), qd = q.replace(/[\s-]/g, '');
    return miss.filter(x => (!dayPick || x.first === dayPick) && (!q || x.s.toLowerCase().includes(q) || (/^\d+$/.test(qd) && (x.o.includes(qd) || x.r.includes(qd)))));
};
function drawMiss() {
    const el = document.getElementById('rc-missbox');
    if (!el) return;
    if (!miss) { el.innerHTML = ''; return; }
    if (!el.firstChild) {
        const days = [...new Set(miss.map(x => x.first))].sort();
        el.innerHTML = `<div class="flex flex-wrap items-center gap-2 mt-2">
            <b class="text-sm text-gray-700">배송완료인데 입고 기록이 없는 반품 <span id="rc-miss-n"></span></b>
            <select id="rc-day" class="${FIELD}" aria-label="배송완료로 처음 본 날"><option value="">처음 본 날 전체</option>${days.map(d => `<option value="${esc(d)}" ${d === dayPick ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
            <input id="rc-search" type="search" value="${esc(search)}" placeholder="송장번호·보내는분" autocomplete="off" class="${FIELD} flex-1 min-w-[12rem] md:max-w-sm" aria-label="미입고 찾기"></div>
            <div class="text-xs text-gray-500 my-1">스캔으로 입고를 기록하기 전에 받은 반품도 여기에 나옵니다. 「처음 본 날」은 최근 ${KEEP_DAYS}일 동안 올린 파일에 처음 나온 날이며 실제 배송일이 아닙니다.</div>
            <div id="rc-miss-list"></div>`;
    }
    const list = shownMiss(), cell = (s, c = '') => `<td class="px-3 py-2 text-sm whitespace-nowrap ${c}">${s}</td>`;
    document.getElementById('rc-miss-n').textContent = `${n(list.length)}건`;
    document.getElementById('rc-miss-list').innerHTML = `<div class="overflow-auto max-h-[50vh] border border-gray-200 rounded-lg"><table class="min-w-full">
        <thead class="bg-gray-50"><tr>${['반품 송장번호', '원운송장번호', '보내는분', '처음 본 날', '마지막 올린 날', '비고'].map(h => `<th class="px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap text-left">${h}</th>`).join('')}</tr></thead>
        <tbody>${list.slice(0, LIST_MAX).map(x => `<tr class="border-t border-gray-100">${cell(esc(x.r ? fmtWaybill(x.r) : '-'), 'tabular-nums')}${cell(esc(x.o ? fmtWaybill(x.o) : '-'), 'tabular-nums')}${cell(esc(x.s || '-'))}${cell(esc(x.first))}${cell(esc(x.last))}${cell(x.check ? '확인 필요 — 같은 원번호의 다른 반품이 입고됨' : '', 'text-amber-700')}</tr>`).join('')
        || '<tr><td colspan="6" class="text-center text-gray-400 py-6 text-sm">해당하는 반품이 없습니다.</td></tr>'}</tbody></table></div>
        ${list.length > LIST_MAX ? `<div class="text-xs text-gray-500 mt-1">앞 ${n(LIST_MAX)}줄만 보입니다. 찾기나 날짜로 줄여 보세요.</div>` : ''}`;
}

// ───────── 올리기 ─────────
/** 파일 → 네 칸. 통합문서는 이 함수 밖으로 나가지 않는다 */
async function parse(file) {
    const XLSX = window.XLSX;   // history.html 이 싣는 SheetJS
    if (!XLSX) return { ok: false, text: '엑셀 도구를 불러오지 못했습니다. 새로고침한 뒤 다시 올려 주세요.' };
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false, cellStyles: false });
    let miss1 = null;
    for (const name of wb.SheetNames) {
        const ws = wb.Sheets[name];
        if (!ws || !ws['!ref']) continue;
        const g = XLSX.utils.decode_range(ws['!ref']);
        const range = { r0: g.s.r, r1: g.e.r, c0: g.s.c, c1: g.e.c };
        const cell = (r, c) => { const x = ws[XLSX.utils.encode_cell({ r, c })]; return x ? (x.t === 'n' ? String(x.v) : x.v) : ''; };
        const cols = findCols(cell, range, ws['!merges'] || []);
        if (!cols.ok) { if (!miss1 || cols.missing.length < miss1.length) miss1 = cols.missing; continue; }
        return readRows(cell, range, cols);
    }
    return { ok: false, text: miss1 ? `「${miss1.join('」·「')}」 열을 찾지 못했습니다. 택배사 반품 상세 파일이 맞는지 확인해 주세요.` : WHY.empty };
}
async function upload(file) {
    if (busy || !file || !histEditOk('dash.defectEdit')) return;
    if (file.size > MAX_FILE) { showToast('파일이 너무 큽니다(10MB까지).', true); return; }
    const my = ++seq, uid = uidNow();
    busy = 'up'; draw();
    try {
        let got;
        try { got = await parse(file); } catch (e) { console.warn('[택배사 목록] 엑셀 읽기 실패'); got = { ok: false, text: '엑셀을 읽지 못했습니다. 암호가 걸려 있지 않은 엑셀 파일인지 확인해 주세요.' }; }
        if (my !== seq || uidNow() !== uid) return;
        if (!got.ok) { showToast(got.text || WHY[got.why], true); return; }
        const yes = await showConfirm([`${n(got.rows.length)}건을 저장합니다. 이름은 가려서 저장합니다(박*철).`,
            got.noName ? `이름을 알 수 없는 건 ${n(got.noName)}건` : '', got.skipped ? `송장번호가 없어 뺀 줄 ${n(got.skipped)}줄` : '',
            `파일 저장 시각 ${hm(file.lastModified)}. 예전 파일을 올리면 배송 상태가 옛것으로 바뀝니다.`].filter(Boolean).join('\n'), { title: '택배사 반품 목록 올리기', okText: '저장' });
        if (!yes || my !== seq || uidNow() !== uid || !histEditOk('dash.defectEdit')) return;
        const u = user();
        const m = await saveCarrier(State.db, got.rows, { email: u.email, by: State.appState.currentUser || '' });
        if (my !== seq || uidNow() !== uid) return;
        showToast(`${n(got.rows.length)}건 저장 — 오늘 목록에 새로 ${n(m.added)}건, 상태 바뀜 ${n(m.changed)}건`);
        miss = null;
        await load(my);
        if (my === seq) await fillBlanks(my);
    } catch (e) {
        console.warn('[택배사 목록] 저장 실패:', e && (e.code || e.message));
        if (my === seq) showToast(say(e), true);
    } finally {
        if (my === seq) { busy = ''; draw(); }
    }
}
async function showMissing() {
    if (busy || !docs) return;
    const my = ++seq, uid = uidNow();
    busy = 'miss'; draw();
    try {
        const fresh = await readCarrier(State.db);
        if (my !== seq || uidNow() !== uid) return;
        docs = fresh;
        const rows = union(docs, Date.now()), done = rows.filter(x => x.t === DONE);
        const got = await receivedOf(State.db, [...new Set(done.map(x => x.o).filter(Boolean))]);
        for (const [w, v] of await receivedOf(State.db, [...new Set(missing(rows, got).map(x => x.r).filter(Boolean))])) got.set(w, v);   // 반품 송장번호로 입고한 건
        if (my !== seq || uidNow() !== uid) return;
        miss = missing(rows, got);
        search = ''; dayPick = '';
    } catch (e) {
        console.warn('[택배사 목록] 미입고 확인 실패:', e && (e.code || e.message));
        if (my === seq) showToast('입고 기록과 맞춰 보지 못했습니다. 연결을 확인하고 다시 눌러 주세요.', true);
    } finally {
        if (my === seq) { busy = ''; draw(); }
    }
}
/** 빈칸 채우기 — 올린 직후와 이 카드를 열 때(앞에서 못 채운 건을 다시). 채운 것이 있으면 입고 이력이 다시 읽는다 */
async function fillBlanks(my) {
    if (!docs || !docs.length || !histCan('dash.defectEdit')) return;
    try {
        const { done, failed: bad } = await fillParcels(State.db, docs);
        unfilled = !!bad;
        if (done) window.dispatchEvent(new CustomEvent('return-parcels-filled'));
        if (my !== seq || !(done || bad)) return;
        showToast([done ? `입고 기록 ${n(done)}건에 원운송장번호·보내는분을 채웠습니다.` : '', bad ? `${n(bad)}건은 못 채웠습니다. 이 화면을 다시 열면 다시 채웁니다.` : ''].filter(Boolean).join(' '), !!bad);
    } catch (e) { unfilled = true; console.warn('[택배사 목록] 입고 기록 채우기 실패:', e && (e.code || e.message)); }
}
async function load(my) {
    try { const d = await readCarrier(State.db); if (my !== seq) return; docs = d; failed = false; }
    catch (e) { if (my !== seq) return; docs = null; failed = true; console.warn('[택배사 목록] 읽기 실패:', e && (e.code || e.message)); }
}
function reset() {
    seq++; docs = null; miss = null; busy = ''; failed = false; swept = false; unfilled = false; owner = ''; search = ''; dayPick = '';
    if (view) view.innerHTML = '';
}

/** 카드 그리기 — el = #return-carrier-box(입고 이력 칸의 형제 — 입고 이력은 자기 칸을 통째로 다시 그린다) */
export async function renderReturnCarrier(el) {
    if (!el) return;
    if (box !== el) {
        box = el;
        el.innerHTML = '<div id="rc-view"></div><input id="rc-file" type="file" accept=".xlsx,.xls" class="hidden" aria-label="택배사 반품 엑셀">';
        view = el.firstChild;
        try { State.auth.onAuthStateChanged((u) => { if (owner && (!u || u.uid !== owner)) reset(); }); } catch (_) { /* 로그인 전이면 화면도 없다 */ }
        el.addEventListener('click', (e) => {
            if (e.target.closest('#rc-up')) { const f = document.getElementById('rc-file'); if (f && histEditOk('dash.defectEdit')) f.click(); }
            else if (e.target.closest('#rc-miss-close')) { miss = null; draw(); }
            else if (e.target.closest('#rc-miss')) showMissing();
        });
        el.addEventListener('change', (e) => {
            if (e.target.id === 'rc-file') { const f = e.target.files && e.target.files[0]; e.target.value = ''; upload(f); }
            else if (e.target.id === 'rc-day') { dayPick = e.target.value; drawMiss(); }
        });
        el.addEventListener('input', (e) => { if (e.target.id === 'rc-search') { search = e.target.value; drawMiss(); } });
    }
    if (!canView()) { view.innerHTML = ''; return; }
    owner = uidNow();
    if (busy) { draw(); return; }
    const my = ++seq;
    draw();
    await load(my);
    if (my !== seq) return;
    draw();
    if (docs && histCan('dash.defectEdit') && (!swept || unfilled)) { if (!swept) { swept = true; sweepExpired(State.db); } await fillBlanks(my); }
}
