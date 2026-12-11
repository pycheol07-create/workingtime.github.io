// === js/rework-logic.js ===
// 상품재작업 매니저(1단계, 2026-12-03 사용자 결정) — 창 components/modals-form-rework.html, 순수 규칙 js/lib/rework.js, 규칙 firestore.rules 'ReworkCases'.
// 읽기(창이 열린 동안만 onSnapshot, 닫으면 해제 — 전량검수 창과 같은 방식):
//   진행 중 = ReworkCases where status in [reg, doing] · 오늘 발견 = where date == 오늘(자정이 지나면 다시 구독, 삭제 건은 화면에서 거름)
//   · 완료(30일) = where doneDate >= 30일 전 orderBy doneDate limit 200([완료] 보기를 고른 동안만) · 설정 ReworkSettings/main.
//   · 고른 건 = ReworkCases/{id} 한 문서(고른 동안만 — 목록 조회에서 빠진 건도 최신 rev 를 따라간다, 리뷰 2026-12-03).
//   복합 색인이 필요 없는 조회만 쓴다.
// 쓰기(runTransaction): 건 문서 + 이력 ReworkCaseLog/{id}_{rev} 를 한 트랜잭션에. rev 를 읽어 열 때 값과 다르면 '다른 사람이 먼저 고쳤습니다'.
//   삭제는 관리자만, 문서를 지우지 않고 status 'deleted' + del{…}(흔적). 업무 시간은 따로(업무 타이머와 잇지 않음).
// 사진: 작업 전(필수 1~5장)·작업 후(0~5장). [저장]할 때 샘플검수와 같은 Storage 경로(inspection/images/)로 장마다 한 번 올리고 주소만 남긴다
//   (재시도 때 다시 올리지 않음, 60초 제한 — js/total-inspection-logic.js 와 같은 방식).
// ⚠️ 원가·공급처 이름은 다루지 않는다. 공급처상품명은 상품 찾기에만 쓰고 저장·표시하지 않는다(업체명이 섞일 수 있다 — CLAUDE.md 3절).
// ⚠️ 이 창은 index.html·history.html 에 붙는다 — role="dialog"·data-act·end-shift-* 를 쓰지 않는다(업무마감봇 선택자).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { showToast, getTodayDateString, toDateString, escapeHtml, showConfirm, showPrompt } from './utils.js?v=65bb3512764f-e315797c';
import {
    doc, getDoc, getDocs, setDoc, collection, query, where, orderBy, limit as fsLimit, onSnapshot, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { resizeToJpegBlob, uploadInspectionPhoto, startInlineScanner } from './inspection-media.js?v=2a38b297b87e-38a2c859';
import { S as PS, loadCatalog } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { loadAll as loadSupNamesAll } from './sup-names-store.js?v=de8b3ea4a05e-1f52465e';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=25e0bc0396d2-21f87941';
import { parseInspPacks } from './lib/insp-packs.js?v=607199138b7a-98d936eb';
import { reworkSettings, setReworkSettingsRaw, reworkAllowed, reworkEditAllowed } from './rework-dash.js?v=2a38b297b87e-19b79ad6';
import {
    FOUND, RESP, WORKS, PHOTO_MAX, MEMO_MAX, LOG_ACTIONS, statusLabel,
    choicesOf, respAfterCause, respAutoOf, nextStatus, validate, resultSum, diffForLog, filterRows, sortRows,
    findBySupName, supCodeFromPack, settingsDocOf, newListId, labelOf, photoUrlOk, photoUrlsOf
} from './lib/rework.js?v=700b266f344f-6f9e6630';
import { emulatorEnabled } from './firebase-emulator.js?v=071adc2867a0-c60c17d2';

const COL = 'ReworkCases';
const LOG_COL = 'ReworkCaseLog';
const DONE_DAYS = 30;
const DONE_LIMIT = 200;
const NEW = '__new__';
const PHOTO_UPLOAD_LIMIT_MS = 60000;

const el = (id) => document.getElementById(id);
const modal = () => el('rework-manager-modal');
const isOpen = () => { const m = modal(); return !!(m && !m.classList.contains('hidden')); };
const caseRef = (id) => doc(State.db, COL, id);
const logRef = (id, rev) => doc(State.db, LOG_COL, `${id}_${rev}`);
const me = () => String((State.appState && State.appState.currentUser) || '').slice(0, 40);
const myEmail = () => String((State.auth && State.auth.currentUser && State.auth.currentUser.email) || '').toLowerCase();
const isAdmin = () => !!(State.appState && State.appState.currentUserRole === 'admin');
const failMsg = (e, fallback) => (e && e.code === 'permission-denied' ? '권한이 없습니다.' : fallback);
/** 저장·삭제가 규칙에 막혔을 때 — 권한 말고도 입력 모양이 규칙에 안 맞으면 같은 오류가 온다 */
const saveFailMsg = (e, fallback) => (e && e.code === 'permission-denied'
    ? '저장이 거부됐습니다 — 「상품재작업 편집」 권한이 없거나 입력값이 허용 범위를 넘었습니다. 새로고침 뒤에도 같으면 관리자에게 알려 주세요.' : fallback);
const photoOpts = () => ({ emu: emulatorEnabled() });
const isTouch = () => typeof matchMedia === 'function' && matchMedia('(max-width:768px), (pointer:coarse)').matches;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return toDateString(d); };
const numOrNull = (id) => { const v = el(id) ? String(el(id).value).trim() : ''; if (!v) return null; const n = Number(v); return Number.isFinite(n) ? n : NaN; };

// ── 상태 ─────────────────────────────────────────────────────────────
let rowsOn = [], rowsToday = [], rowsDone = [];
let unsubOn = null, unsubToday = null, unsubDone = null, unsubSettings = null;
let todayKey = '', todayTimer = null;
let loadedOn = false, listError = '';
let view = 'on';                 // on | today | done
let filterTerm = '';
let selectedId = '';             // '' | NEW | 문서 id
let form = null;                 // { baseRev, product:{code,pid,name,option}, causeId(직전 원인 — 책임 따라가기), supAuto }
let pendingFill = null;          // { id, rev } — 저장 뒤 구독이 새 값을 가져오면 다시 채운다
let saving = false;
let listCollapsed = false;
let modalObs = null;
let selRow = null;               // 고른 건 — 한 문서 구독(watchSelected) 또는 저장 직후 내 값
let selSubId = '';
let unsubSel = null;
let closePending = null;         // { id, deleted } — 저장·삭제 중에 고른 건이 지워졌다 → 끝난 뒤(finally) 닫는다

/** 건 찾기 — 목록 구독들 + 고른 건 구독 중 rev 가 가장 큰 것(목록 조회에서 빠진 건도 최신 값으로) */
const rowById = (id) => {
    if (!id || id === NEW) return null;
    const c = [rowsOn.find(r => r.id === id), rowsToday.find(r => r.id === id), rowsDone.find(r => r.id === id), selRow && selRow.id === id ? selRow : null].filter(Boolean);
    return c.length ? c.reduce((a, b) => ((Number(b.rev) || 0) > (Number(a.rev) || 0) ? b : a)) : null;
};
const viewRows = () => {
    if (view === 'today') return rowsToday;
    if (view === 'done') return rowsDone.filter(r => r.status === 'done');
    return rowsOn;
};

// ── 사진 ─────────────────────────────────────────────────────────────
// photos.before / photos.after = [{ url } (이미 올린 것) | { blob, preview, url, upload } (새로 고름)]
let photos = { before: [], after: [] };
let photoBusyN = 0;
let photoEpoch = 0;
const photoBusy = () => photoBusyN > 0;
function renderPhotos() {
    ['before', 'after'].forEach(kind => {
        const box = el(`rework-${kind}-preview`);
        const list = photos[kind];
        if (box) {
            box.classList.toggle('hidden', !list.length);
            box.innerHTML = list.map((p, i) => `
                <div class="relative">
                    <a href="${escapeHtml(p.url || p.preview)}" target="_blank" rel="noopener"><img src="${escapeHtml(p.preview || p.url)}" alt="${kind === 'before' ? '작업 전' : '작업 후'} 사진 ${i + 1}" class="h-20 w-20 object-cover rounded border border-gray-300 bg-white"></a>
                    <button type="button" data-rework-photo-rm="${kind}:${i}" class="rework-photo-rm absolute -top-2 -right-2 bg-white border border-gray-300 hover:text-red-500 text-gray-600 rounded-full text-xs font-bold w-7 h-7 shadow" title="이 사진 빼기" aria-label="사진 ${i + 1} 빼기">✕</button>
                </div>`).join('');
        }
        const cnt = el(`rework-photo-${kind}-count`);
        if (cnt) cnt.textContent = list.length ? `${list.length} / ${PHOTO_MAX}장` : `최대 ${PHOTO_MAX}장`;
    });
    const busy = el('rework-photo-busy');
    if (busy) busy.classList.toggle('hidden', !photoBusy());
}
function clearPhotos() {
    photoEpoch++;
    ['before', 'after'].forEach(k => photos[k].forEach(p => { if (p.preview) { try { URL.revokeObjectURL(p.preview); } catch (e) { /* 무시 */ } } }));
    photos = { before: [], after: [] };
    photoBusyN = 0;
    ['rework-before-camera', 'rework-before-gallery', 'rework-after-camera', 'rework-after-gallery'].forEach(id => { const x = el(id); if (x) x.value = ''; });
    renderPhotos();
}
function setPhotosFromRow(r) {
    clearPhotos();
    photos.before = photoUrlsOf(r && r.photosBefore, photoOpts()).map(url => ({ url }));   // 검수 사진 Storage 주소만(javascript: 등은 버림)
    photos.after = photoUrlsOf(r && r.photosAfter, photoOpts()).map(url => ({ url }));
    // 버린 사진이 있으면 알린다(조용히 잃지 않게) — 이대로 저장하면 그 주소는 빠진다
    const all = (Array.isArray(r && r.photosBefore) ? r.photosBefore.length : 0) + (Array.isArray(r && r.photosAfter) ? r.photosAfter.length : 0);
    const dropped = all - photos.before.length - photos.after.length;
    if (dropped > 0) showToast(`사진 ${dropped}장은 주소가 올바르지 않아 보이지 않습니다. 이대로 저장하면 그 사진은 빠집니다 — 관리자에게 알려 주세요.`, true);
    renderPhotos();
}
/** 사진 고름(찍기·앨범, 여러 장) — 한 장씩 줄여 미리보기에 더한다. 칸마다 최대 PHOTO_MAX 장 */
export function addReworkPhotos(kind, fileOrList) {
    if (!fileOrList || saving || !photos[kind] || !selectedId || readOnly()) return;
    const files = (typeof fileOrList.length === 'number' ? Array.from(fileOrList) : [fileOrList]).filter(Boolean);
    [`rework-${kind}-camera`, `rework-${kind}-gallery`].forEach(id => { const x = el(id); if (x) x.value = ''; });
    const room = PHOTO_MAX - photos[kind].length;
    if (room <= 0) { showToast(`사진은 칸마다 최대 ${PHOTO_MAX}장까지 붙일 수 있습니다.`, true); return; }
    if (files.length > room) showToast(`사진은 칸마다 최대 ${PHOTO_MAX}장 — 앞의 ${room}장만 붙였습니다.`, true);
    const epoch = photoEpoch;
    files.slice(0, room).forEach(file => {
        photoBusyN++;
        resizeToJpegBlob(file).then(blob => {
            if (epoch !== photoEpoch) return;
            if (photos[kind].length >= PHOTO_MAX) return;
            photos[kind].push({ blob, preview: URL.createObjectURL(blob), url: null, upload: null });
        }).catch(e => {
            if (epoch !== photoEpoch) return;
            console.error('[재작업] 사진 처리 실패:', e && e.message);
            showToast('사진을 읽지 못했습니다. 다시 골라 주세요.', true);
        }).finally(() => {
            if (epoch !== photoEpoch) return;
            photoBusyN = Math.max(0, photoBusyN - 1);
            renderPhotos();
            renderButtons();
        });
    });
    renderPhotos();
    renderButtons();
}
export function removeReworkPhoto(kind, i) {
    if (saving || !photos[kind] || readOnly()) return;
    if (Number.isInteger(i) && i >= 0 && i < photos[kind].length) {
        const [p] = photos[kind].splice(i, 1);
        if (p && p.preview) { try { URL.revokeObjectURL(p.preview); } catch (e) { /* 무시 */ } }
        renderPhotos();
        renderButtons();
    }
}
function uploadOne(p) {
    if (p.url) return Promise.resolve(p.url);
    if (!p.upload) {
        const u = uploadInspectionPhoto(p.blob);
        p.upload = u;
        u.then(url => { p.url = url; }).catch(() => { if (p.upload === u) p.upload = null; });
    }
    return p.upload;
}
/** 저장 직전 — 두 칸의 주소들(고른 순서). 하나라도 실패하거나 60초가 넘으면 던진다(올리던 것은 다음 [저장]이 이어서 기다린다) */
async function resolvePhotos() {
    const all = Promise.all([Promise.all(photos.before.map(uploadOne)), Promise.all(photos.after.map(uploadOne))]);
    let timer = null;
    const lim = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('사진 올리기 시간 초과'), { code: 'rework/photo-timeout' })), PHOTO_UPLOAD_LIMIT_MS); });
    try { const [b, a] = await Promise.race([all, lim]); return { before: b, after: a }; }
    finally { clearTimeout(timer); }
}

// ── 구독 ─────────────────────────────────────────────────────────────
function subscribeOn() {
    if (unsubOn || !State.db) return;
    loadedOn = false; listError = '';
    unsubOn = onSnapshot(query(collection(State.db, COL), where('status', 'in', ['reg', 'doing'])), (snap) => {
        rowsOn = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        loadedOn = true; listError = '';
        afterRowsChanged();
    }, (err) => {
        console.error('[재작업] 목록 읽기 실패:', err && err.code ? err.code : err);
        listError = failMsg(err, '목록을 읽지 못했습니다. 창을 닫았다가 다시 열어 주세요.');
        unsubOn = null;
        renderList();
    });
}
function subscribeToday() {
    const today = getTodayDateString();
    if (unsubToday && todayKey === today) return;
    if (unsubToday) { unsubToday(); unsubToday = null; }
    if (!State.db) return;
    todayKey = today;
    unsubToday = onSnapshot(query(collection(State.db, COL), where('date', '==', today)), (snap) => {
        rowsToday = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => r.status !== 'deleted');
        afterRowsChanged();
    }, (err) => {
        console.warn('[재작업] 오늘 발견 읽기 실패:', err && err.code ? err.code : err);
        rowsToday = []; unsubToday = null;
        afterRowsChanged();
    });
    if (!todayTimer) {
        todayTimer = setInterval(() => {
            if (!isOpen()) return;
            if (getTodayDateString() !== todayKey) { subscribeToday(); if (view === 'done') { unsubscribeDone(); subscribeDone(); } }
        }, 60 * 1000);
    }
}
function subscribeDone() {
    if (unsubDone || !State.db) return;
    unsubDone = onSnapshot(query(collection(State.db, COL), where('doneDate', '>=', daysAgo(DONE_DAYS)), orderBy('doneDate', 'desc'), fsLimit(DONE_LIMIT)), (snap) => {
        rowsDone = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        afterRowsChanged();
    }, (err) => {
        console.error('[재작업] 완료 목록 읽기 실패:', err && err.code ? err.code : err);
        showToast(failMsg(err, '완료 목록을 읽지 못했습니다.'), true);
        unsubDone = null;
    });
}
function unsubscribeDone() { if (unsubDone) { unsubDone(); unsubDone = null; } rowsDone = []; }
function subscribeSettings() {
    if (unsubSettings || !State.db) return;
    unsubSettings = onSnapshot(doc(State.db, 'ReworkSettings', 'main'), (s) => {
        setReworkSettingsRaw(s.exists() ? s.data() : null);
        fillChoices();
    }, (err) => {
        console.warn('[재작업] 설정 읽기 실패(기본값으로):', err && err.code ? err.code : err);
        unsubSettings = null;
    });
}
function unsubscribeAll() {
    [unsubOn, unsubToday, unsubSettings].forEach(u => { if (u) u(); });
    unsubOn = unsubToday = unsubSettings = null;
    if (todayTimer) { clearInterval(todayTimer); todayTimer = null; }
    unsubscribeDone();
    watchSelected('');
    rowsOn = []; rowsToday = []; todayKey = ''; loadedOn = false;
}
/** 고른 건 한 문서 구독 — 바뀌면 다시 붙인다(새 건·없음이면 끊기만). 삭제되거나 없어지면 오른쪽을 닫는다 */
function watchSelected(id) {
    const want = id && id !== NEW ? id : '';
    if (want === selSubId) return;
    if (unsubSel) { unsubSel(); unsubSel = null; }
    selSubId = want;
    if (!selRow || selRow.id !== want) selRow = null;
    if (!want || !State.db) return;
    unsubSel = onSnapshot(caseRef(want), (s) => {
        if (selSubId !== want) return;
        const r = s.exists() ? { id: want, ...s.data() } : null;
        if (!r || r.status === 'deleted') {
            selRow = null;
            if (selectedId === want) {
                if (saving) closePending = { id: want, deleted: !!r };   // 저장 중이면 끝난 뒤에 닫는다(flushClosePending)
                else closeSelected(want, !!r);
            }
            return;
        }
        if (!selRow || (Number(r.rev) || 0) >= (Number(selRow.rev) || 0)) selRow = r;
        afterRowsChanged();
    }, (err) => {
        console.warn('[재작업] 고른 건 읽기 실패:', err && err.code ? err.code : err);
        if (selSubId === want) { unsubSel = null; selSubId = ''; }
    });
}
/** 고른 건이 지워졌다 — 오른쪽을 닫는다(입력 중이던 값은 버린다) */
function closeSelected(id, deleted) {
    if (selectedId !== id) return;
    selectedId = ''; form = null; pendingFill = null; clearPhotos();
    watchSelected('');
    renderRight(); renderList();
    showToast(deleted ? '이 건은 다른 곳에서 삭제됐습니다.' : '이 건을 찾지 못했습니다(지워졌을 수 있습니다).', true);
}
/** 저장·삭제가 끝난 뒤(finally) — 그 사이 고른 건이 지워졌으면 이제 닫는다 */
function flushClosePending() {
    const c = closePending;
    closePending = null;
    if (c && !saving) closeSelected(c.id, c.deleted);
}
function watchModal() {
    const m = modal();
    if (modalObs || !m || typeof MutationObserver === 'undefined') return;
    modalObs = new MutationObserver(() => { if (!isOpen()) onClosed(); });
    modalObs.observe(m, { attributes: true, attributeFilter: ['class'] });
}
function onClosed() {
    if (!unsubOn && !unsubToday && !selectedId) return;
    unsubscribeAll();
    stopScan();
    selectedId = ''; form = null; pendingFill = null; selRow = null; closePending = null;
    clearPhotos();
    filterTerm = '';
    if (el('rework-filter')) el('rework-filter').value = '';
    setView('on', { quiet: true });
    setListCollapsed(false);
    renderRight();
}

function afterRowsChanged() {
    if (pendingFill) {
        const r = rowById(pendingFill.id);
        if (r && (Number(r.rev) || 0) >= pendingFill.rev) {
            const id = pendingFill.id;
            pendingFill = null;
            selectRow(id, { force: true });
            return;
        }
    }
    // 다른 곳에서 완료·삭제되어 목록에서 빠진 고른 건은 한 문서 구독(watchSelected)이 따라간다(입력 중인 값은 지우지 않음)
    if (selectedId && selectedId !== NEW) watchSelected(selectedId);
    renderList();
    renderChangedNote();
}

// ── 목록 화면 ─────────────────────────────────────────────────────────
const STATUS_TONE = { reg: 'bg-gray-100 text-gray-700', doing: 'bg-purple-100 text-purple-800', done: 'bg-sky-100 text-sky-800', deleted: 'bg-red-50 text-red-700' };
function rowHtml(r) {
    const sel = r.id === selectedId;
    const res = r.status === 'done' && r.result ? ` · 정상화 ${Number(r.result.ok) || 0}·폐기 ${Number(r.result.scrap) || 0}·반송 ${Number(r.result.back) || 0}` : '';
    return `<button type="button" data-rework-key="${escapeHtml(r.id)}" aria-pressed="${sel ? 'true' : 'false'}"
        class="w-full text-left border rounded-lg px-3 py-2 min-h-[44px] ${sel ? 'border-purple-500 bg-purple-50' : 'border-gray-200 bg-white hover:bg-gray-50'}">
        <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
                <div class="font-bold text-sm text-gray-900 break-words">${escapeHtml(r.name || '-')}</div>
                <div class="text-xs text-gray-600 break-words">${escapeHtml(r.option || '옵션 없음')} · ${escapeHtml(r.reasonLabel || '-')}</div>
            </div>
            <div class="text-xs text-right flex-shrink-0"><span class="font-bold text-gray-800">${escapeHtml(Number(r.qty) || 0)}개</span></div>
        </div>
        <div class="flex flex-wrap gap-1 mt-1.5 text-[11px]">
            <span class="font-bold rounded px-1.5 py-0.5 ${STATUS_TONE[r.status] || STATUS_TONE.reg}">${escapeHtml(statusLabel(r.status))}</span>
            <span class="text-gray-500">발견 ${escapeHtml(r.date || '-')}${r.status === 'done' && r.doneDate ? ` · 완료 ${escapeHtml(r.doneDate)}` : ''}${escapeHtml(res)}</span>
            ${r.supCode ? `<span class="text-gray-500">공급처 ${escapeHtml(r.supCode)}</span>` : ''}
        </div>
    </button>`;
}
function renderList() {
    const box = el('rework-list');
    const rows = sortRows(filterRows(viewRows(), filterTerm));
    if (el('rework-list-count')) el('rework-list-count').textContent = String(filterRows(viewRows(), '').length);
    if (listCollapsed) setListCollapsed(true);
    const st = el('rework-list-status');
    if (st) {
        st.textContent = listError || (!loadedOn ? '목록 불러오는 중…' : (view === 'done' ? `최근 ${DONE_DAYS}일 완료(최대 ${DONE_LIMIT}건)` : ''));
        st.classList.toggle('text-red-600', !!listError);
    }
    if (!box) return;
    if (!rows.length) {
        box.innerHTML = loadedOn ? `<div class="text-sm text-gray-400 text-center border border-dashed border-gray-300 rounded-lg py-6">${
            filterTerm ? '찾는 건이 없습니다.' : (view === 'on' ? '진행 중인 재작업이 없습니다. [+ 새로 등록]으로 넣으세요.' : view === 'today' ? '오늘 발견한 건이 없습니다.' : '최근 완료한 건이 없습니다.')}</div>` : '';
        return;
    }
    box.innerHTML = rows.map(rowHtml).join('');
}
export function setView(v, { quiet = false } = {}) {
    view = ['on', 'today', 'done'].includes(v) ? v : 'on';
    if (view === 'done') subscribeDone(); else unsubscribeDone();
    document.querySelectorAll('#rework-view-tabs [data-rework-view]').forEach(b => {
        const on = b.dataset.reworkView === view;
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.classList.toggle('border-purple-500', on); b.classList.toggle('bg-purple-50', on); b.classList.toggle('text-purple-800', on);
        b.classList.toggle('border-gray-300', !on); b.classList.toggle('bg-white', !on); b.classList.toggle('text-gray-700', !on);
    });
    if (!quiet) renderList();
}
export function onReworkFilterInput() { filterTerm = el('rework-filter') ? el('rework-filter').value : ''; renderList(); }
export function onReworkListClick(e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-rework-key]') : null;
    if (b) selectRow(b.dataset.reworkKey);
}
function setListCollapsed(on) {
    listCollapsed = !!on;
    const p = el('rework-panel');
    if (p) p.classList.toggle('rework-collapsed', listCollapsed);
    const t = el('rework-toggle');
    if (t) {
        t.textContent = listCollapsed ? `목록 ${filterRows(viewRows(), '').length}건 ▾` : '접기 ▴';
        t.setAttribute('aria-expanded', listCollapsed ? 'false' : 'true');
    }
}
export const toggleReworkListCollapsed = () => setListCollapsed(!listCollapsed);

// ── 오른쪽 입력 ───────────────────────────────────────────────────────
const readOnly = () => !reworkEditAllowed();
const optHtml = (list, cur) => list.map(o => `<option value="${escapeHtml(o.id)}" ${o.id === cur ? 'selected' : ''}>${escapeHtml(o.label)}${o.on === false ? ' (사용 안 함)' : ''}</option>`).join('');
/** 사유·원인 고르기 칸 — 설정이 바뀌면 다시 그린다(고른 값은 그대로) */
function fillChoices() {
    const s = reworkSettings();
    const r = rowById(selectedId);
    const rs = el('rework-reason'), cs = el('rework-cause');
    if (rs) { const cur = rs.value || (r && r.reasonId) || ''; rs.innerHTML = `<option value="">고르세요</option>${optHtml(choicesOf(s.reasons, cur), cur)}`; rs.value = cur; }
    if (cs) { const cur = cs.value || (r && r.causeId) || ''; cs.innerHTML = `<option value="">고르세요</option>${optHtml(choicesOf(s.causes, cur), cur)}`; cs.value = cur; }
    renderRespTag();
}
function renderRespTag() {
    const t = el('rework-resp-tag');
    if (!t) return;
    const cause = el('rework-cause') ? el('rework-cause').value : '';
    const resp = el('rework-resp') ? el('rework-resp').value : '';
    t.textContent = !cause || !resp ? '' : (respAutoOf(cause, resp, reworkSettings().causes) ? '(원인 기본값)' : '(직접 고침)');
}
export function onReworkCauseChange() {
    const cs = el('rework-cause'), rs = el('rework-resp');
    if (!cs || !rs || !form) return;
    const next = cs.value;
    rs.value = respAfterCause(form.causeId, next, rs.value, reworkSettings().causes) || rs.value;
    form.causeId = next;
    renderRespTag();
}
export const onReworkRespChange = () => renderRespTag();
export function updateReworkSum() {
    const s = el('rework-res-sum');
    if (!s) return;
    const q = numOrNull('rework-qty');
    const sum = resultSum({ ok: numOrNull('rework-res-ok'), scrap: numOrNull('rework-res-scrap'), back: numOrNull('rework-res-back') });
    s.textContent = `${sum} / ${q == null || Number.isNaN(q) ? '-' : q}`;
    const bad = q != null && sum > 0 && sum !== q;
    s.classList.toggle('text-red-600', bad);
    s.classList.toggle('text-blue-700', !bad);
}
function showErrors(list) {
    const b = el('rework-errors');
    if (!b) return;
    b.classList.toggle('hidden', !list || !list.length);
    b.innerHTML = (list || []).map(x => `<div>· ${escapeHtml(x)}</div>`).join('');
}
function renderProduct() {
    const p = form && form.product;
    if (el('rework-prod-name')) el('rework-prod-name').textContent = p && p.name ? `${p.name}${p.option ? ` / ${p.option}` : ''}` : '-';
    if (el('rework-prod-code')) el('rework-prod-code').textContent = p && p.code ? p.code : '-';
    if (el('rework-prod-picked')) el('rework-prod-picked').textContent = p && p.code ? '' : '아래에서 찾아 고르세요';
}
function renderChangedNote() {
    const n = el('rework-changed-note');
    if (!n) return;
    const r = rowById(selectedId);
    n.classList.toggle('hidden', !(r && form && !saving && !pendingFill && (Number(r.rev) || 0) !== form.baseRev));
}
function renderButtons() {
    const r = rowById(selectedId);
    const isNew = selectedId === NEW;
    const ro = readOnly();
    const st = r ? r.status : '';
    const busy = saving || photoBusy();
    const show = (id, on) => { const x = el(id); if (x) x.classList.toggle('hidden', !on); };
    const dis = (id, on) => { const x = el(id); if (x) x.disabled = !!on; };
    const save = el('rework-save-btn');
    if (save) {
        save.classList.toggle('hidden', ro);
        save.textContent = saving ? '저장 중…' : (isNew ? '등록' : '저장');
        save.disabled = busy;
    }
    show('rework-start-btn', !ro && st === 'reg');
    show('rework-done-btn', !ro && (st === 'reg' || st === 'doing'));
    show('rework-reopen-btn', !ro && st === 'done');
    show('rework-log-btn', !!r);
    show('rework-delete-btn', !!r && isAdmin() && !ro);
    ['rework-start-btn', 'rework-done-btn', 'rework-reopen-btn', 'rework-delete-btn'].forEach(id => dis(id, busy));
    document.querySelectorAll('#rework-content-area .rework-photo-pick').forEach(l => { l.classList.toggle('opacity-50', ro || saving); l.classList.toggle('pointer-events-none', ro || saving); });
    document.querySelectorAll('#rework-content-area .rework-photo-rm').forEach(b => { b.classList.toggle('hidden', ro); });
    const nb = el('rework-new-btn');
    if (nb) nb.classList.toggle('hidden', ro);
    const sb = el('rework-settings-btn');
    if (sb) sb.classList.toggle('hidden', !isAdmin());
}
const INPUT_IDS = ['rework-date', 'rework-found', 'rework-packno', 'rework-supcode', 'rework-reason', 'rework-qty', 'rework-memo', 'rework-cause', 'rework-resp',
    'rework-res-ok', 'rework-res-scrap', 'rework-res-back', 'rework-find', 'rework-find-btn', 'rework-scan-btn'];
function renderRight() {
    const area = el('rework-content-area');
    const empty = el('rework-empty-right');
    const r = rowById(selectedId);
    const on = selectedId === NEW || !!r;
    if (empty) empty.classList.toggle('hidden', on);
    if (area) area.classList.toggle('hidden', !on);
    if (!on) return;
    const ro = readOnly();
    if (el('rework-readonly-note')) el('rework-readonly-note').classList.toggle('hidden', !ro);
    INPUT_IDS.forEach(id => { const x = el(id); if (x) x.disabled = ro; });
    document.querySelectorAll('#rework-works input[type="checkbox"]').forEach(c => { c.disabled = ro; });
    if (el('rework-find-box')) el('rework-find-box').classList.toggle('hidden', ro);
    const title = el('rework-sel-title'), meta = el('rework-sel-meta'), badge = el('rework-sel-status');
    if (selectedId === NEW) {
        if (title) title.textContent = '새로 등록';
        if (meta) meta.textContent = '상품을 고르고 사유·원인·수량·작업 전 사진을 넣은 뒤 [등록]';
        if (badge) { badge.textContent = '새 건'; badge.className = `flex-shrink-0 text-[11px] font-bold rounded px-2 py-1 ${STATUS_TONE.reg}`; }
    } else {
        if (title) title.textContent = `${r.name || '-'}${r.option ? ` / ${r.option}` : ''}`;
        if (meta) meta.textContent = [r.createdBy ? `등록 ${r.createdBy}` : '', r.updatedBy ? `마지막 수정 ${r.updatedBy}` : '',
            r.status === 'done' && r.doneBy ? `완료 ${r.doneBy}` : '', `${Number(r.rev) || 1}번째 저장`].filter(Boolean).join(' · ');
        if (badge) { badge.textContent = statusLabel(r.status); badge.className = `flex-shrink-0 text-[11px] font-bold rounded px-2 py-1 ${STATUS_TONE[r.status] || STATUS_TONE.reg}`; }
    }
    renderProduct();
    renderButtons();
    renderChangedNote();
}
/** 입력칸을 값으로 채운다(r 없으면 새 건 기본값) */
function fillForm(r) {
    const today = getTodayDateString();
    form = {
        baseRev: r ? (Number(r.rev) || 0) : 0,
        product: r ? { code: r.code || '', pid: r.pid || '', name: r.name || '', option: r.option || '' } : null,
        causeId: r ? (r.causeId || '') : '',
        supAuto: false,
    };
    const set = (id, v) => { const x = el(id); if (x) x.value = v == null ? '' : String(v); };
    if (el('rework-found')) el('rework-found').innerHTML = FOUND.map(o => `<option value="${o.id}">${escapeHtml(o.label)}</option>`).join('');
    if (el('rework-resp')) el('rework-resp').innerHTML = `<option value="">고르세요</option>${RESP.map(o => `<option value="${o.id}">${escapeHtml(o.label)}</option>`).join('')}`;
    if (el('rework-works')) {
        const have = new Set(r && Array.isArray(r.works) ? r.works : []);
        el('rework-works').innerHTML = WORKS.map(w => `<label class="flex items-center gap-1.5 text-sm font-bold text-gray-700 bg-white border border-gray-300 rounded-lg px-3 min-h-[44px] cursor-pointer">
            <input type="checkbox" class="w-4 h-4" value="${w.id}" ${have.has(w.id) ? 'checked' : ''}> ${escapeHtml(w.label)}</label>`).join('');
    }
    set('rework-date', r ? r.date : today);
    set('rework-found', r ? r.found : 'inbound');
    set('rework-packno', r ? r.packNo : '');
    set('rework-supcode', r ? r.supCode : '');
    set('rework-qty', r ? r.qty : '');
    set('rework-memo', r ? r.memo : '');
    set('rework-res-ok', r && r.result && r.result.ok ? r.result.ok : '');
    set('rework-res-scrap', r && r.result && r.result.scrap ? r.result.scrap : '');
    set('rework-res-back', r && r.result && r.result.back ? r.result.back : '');
    set('rework-find', '');
    if (el('rework-reason')) el('rework-reason').value = '';
    if (el('rework-cause')) el('rework-cause').value = '';
    fillChoices();
    set('rework-reason', r ? r.reasonId : '');
    set('rework-cause', r ? r.causeId : '');
    set('rework-resp', r ? r.resp : '');
    renderRespTag();
    setSupNote('');
    showErrors([]);
    if (el('rework-find-results')) el('rework-find-results').innerHTML = '';
    if (el('rework-find-status')) el('rework-find-status').textContent = '';
    if (el('rework-log-box')) { el('rework-log-box').classList.add('hidden'); el('rework-log-box').innerHTML = ''; }
    if (r) setPhotosFromRow(r); else clearPhotos();
    updateReworkSum();
}
async function confirmDiscard() {
    if (!form || readOnly()) return true;
    const dirty = photos.before.some(p => p.blob) || photos.after.some(p => p.blob) || (selectedId === NEW && form.product);
    if (!dirty) return true;
    return showConfirm('저장하지 않은 입력(새 사진 등)이 있습니다. 버리고 넘어갈까요?', { title: '저장 안 됨', okText: '버리기', cancelText: '그대로 두기', danger: true });
}
async function selectRow(id, { force = false } = {}) {
    if (saving) return;
    if (!force && id === selectedId) return;
    if (!force && !(await confirmDiscard())) return;
    const r = rowById(id);
    if (!r) return;
    stopScan();
    selectedId = id;
    watchSelected(id);
    fillForm(r);
    if (isTouch()) setListCollapsed(true);
    renderList();
    renderRight();
    if (!force && el('rework-content-area')) el('rework-content-area').scrollIntoView({ block: 'start' });
}
export async function startNewRework() {
    if (saving || readOnly()) return;
    if (!(await confirmDiscard())) return;
    stopScan();
    selectedId = NEW;
    watchSelected('');
    fillForm(null);
    if (isTouch()) setListCollapsed(true);
    renderList();
    renderRight();
    if (!isTouch() && el('rework-find')) el('rework-find').focus();
}
export function reloadReworkSelected() {
    if (selectedId && selectedId !== NEW) selectRow(selectedId, { force: true });
}

// ── 상품 찾기 ─────────────────────────────────────────────────────────
let catalogP = null;
let supNamesP = null;
let candRows = [];
function ensureCatalog() {
    if (!PS.db) PS.db = State.db;
    if (!catalogP) catalogP = loadCatalog().then(() => true).catch(e => { catalogP = null; throw e; });
    if (!supNamesP) supNamesP = loadSupNamesAll(State.db).catch(() => { supNamesP = null; return new Map(); });   // 못 읽으면 공급처상품명 찾기만 빠진다
    return Promise.all([catalogP, supNamesP]);
}
const findStatus = (t, warn = false) => { const x = el('rework-find-status'); if (x) { x.textContent = t; x.classList.toggle('text-red-600', warn); } };
export async function runReworkFind() {
    const term = el('rework-find') ? el('rework-find').value.trim() : '';
    const box = el('rework-find-results');
    if (!term) { findStatus('상품명·상품코드·바코드·공급처상품명을 넣으세요.'); if (box) box.innerHTML = ''; return; }
    findStatus('상품 DB 불러오는 중…');
    let names;
    try { [, names] = await ensureCatalog(); } catch (e) {
        console.warn('[재작업] 상품 DB 읽기 실패:', e && e.code ? e.code : e);
        findStatus('상품 DB 를 읽지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true);
        return;
    }
    const r = findCandidates(PS.products, term, { limit: 30 });
    const rows = [];
    const seen = new Set();
    const push = (c, o) => { if (!o || !o.code || seen.has(o.code) || rows.length >= 80) return; seen.add(o.code); rows.push({ code: o.code, pid: c.pid, name: c.name, option: o.option, gone: !!(o.gone || c.gone) }); };
    r.items.forEach(c => {
        const pre = Array.isArray(c.pre) && c.pre.length ? new Set(c.pre) : null;
        c.opts.forEach(o => { if (!pre || pre.has(o.code)) push(c, o); });
    });
    // 공급처상품명으로 — 코드만 받아 상품 DB 에서 이름·옵션을 찾는다(공급처상품명 자체는 보이지 않는다)
    const bySup = findBySupName(names, term, { limit: 50 });
    bySup.forEach(code => {
        const pid = PS.owner && PS.owner.get(code);
        const p = pid ? PS.products.get(pid) : null;
        if (!p) return;
        const o = (p.o || []).find(x => x && x[0] === code);
        if (o) push({ pid, name: String(p.name || '').trim(), gone: !!p.gone }, { code, option: String(o[1] || '').trim(), gone: !!o[4] });
    });
    candRows = rows;
    const qp = quickPick(r.items);
    if (qp && !bySup.length) {
        const c = r.items[qp.ci], o = c.opts[qp.oi];
        pickProduct({ code: o.code, pid: c.pid, name: c.name, option: o.option });
        return;
    }
    if (!rows.length) {
        findStatus(PS.meta ? '찾는 상품이 없습니다. 글자를 바꿔 보세요.' : '상품 DB 가 비어 있습니다.', true);
        if (box) box.innerHTML = '';
        return;
    }
    findStatus(`${rows.length}개${rows.length >= 80 || r.more ? ' (더 있음 — 글자를 더 넣으세요)' : ''} — 옵션을 고르세요.`);
    if (box) box.innerHTML = rows.map((x, i) => `<button type="button" data-rework-pick="${i}" class="w-full text-left bg-white border border-gray-200 hover:bg-purple-50 rounded-lg px-3 py-2 min-h-[44px] ${x.gone ? 'opacity-60' : ''}">
        <div class="text-sm font-bold text-gray-900 break-words">${escapeHtml(x.name || '-')}</div>
        <div class="text-xs text-gray-600 break-words">${escapeHtml(x.option || '옵션 없음')} · ${escapeHtml(x.code)}${x.gone ? ' · <span class="text-red-600">사라진 상품</span>' : ''}</div>
    </button>`).join('');
}
export function onReworkPickClick(e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-rework-pick]') : null;
    if (!b) return;
    const x = candRows[Number(b.dataset.reworkPick)];
    if (x) pickProduct(x);
}
function pickProduct(x) {
    if (!form) return;
    form.product = { code: String(x.code || ''), pid: String(x.pid || ''), name: String(x.name || ''), option: String(x.option || '') };
    candRows = [];
    if (el('rework-find-results')) el('rework-find-results').innerHTML = '';
    if (el('rework-find')) el('rework-find').value = '';
    findStatus(`고름: ${form.product.code}`);
    renderProduct();
    if (el('rework-packno') && el('rework-packno').value.trim()) onReworkPackChange();
}
let scan = null;
export function startReworkScan() {
    if (scan || readOnly()) return;
    const box = el('rework-scan-box');
    if (box) box.classList.remove('hidden');
    scan = startInlineScanner('rework-reader', (text) => {
        scan = null;
        if (box) box.classList.add('hidden');
        if (el('rework-find')) el('rework-find').value = String(text || '').trim();
        runReworkFind();
    }, () => { scan = null; if (box) box.classList.add('hidden'); });
}
export function stopScan() {
    if (scan) { scan.stop(); scan = null; }
    const box = el('rework-scan-box');
    if (box) box.classList.add('hidden');
}

// ── 패킹No → 공급처 코드 ───────────────────────────────────────────────
let packsP = null;
function setSupNote(t, warn = false) {
    const n = el('rework-sup-note');
    if (!n) return;
    n.textContent = t;
    n.classList.toggle('hidden', !t);
    n.classList.toggle('text-red-600', warn);
    n.classList.toggle('text-gray-600', !warn);
}
export async function onReworkPackChange() {
    if (!form) return;
    const no = el('rework-packno') ? el('rework-packno').value.trim() : '';
    const sup = el('rework-supcode');
    if (!no) { if (form.supAuto && sup) { sup.value = ''; form.supAuto = false; } setSupNote(''); return; }
    if (!packsP) {
        packsP = getDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'integrations', 'inspPacks'))
            .then(s => parseInspPacks(s.exists() ? s.data() : null).packs)
            .catch(e => { packsP = null; console.warn('[재작업] 패킹 목록 읽기 실패:', e && e.code ? e.code : e); return null; });
    }
    const packs = await packsP;
    if (!packs) { setSupNote('패킹 목록을 읽지 못했습니다 — 공급처 코드를 직접 넣으세요.', true); return; }
    const code = supCodeFromPack(packs, no, form.product && form.product.code);
    if (code) {
        if (sup && (!sup.value.trim() || form.supAuto)) { sup.value = code; form.supAuto = true; }
        setSupNote(`패킹 ${no} 기준 공급처 코드 ${code}`);
    } else {
        if (form.supAuto && sup) { sup.value = ''; form.supAuto = false; }
        setSupNote('이 패킹에서 공급처 코드를 찾지 못했습니다 — 알면 직접 넣으세요(예: AB1234).', true);
    }
}
export function onReworkSupInput() {
    if (form) form.supAuto = false;
    const sup = el('rework-supcode');
    if (sup) sup.value = sup.value.toUpperCase();
}

// ── 저장 ─────────────────────────────────────────────────────────────
/** 입력칸 → 저장할 칸(사진·상태·도장 제외) */
function readInput() {
    const s = reworkSettings();
    const v = (id) => (el(id) ? String(el(id).value) : '');
    const reasonId = v('rework-reason');
    const causeId = v('rework-cause');
    const resp = v('rework-resp');
    const r = rowById(selectedId);
    const qty = numOrNull('rework-qty');
    const n0 = (id) => { const n = numOrNull(id); return n == null ? 0 : n; };
    const p = (form && form.product) || {};
    return {
        date: v('rework-date'), code: p.code || '', pid: p.pid || '', name: p.name || '', option: p.option || '',
        packNo: v('rework-packno').trim().slice(0, 40), supCode: v('rework-supcode').trim().toUpperCase(),
        found: v('rework-found'), reasonId, reasonLabel: (labelOf(s.reasons, reasonId) || (r && r.reasonId === reasonId ? r.reasonLabel : '')).slice(0, 60),
        memo: v('rework-memo').trim().slice(0, MEMO_MAX), causeId, causeLabel: (labelOf(s.causes, causeId) || (r && r.causeId === causeId ? r.causeLabel : '')).slice(0, 60),
        resp, respAuto: respAutoOf(causeId, resp, s.causes),
        works: [...document.querySelectorAll('#rework-works input[type="checkbox"]:checked')].map(c => c.value).filter(id => WORKS.some(w => w.id === id)),
        qty: qty == null ? NaN : qty,
        result: { ok: n0('rework-res-ok'), scrap: n0('rework-res-scrap'), back: n0('rework-res-back') },
    };
}
const ACTION_OF = { save: 'edit', start: 'status', done: 'done', reopen: 'reopen', delete: 'delete' };
/** 문서 모양 — 늘 같은 칸(CASE_REQ_KEYS) + del·src 는 있을 때만. createdAt·updatedAt·doneAt 은 호출하는 쪽이 넣는다 */
function caseDocOf(cur, input, status, extra) {
    const base = cur || {};
    const out = {
        v: 1, date: input.date, status, code: input.code, pid: input.pid, name: input.name, option: input.option, packNo: input.packNo, supCode: input.supCode,
        found: input.found, reasonId: input.reasonId, reasonLabel: input.reasonLabel, memo: input.memo, causeId: input.causeId, causeLabel: input.causeLabel,
        resp: input.resp, respAuto: input.respAuto, works: input.works, qty: input.qty, photosBefore: input.photosBefore, photosAfter: input.photosAfter,
        result: { ok: input.result.ok, scrap: input.result.scrap, back: input.result.back },
        createdBy: cur ? (base.createdBy || '') : me(), createdEmail: cur ? (base.createdEmail || '') : myEmail(),
        updatedBy: me(), updatedEmail: myEmail(), rev: cur ? (Number(base.rev) || 0) + 1 : 1,
        doneDate: base.doneDate || '', doneBy: base.doneBy || '', ...extra,
    };
    if (cur && base.del) out.del = base.del;
    if (cur && base.src) out.src = base.src;
    return out;
}

/** [등록]·[저장]·[진행 시작]·[완료 처리]·[다시 진행] — 입력칸 값으로 저장하고 상태를 바꾼다 */
export async function saveRework(action = 'save') {
    if (saving || readOnly() || !form) return;
    if (photoBusy()) { showToast('사진을 준비하는 중입니다. 잠시 뒤 다시 눌러 주세요.', true); return; }
    const isNew = selectedId === NEW;
    const row = rowById(selectedId);
    if (!isNew && !row) return;
    const status = isNew ? 'reg' : (action === 'save' ? row.status : nextStatus(row, action));
    if (!status) { showToast('지금 상태에서는 할 수 없습니다.', true); return; }
    const input = readInput();
    const chk = validate({ ...input, status }, { nBefore: photos.before.length, nAfter: photos.after.length });
    showErrors(chk.errors);
    if (!chk.ok) { showToast(chk.errors[0], true); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { showToast('인터넷 연결이 끊겨 저장하지 못했습니다(입력은 남아 있습니다).', true); return; }
    if (action === 'done') {
        const ok = await showConfirm(`완료 처리할까요?\n정상화 ${input.result.ok} · 폐기 ${input.result.scrap} · 업체 반송 ${input.result.back} (수량 ${input.qty})\n완료한 건도 고칠 수 있고 [다시 진행]으로 되돌릴 수 있습니다.`,
            { title: '재작업 완료', okText: '완료 처리', cancelText: '취소' });
        if (!ok) return;
    }
    saving = true;
    renderButtons();
    try {
        let urls;
        try { urls = await resolvePhotos(); } catch (e) {
            console.error('[재작업] 사진 올리기 실패:', e && e.code ? e.code : e);
            showToast('사진을 올리지 못해 저장하지 않았습니다. 다시 눌러 주세요.', true);
            return;
        }
        if (![...urls.before, ...urls.after].every(u => photoUrlOk(u, photoOpts()))) {
            showToast('사진 주소가 올바르지 않아 저장하지 않았습니다. 사진을 지우고 다시 붙여 주세요.', true);
            return;
        }
        input.photosBefore = urls.before;
        input.photosAfter = urls.after;
        const today = getTodayDateString();
        const out = await runTransaction(State.db, async (tx) => {
            if (isNew) {
                const ref = doc(collection(State.db, COL));
                const d = caseDocOf(null, input, status, { doneDate: '', doneBy: '' });
                tx.set(ref, { ...d, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), doneAt: null });
                tx.set(logRef(ref.id, 1), { caseId: ref.id, rev: 1, action: 'create', at: serverTimestamp(), byEmail: myEmail(), by: me(), changes: diffForLog(null, d) });
                return { id: ref.id, rev: 1, doc: { ...d, createdAt: null, updatedAt: null, doneAt: null } };
            }
            const ref = caseRef(row.id);
            const snap = await tx.get(ref);
            if (!snap.exists()) return { err: '이 건을 찾지 못했습니다(지워졌을 수 있습니다).' };
            const cur = snap.data();
            if ((Number(cur.rev) || 0) !== form.baseRev) return { err: '다른 사람이 먼저 고쳤습니다. [다시 불러오기]로 새 내용을 본 뒤 다시 저장하세요.', conflict: true };
            const st = action === 'save' ? cur.status : nextStatus(cur, action);
            if (!st || st === 'deleted') return { err: '지금 상태에서는 할 수 없습니다.' };
            const extra = st === 'done'
                ? (cur.status === 'done' ? { doneDate: cur.doneDate || today, doneBy: cur.doneBy || me() } : { doneDate: today, doneBy: me() })
                : { doneDate: '', doneBy: '' };
            const d = caseDocOf(cur, input, st, extra);
            const doneAt = st === 'done' ? (cur.status === 'done' && cur.doneAt ? cur.doneAt : serverTimestamp()) : null;
            tx.set(ref, { ...d, createdAt: cur.createdAt, updatedAt: serverTimestamp(), doneAt });
            const act = action === 'save' ? (st !== cur.status ? 'status' : 'edit') : ACTION_OF[action];
            tx.set(logRef(row.id, d.rev), { caseId: row.id, rev: d.rev, action: act, at: serverTimestamp(), byEmail: myEmail(), by: me(), changes: diffForLog(cur, d) });
            return { id: row.id, rev: d.rev, doc: { ...d, createdAt: cur.createdAt, updatedAt: null, doneAt: st === 'done' ? (cur.doneAt || null) : null } };
        });
        if (out.err) { showToast(out.err, true); if (out.conflict) renderChangedNote(); return; }
        clearPhotos();   // 새 사진은 주소로 바뀌었다 — 아래 내 값(→ 구독이 가져온 서버 값)으로 다시 채운다
        if (isNew) { selectedId = out.id; if (view === 'done') setView('on'); }
        // 저장한 값·새 rev 를 바로 고른 건으로 — 목록 구독에서 빠진 건(진행 중에서 완료 등)도 다음 저장이 막히지 않게(리뷰 2026-12-03)
        watchSelected(out.id);
        if (!selRow || (Number(selRow.rev) || 0) < out.rev) selRow = { id: out.id, ...out.doc, rev: out.rev };
        pendingFill = { id: out.id, rev: out.rev };
        showToast(isNew ? '등록했습니다.' : (action === 'done' ? '완료 처리했습니다.' : action === 'start' ? '진행 중으로 바꿨습니다.' : action === 'reopen' ? '다시 진행 중으로 바꿨습니다.' : '저장했습니다.'));
        showErrors([]);
    } catch (e) {
        console.error('[재작업] 저장 실패:', e && e.code ? e.code : e);
        showToast(saveFailMsg(e, '저장하지 못했습니다. 입력은 남아 있습니다 — 다시 눌러 주세요.'), true);
    } finally {
        saving = false;
        renderButtons();
        flushClosePending();
        afterRowsChanged();
    }
}

/** 관리자 [삭제] — 지우지 않고 status 'deleted' + 사유(흔적). 입력 중인 값은 저장하지 않는다 */
export async function deleteRework() {
    if (saving || !isAdmin() || readOnly()) return;
    const row = rowById(selectedId);
    if (!row || row.status === 'deleted') return;
    const why = await showPrompt(`'${row.name}${row.option ? ` / ${row.option}` : ''}' 재작업 건을 삭제할까요?\n문서는 남고 목록·분석에서 빠집니다. 삭제 사유를 적어 주세요(선택).`, '',
        { title: '재작업 삭제(관리자)', okText: '삭제', cancelText: '취소', placeholder: '예: 중복 등록' });
    if (why == null) return;
    saving = true;
    renderButtons();
    try {
        const out = await runTransaction(State.db, async (tx) => {
            const ref = caseRef(row.id);
            const snap = await tx.get(ref);
            if (!snap.exists()) return { err: '이 건을 찾지 못했습니다.' };
            const cur = snap.data();
            if (!nextStatus(cur, 'delete')) return { err: '이미 삭제된 건입니다.' };
            const rev = (Number(cur.rev) || 0) + 1;
            const d = { ...cur, status: 'deleted', rev, updatedBy: me(), updatedEmail: myEmail(), updatedAt: serverTimestamp(),
                del: { at: serverTimestamp(), by: me(), email: myEmail(), why: String(why).trim().slice(0, 100), prevStatus: cur.status } };
            tx.set(ref, d);
            tx.set(logRef(row.id, rev), { caseId: row.id, rev, action: 'delete', at: serverTimestamp(), byEmail: myEmail(), by: me(),
                changes: [{ k: '상태', from: statusLabel(cur.status), to: statusLabel('deleted') }, ...(String(why).trim() ? [{ k: '삭제 사유', from: '', to: String(why).trim().slice(0, 100) }] : [])] });
            return { ok: true };
        });
        if (out.err) { showToast(out.err, true); return; }
        selectedId = ''; form = null; clearPhotos();
        watchSelected('');
        showToast('삭제했습니다(흔적은 남습니다).');
    } catch (e) {
        console.error('[재작업] 삭제 실패:', e && e.code ? e.code : e);
        showToast(saveFailMsg(e, '삭제하지 못했습니다. 다시 눌러 주세요.'), true);
    } finally {
        saving = false;
        flushClosePending();
        renderRight();
        afterRowsChanged();
    }
}

// ── 이력 ─────────────────────────────────────────────────────────────
const fmtAt = (t) => { try { const d = t && typeof t.toDate === 'function' ? t.toDate() : null; return d ? `${toDateString(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : ''; } catch (e) { return ''; } };
export async function toggleReworkLog() {
    const box = el('rework-log-box');
    const row = rowById(selectedId);
    if (!box || !row) return;
    if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.textContent = '이력 불러오는 중…';
    try {
        const snap = await getDocs(query(collection(State.db, LOG_COL), where('caseId', '==', row.id)));
        if (selectedId !== row.id) return;
        const logs = snap.docs.map(d => d.data()).sort((a, b) => (Number(b.rev) || 0) - (Number(a.rev) || 0));
        box.innerHTML = logs.length ? logs.map(l => `<div class="border-b border-gray-100 pb-2 last:border-0">
            <div class="font-bold text-gray-800">${escapeHtml(LOG_ACTIONS[l.action] || l.action)} <span class="font-normal text-gray-500">· ${escapeHtml(l.by || '')}${l.byEmail ? ` (${escapeHtml(l.byEmail)})` : ''} · ${escapeHtml(fmtAt(l.at))} · ${escapeHtml(l.rev)}번째</span></div>
            ${(Array.isArray(l.changes) ? l.changes : []).map(c => `<div class="text-gray-600 break-words">${escapeHtml(c.k)}: ${c.from ? `${escapeHtml(c.from)} → ` : ''}${escapeHtml(c.to)}</div>`).join('')}
        </div>`).join('') : '이력이 없습니다.';
    } catch (e) {
        console.warn('[재작업] 이력 읽기 실패:', e && e.code ? e.code : e);
        box.textContent = '이력을 읽지 못했습니다.';
    }
}

// ── 목록 설정(관리자) ─────────────────────────────────────────────────
let draft = null;      // { reasons, causes, taskId, tab }
const smodal = () => el('rework-settings-modal');
export function openReworkSettings() {
    if (!isAdmin()) { showToast('목록 설정은 관리자만 할 수 있습니다.', true); return; }
    const s = reworkSettings();
    draft = { reasons: s.reasons.map(o => ({ ...o })), causes: s.causes.map(o => ({ ...o })), taskId: s.taskId, tab: 'reasons' };
    const names = (State.appConfig && State.appConfig.taskIdNames) || {};
    const sel = el('rework-settings-task');
    if (sel) {
        const opts = Object.entries(names).filter(([, n]) => n).sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'ko'));
        sel.innerHTML = `<option value="">(연결 안 함)</option>${opts.map(([id, n]) => `<option value="${escapeHtml(id)}" ${id === draft.taskId ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}`
            + (draft.taskId && !names[draft.taskId] ? `<option value="${escapeHtml(draft.taskId)}" selected>(지금 없는 업무)</option>` : '');
    }
    renderSettings();
    if (smodal()) smodal().classList.remove('hidden');
}
export function closeReworkSettings() { if (smodal()) smodal().classList.add('hidden'); draft = null; }
function readSettingsRows() {
    if (!draft) return;
    document.querySelectorAll('#rework-settings-list [data-rs-row]').forEach(rowEl => {
        const i = Number(rowEl.dataset.rsRow);
        const item = draft[draft.tab][i];
        if (!item) return;
        const lab = rowEl.querySelector('[data-rs-label]'), on = rowEl.querySelector('[data-rs-on]'), resp = rowEl.querySelector('[data-rs-resp]');
        if (lab) item.label = lab.value.slice(0, 60);
        if (on) item.on = on.checked;
        if (resp) item.resp = resp.value;
    });
}
function renderSettings() {
    if (!draft) return;
    document.querySelectorAll('#rework-settings-tabs [data-rework-stab]').forEach(b => {
        const on = b.dataset.reworkStab === draft.tab;
        b.classList.toggle('border-purple-500', on); b.classList.toggle('bg-purple-50', on); b.classList.toggle('text-purple-800', on);
        b.classList.toggle('border-gray-300', !on); b.classList.toggle('bg-white', !on); b.classList.toggle('text-gray-700', !on);
    });
    const list = el('rework-settings-list');
    if (!list) return;
    const isCause = draft.tab === 'causes';
    list.innerHTML = draft[draft.tab].map((o, i) => `<div data-rs-row="${i}" class="flex flex-wrap items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg p-2">
        <input type="text" data-rs-label maxlength="60" value="${escapeHtml(o.label)}" class="flex-grow min-w-[10rem] p-2 border border-gray-300 rounded text-sm bg-white min-h-[44px]" aria-label="이름">
        ${isCause ? `<select data-rs-resp class="p-2 border border-gray-300 rounded text-sm bg-white min-h-[44px]" aria-label="기본 책임" title="기본 책임">${RESP.map(r => `<option value="${r.id}" ${r.id === o.resp ? 'selected' : ''}>책임: ${escapeHtml(r.label)}</option>`).join('')}</select>` : ''}
        <label class="flex items-center gap-1.5 text-xs font-bold text-gray-600 min-h-[44px] px-2 cursor-pointer"><input type="checkbox" data-rs-on class="w-4 h-4" ${o.on !== false ? 'checked' : ''}> 사용</label>
    </div>`).join('') || '<div class="text-sm text-gray-400">항목이 없습니다.</div>';
}
export function setReworkSettingsTab(tab) { if (!draft) return; readSettingsRows(); draft.tab = tab === 'causes' ? 'causes' : 'reasons'; renderSettings(); }
export function addReworkSettingsRow() {
    if (!draft) return;
    readSettingsRows();
    const list = draft[draft.tab];
    if (list.length >= 40) { showToast('항목은 40개까지입니다.', true); return; }
    const item = { id: newListId(draft.tab === 'causes' ? 'c_' : 'r_', list), label: '', on: true };
    if (draft.tab === 'causes') item.resp = 'unknown';
    list.push(item);
    renderSettings();
    const inputs = document.querySelectorAll('#rework-settings-list [data-rs-label]');
    if (inputs.length) inputs[inputs.length - 1].focus();
}
let settingsSaving = false;
export async function saveReworkSettings() {
    if (!draft || settingsSaving || !isAdmin()) return;
    readSettingsRows();
    draft.taskId = el('rework-settings-task') ? el('rework-settings-task').value : draft.taskId;
    const d = settingsDocOf(draft);
    if (!d.reasons.length || !d.causes.length) { showToast('사유와 원인은 이름이 있는 항목이 하나 이상 있어야 합니다.', true); return; }
    if (d.reasons.length < draft.reasons.length || d.causes.length < draft.causes.length) {
        const ok = await showConfirm('이름이 빈 항목은 저장하지 않습니다. 계속할까요?', { title: '빈 항목', okText: '저장', cancelText: '취소' });
        if (!ok) return;
    }
    settingsSaving = true;
    const btn = el('rework-settings-save-btn');
    if (btn) btn.disabled = true;
    try {
        await setDoc(doc(State.db, 'ReworkSettings', 'main'), { ...d, updatedAt: serverTimestamp(), updatedEmail: myEmail() });
        setReworkSettingsRaw(d);
        fillChoices();
        showToast('목록 설정을 저장했습니다.');
        closeReworkSettings();
    } catch (e) {
        console.error('[재작업] 설정 저장 실패:', e && e.code ? e.code : e);
        showToast(failMsg(e, '저장하지 못했습니다. 다시 눌러 주세요.'), true);
    } finally {
        settingsSaving = false;
        if (btn) btn.disabled = false;
    }
}

// ── 열기·닫기·전체화면 ────────────────────────────────────────────────
/** 창을 연다(대시보드 업무 카드·퀵메뉴·데이터 관리). newCase = 바로 새 등록 칸 */
export function openRework({ newCase = false } = {}) {
    const m = modal();
    if (!m) return;
    if (!reworkAllowed()) { showToast('「상품재작업」 권한이 필요합니다 — 관리자에게 요청하세요.', true); return; }
    watchModal();
    m.classList.remove('hidden');
    subscribeOn();
    subscribeToday();
    subscribeSettings();
    renderList();
    renderRight();
    renderButtons();
    if (newCase && !readOnly()) startNewRework();
}
export function closeRework() {
    stopScan();
    const m = modal();
    if (m) m.classList.add('hidden');
    onClosed();
}
export function toggleReworkFullscreen() {
    const box = el('rework-modal-content');
    const m = modal();
    if (!box || !m) return;
    const on = !box.classList.contains('rework-full');
    box.classList.toggle('rework-full', on);
    m.classList.toggle('rework-full-on', on);
    const b = el('rework-fullscreen-btn');
    if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.title = on ? '전체화면 끄기' : '전체화면'; }
}

