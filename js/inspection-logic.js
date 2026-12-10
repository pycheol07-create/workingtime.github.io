// === js/inspection-logic.js ===
import * as DOM from './dom-elements.js?v=c8b4fbfd8954-aa33fd34';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { updateDailyData } from './app-data.js?v=9a8d4e266c76-c4996a74';
import { showToast, getCurrentTime, getTodayDateString, escapeHtml, showConfirm } from './utils.js?v=65bb3512764f-e315797c';
import { doc, getDoc, setDoc, updateDoc, arrayUnion, serverTimestamp, increment, runTransaction, deleteField } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 분리된 모듈 가져오기
import { clearImageState, setExistingPhoto, resolvePhotosForSave, isPhotoBusy, bumpPhotoEpoch, setPhotoLocked } from './inspection-media.js?v=d7ebfff57836-38a2c859';
import { syncInspSegments, syncBrushedField } from './inspection-segments.js?v=3497cc160acf-fc1be8ff';
import { moveDoneItems } from './lib/insp-day.js?v=df2594fe0811-d324b1d1';
import { openManualAdd } from './inspection-manual.js?v=d7ebfff57836-6555fd07';   // [조회]에서 리스트에 없는 상품 → 개별 추가 창(2026-11-17)
import { historyId } from './lib/insp-manual.js?v=25e0bc0396d2-21f87941';
import { loadFor as loadSupNames, supNameOf, supNamesMeta } from './sup-names-store.js?v=de8b3ea4a05e-1f52465e';   // 공급처상품명(GIP, 2026-11-27) — 대기 새창·상세 칩. 못 읽으면 빈칸
import { TASK, tName } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';
import {
    CHECK_KEYS, BRUSHED_KEY, checkKeysFor, LABELS, judge, missingFields, nextPendingIndex, prevIndex, progress,
    logIdentity, upsertLog, findLogForItem, addDefectSummary, defectSummaryOf, uniqueInboundCount,
    applyDoneToList, applyDoneByKey, todoCardHtml, doneCardHtml, itemKey, relocateIndex, pickKey, isPicked, pickProgress, windowOrder, WINDOW_SORTS, windowSortOf,
    withPhotos
} from './lib/insp-flow.js?v=1f0a47374a58-40844998';

// 상태 변수
export let todayInspectionList = [];
export let currentTodoIndex = -1;
let currentKey = null;       // 고른 줄의 열쇠(상품명+옵션+출고일) — 리스트가 바뀌어 칸 번호가 밀려도 같은 줄을 다시 찾는다(lib/insp-flow.js relocateIndex)
export let editingLogIndex = -1;
let editingIdentity = '';     // 수정 중인 기록의 logIdentity — 저장 때 index 대신 이걸로 다시 찾는다
let pendingSave = null;       // { key, saveId, date, time, inspector } — 저장 실패 뒤 다시 저장해도 같은 기록으로 (상품이 바뀌거나 성공하면 비움)
let shownList = null;         // 저장 직후 화면에만 쓰는 대기 리스트(State 는 실시간 구독이 바꾼다). 인자 없는 renderTodoList() 때 비움
let todoCollapsed = false;    // 휴대폰 대기 리스트 접힘 — app-sync 실시간 재렌더 때도 유지
let openedSnapshot = '';      // 상품을 열었을 때의 입력값(이전 이동 때 '바뀐 내용 버릴까' 확인용)
let saving = false;
let editingHadBrushed = false;   // 지금 고치는 기록에 기모 값이 있었나(옛 기록 구분)
let selectSeq = 0;           // 상품을 고를 때마다 +1 — 늦게 끝난 앞 상품 불러오기가 지금 상품을 덮지 않게
let historySeq = 0;          // 이력 조회마다 +1 — 늦게 온 앞 조회 결과가 지금 상품의 이력 칸을 덮지 않게

// js/inspection-editor.js 가 이 이름으로 import 한다
export const getUniqueInboundCount = uniqueInboundCount;

/** 화면이 보는 대기 리스트 — 저장 직후 구독이 오기 전에는 저장 결과(shownList), 그 밖에는 State. */
const currentList = () => shownList || State.appState.inspectionList || [];

const newSaveId = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const FIELD_LABELS = { thickness: '두께', ...LABELS };
const SAVE_LABEL = '저장하고 다음 ▶';
const EDIT_LABEL = '수정 저장';
const OFFLINE_MSG = '연결이 끊겨 저장하지 못했습니다(입력은 남아 있습니다)';

const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
};
/** 'YYYY-MM-DD…' → 'MM-DD'(그 밖의 모양은 그대로). */
const mmdd = (d) => {
    const s = String(d || '').trim();
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(5, 10) : (s || '-');
};
const stripLabel = (el, label) => (el ? el.textContent.replace(label, '').trim() : '') || '-';

/** 휴대폰 맨 위 줄(#insp-cur-bar)·상품 정보 칸(#insp-info-card) — 보이기는 CSS(휴대폰만), 여기서는 글자와
 *  #insp-modal-content 의 .insp-has-item(입력칸이 열려 있을 때)만 맞춘다. 값은 칩(#insp-*-display)·리스트 항목에서 읽는다. */
const updateMobileSummary = () => {
    const content = document.getElementById('insp-modal-content');
    if (!content) return;
    const hasItem = !!(DOM.inspCurrentInputArea && !DOM.inspCurrentInputArea.classList.contains('hidden'));
    content.classList.toggle('insp-has-item', hasItem);
    if (!hasItem) content.classList.remove('insp-search-open');
    const toggle = document.getElementById('insp-search-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', content.classList.contains('insp-search-open') ? 'true' : 'false');
    if (!hasItem) return;

    const list = currentList();
    const item = currentTodoIndex >= 0 ? list[currentTodoIndex] : null;
    setText('insp-cur-name', (DOM.inspReportTitle && DOM.inspReportTitle.textContent.trim()) || '-');
    const meta = [stripLabel(DOM.inspOptionDisplay, '옵션: ')];
    if (list.length > 0) {
        const p = progress(list);
        meta.push(`${p.done}/${p.total} 진행`);
    }
    setText('insp-cur-meta', meta.join(' · '));
    const editBadge = document.getElementById('insp-cur-edit');
    if (editBadge) editBadge.classList.toggle('hidden', editingLogIndex === -1);

    const code = item ? (item.code || '') : stripLabel(DOM.inspCodeDisplay, '코드: ');
    const line1 = [code && code !== '-' ? code : ''];
    if (item) {
        if (item.location) line1.push(item.location);
        if (item.sampleLocation) line1.push(`샘플 ${item.sampleLocation}`);
        if (item.packingDate) line1.push(`출고 ${mmdd(item.packingDate)}`);
    }
    setText('insp-info-line1', line1.filter(Boolean).join(' · ') || '-');
    const sup = supNameOf(code && code !== '-' ? code : '');
    setText('insp-info-line2', `공급처 ${item ? (item.supplierCode || item.supplierName || '-') : '-'}${sup ? ` · ${sup}` : ''}`);
};

/** 공급처상품명 칩(#insp-supname-display) + 휴대폰 정보 칸 — 그 코드가 든 문서만 읽고(js/sup-names-store.js, 한 번 받으면 다시 안 읽음),
 *  그사이 다른 상품을 골랐으면 그리지 않는다. 없거나 못 읽으면 칩을 숨긴다. code '' = 지우기. */
let supSeq = 0;
const showSupName = (code) => {
    const my = ++supSeq;
    const c = code && code !== '-' ? String(code) : '';
    const paint = () => {
        const el = document.getElementById('insp-supname-display');
        const v = c ? supNameOf(c) : '';
        if (el) { el.textContent = v ? `공급처상품명: ${v}` : ''; el.classList.toggle('hidden', !v); }
    };
    paint();
    if (!c) return;
    loadSupNames(State.db, [c]).then(() => {
        if (my !== supSeq) return;
        paint();
        updateMobileSummary();
    }).catch(() => { /* 저장소가 빈 결과로 돌려준다 — 여기까지 오지 않음 */ });
};

/** 대기 새창 카드의 공급처상품명 — 리스트 코드 중 아직 안 찾은 것만 한 번 요청하고, 새로 받은 게 있으면 창을 다시 그린다 */
const supAsked = new Set();
const ensureSupNames = (list) => {
    const codes = [...new Set((list || []).map(it => it && typeof it.code === 'string' ? it.code.trim() : '').filter(c => c && !supAsked.has(c)))];
    if (!codes.length) return;
    codes.forEach(c => supAsked.add(c));
    loadSupNames(State.db, codes).then(() => {
        // 못 읽었으면(저장소는 reject 하지 않고 빈 결과 — META 없음) 이 코드들은 다음 그리기 때 다시 요청. 다시 그리지는 않는다(무한 반복 방지)
        if (!supNamesMeta()) { codes.forEach(c => supAsked.delete(c)); return; }
        if (codes.some(c => supNameOf(c))) renderListWindow({ keep: true });
    }).catch(() => { codes.forEach(c => supAsked.delete(c)); });
};

/** 휴대폰 이력 한 줄(#insp-report-line). warn 이면 빨간 글자. */
const setReportLine = (text, warn = false) => {
    const el = document.getElementById('insp-report-line');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('text-red-700', warn);
    el.classList.toggle('text-blue-800', !warn);
};

/** 🔍 — 휴대폰에서 접어 둔 '상품명 검색' 줄을 펼치기/접기. */
export const toggleSearchRow = () => {
    const content = document.getElementById('insp-modal-content');
    if (!content) return;
    const open = content.classList.toggle('insp-search-open');
    updateMobileSummary();
    if (open) {
        const row = document.getElementById('insp-search-row');
        if (row) row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
};

const setSaveBtnLabel = () => {
    const btn = document.getElementById('insp-save-next-btn');
    updateMobileSummary();   // 수정 중 배지
    if (!btn) return;
    const editing = editingLogIndex !== -1;
    btn.innerHTML = `<span>${escapeHtml(editing ? EDIT_LABEL : SAVE_LABEL)}</span>`;
    btn.classList.toggle('bg-blue-600', editing);
    btn.classList.toggle('hover:bg-blue-700', editing);
    btn.classList.toggle('bg-green-600', !editing);
    btn.classList.toggle('hover:bg-green-700', !editing);
};

/** 아래 바 버튼 사용 가능 여부 — 저장: 입력칸이 보일 때, 이전: 리스트에서 고른 상품 앞에 칸이 있을 때. */
const updateNavButtons = () => {
    const list = currentList();
    const inputShown = !!(DOM.inspCurrentInputArea && !DOM.inspCurrentInputArea.classList.contains('hidden'));
    const saveBtn = document.getElementById('insp-save-next-btn');
    if (saveBtn) saveBtn.disabled = saving || !inputShown || isPhotoBusy();   // 사진을 읽고 줄이는 동안에도 막는다
    const prevBtn = document.getElementById('insp-prev-btn');
    if (prevBtn) prevBtn.disabled = saving || currentTodoIndex < 0 || prevIndex(list, currentTodoIndex) === -1;
    updateMobileSummary();
};

/** 대기 리스트 접힘 표시(휴대폰만 CSS 가 숨긴다) + 토글 글자 '3/10 완료 ▾'. */
const updateTodoPanel = () => {
    const list = currentList();
    const collapsed = todoCollapsed && list.length > 0;
    const panel = document.getElementById('insp-todo-panel');
    if (panel) panel.classList.toggle('insp-todo-collapsed', collapsed);
    const toggle = document.getElementById('insp-todo-toggle');
    if (toggle) {
        toggle.textContent = `${progress(list).text} ${collapsed ? '▾' : '▴'}`;
        toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    }
};

// 사진 처리 시작·끝(js/inspection-media.js) → 저장 버튼 다시 판단
if (typeof document !== 'undefined') {
    document.addEventListener('insp:photo-busy', () => updateNavButtons());
}

export const toggleTodoCollapsed = () => {
    todoCollapsed = !todoCollapsed;
    updateTodoPanel();
};

/** [☰ 목록] — 대기 리스트를 펼치고 그 자리로 스크롤(다른 상품을 고르려고 위로 올라갈 필요 없게). */
export const openTodoList = () => {
    todoCollapsed = false;
    updateTodoPanel();
    const panel = document.getElementById('insp-todo-panel');
    if (panel) panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
};

const hideSaveError = () => {
    const box = document.getElementById('insp-save-error');
    if (box) box.classList.add('hidden');
    const noPhoto = document.getElementById('insp-save-nophoto-btn');
    if (noPhoto) noPhoto.classList.add('hidden');
};

const showSaveError = (msg, offerNoPhoto = false) => {
    const box = document.getElementById('insp-save-error');
    const msgEl = document.getElementById('insp-save-error-msg');
    if (msgEl) msgEl.textContent = msg;
    const noPhoto = document.getElementById('insp-save-nophoto-btn');
    if (noPhoto) noPhoto.classList.toggle('hidden', !offerNoPhoto);
    if (box) box.classList.remove('hidden');
};

const saveErrorMessage = (e) => {
    const code = String((e && e.code) || '');
    if (code === 'insp/edit-missing') return '기록이 바뀌었습니다. 다시 불러오세요';
    if (code === 'insp/item-missing') return '리스트가 바뀌어 이 상품 줄을 찾지 못했습니다. 리스트에서 다시 골라 주세요(입력은 남아 있습니다)';
    if ((typeof navigator !== 'undefined' && navigator.onLine === false) || code === 'unavailable' || code === 'storage/retry-limit-exceeded') return OFFLINE_MSG;
    if (code === 'storage/unauthorized') return '사진을 올릴 권한이 없어 저장하지 못했습니다(입력은 남아 있습니다). 사진 빼고 저장할 수 있습니다';
    if (code.startsWith('storage/')) return '사진을 올리지 못해 저장하지 못했습니다(입력은 남아 있습니다)';
    if (code === 'insp/photo-timeout') return '사진을 올리는 데 너무 오래 걸려 저장하지 못했습니다(입력은 남아 있습니다). 다시 저장하거나 [사진 빼고 저장]으로 아직 못 올린 사진만 빼고 저장할 수 있습니다';
    if (code === 'permission-denied') return '저장 권한이 없어 저장하지 못했습니다(입력은 남아 있습니다)';
    return '저장하지 못했습니다(입력은 남아 있습니다). 다시 저장을 눌러 주세요';
};

const clearMissingMarks = () => {
    document.querySelectorAll('#inspection-manager-modal [data-insp-field].insp-missing')
        .forEach(f => f.classList.remove('insp-missing'));
};

/** 입력값 묶음(이전 이동 때 바뀌었는지 비교용). 사진은 미리보기 주소들로 본다(여러 장 — 순서까지). */
const formSnapshot = () => {
    const ids = ['insp-inbound-date', 'insp-inbound-qty', 'insp-sample-qty', 'insp-notes', 'insp-check-thickness',
        ...CHECK_KEYS.map(k => `insp-check-${k}`), `insp-check-${BRUSHED_KEY}`];
    const vals = ids.map(id => { const el = document.getElementById(id); return el ? el.value : ''; });
    const box = DOM.inspImagePreviewBox;
    vals.push(box && !box.classList.contains('hidden')
        ? [...box.querySelectorAll('img')].map(img => img.getAttribute('src') || '').join(' ') : '');
    return JSON.stringify(vals);
};

export const resetEditingState = () => {
    editingLogIndex = -1;
    editingHadBrushed = false;
    editingIdentity = '';
    setSaveBtnLabel();
    clearImageState();
};

export const initializeInspectionSession = async () => {
    todayInspectionList = [];
    currentTodoIndex = -1;
    currentKey = null;
    pendingSave = null;
    todoCollapsed = false;
    hideSaveError();
    clearMissingMarks();
    clearImageState();
    resetEditingState();

    if (DOM.inspProductNameInput) DOM.inspProductNameInput.value = '';
    const qtyInput = document.getElementById('insp-inbound-qty');
    if (qtyInput) qtyInput.value = '';

    const sampleQtyInput = document.getElementById('insp-sample-qty');
    if (sampleQtyInput) sampleQtyInput.value = '1';

    const notesInput = document.getElementById('insp-notes');
    if (notesInput) notesInput.value = '';
    const thickInput = document.getElementById('insp-check-thickness');
    if (thickInput) thickInput.value = '';

    const packingDateInput = document.getElementById('insp-packing-date');
    if (packingDateInput) packingDateInput.value = '';

    const inboundDateInput = document.getElementById('insp-inbound-date');
    if (inboundDateInput) {
        inboundDateInput.value = getTodayDateString();
    }

    if (DOM.inspOptionDisplay) DOM.inspOptionDisplay.textContent = '옵션: -';
    if (DOM.inspCodeDisplay) DOM.inspCodeDisplay.textContent = '코드: -';
    if (DOM.inspSupplierDisplay) DOM.inspSupplierDisplay.textContent = '공급처: -';
    showSupName('');
    if (DOM.inspThicknessRef) DOM.inspThicknessRef.textContent = '기준: -';

    const selects = document.querySelectorAll('#insp-current-input-area select');
    selects.forEach(sel => sel.value = "");
    syncInspSegments();

    if (DOM.inspImageInput) DOM.inspImageInput.value = '';

    if (DOM.inspHistoryReport) DOM.inspHistoryReport.classList.add('hidden');
    if (DOM.inspCurrentInputArea) DOM.inspCurrentInputArea.classList.add('hidden');
    if (DOM.inspAlertBox) DOM.inspAlertBox.classList.add('hidden');

    renderTodayInspectionList();

    const list = State.appState.inspectionList || [];
    if (list.length > 0) {
        const isAllCompleted = list.every(item => item.status === '완료');
        if (isAllCompleted) {
            // 매니저 리스트는 비우되 완료 항목은 같은 날 inspectionDone 으로 옮긴다 — 검수이력 일자별 보기에서 사라지지 않게(2026-10-29)
            const res = await moveDoneToday({ requireAllDone: true });
            if (res) showToast("이전 검수 리스트가 모두 완료되어 비웠습니다(검수이력 일자별 보기에는 남습니다).");
            renderTodoList();
        } else {
            renderTodoList();
        }
    } else {
        renderTodoList();
    }
    updateNavButtons();
};

/**
 * 오늘 매니저 리스트를 비우고 완료 항목은 inspectionDone 으로 — 서버 값 기준 트랜잭션(js/lib/insp-day.js moveDoneItems).
 *   두 탭이 동시에 해도 한 번만 옮겨진다. daily_data 와 history 를 같이 쓴다 — 이력 쪽은 자동저장(saveProgress)이
 *   inspectionDone 을 싣지 않으므로(옛 탭이 메모리 값으로 되살리지 않게) 여기서만 쓴다.
 * @returns {Promise<{done: Array, moved: number}|null>} 옮길 것 없음·조건 안 맞음 null, 실패 null(+ 콘솔)
 */
async function moveDoneToday({ requireAllDone }) {
    const day = getTodayDateString();
    const dailyRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'daily_data', day);
    const histRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'history', day);
    try {
        const res = await runTransaction(State.db, async (tx) => {
            const snap = await tx.get(dailyRef);
            const r = moveDoneItems(snap.exists() ? snap.data() : {}, { requireAllDone });
            if (!r) return null;
            tx.set(dailyRef, { inspectionList: [], inspectionDone: r.done, inspPicked: deleteField() }, { merge: true });   // 피킹 체크도 같이 비운다
            tx.set(histRef, { inspectionList: [], inspectionDone: r.done }, { merge: true });
            return r;
        });
        if (res) {
            State.appState.inspectionList = [];
            State.appState.inspectionDone = res.done;
        }
        return res;
    } catch (e) {
        console.error('검수 리스트 비우기 실패:', e && e.code ? e.code : e);
        return null;
    }
}

export const deleteInspectionList = async () => {
    const list = State.appState.inspectionList || [];
    if (list.length === 0) {
        showToast("삭제할 리스트가 없습니다.", true);
        return;
    }
    const ok = await showConfirm("현재 검수 대기 리스트를 모두 삭제하시겠습니까?\n(검수 완료된 이력 데이터는 유지됩니다)", { title: '대기 리스트 삭제', okText: '삭제', danger: true });
    if (!ok) return;
    try {
        // 완료 항목은 inspectionDone 으로 옮기고 대기만 지운다(일자별 보기에서 완료 기록이 사라지지 않게)
        const res = await moveDoneToday({ requireAllDone: false });
        if (!res) {
            // 서버 리스트가 이미 비었으면 화면만 맞춘다. 실패면 알린다
            const snap = await getDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'daily_data', getTodayDateString()));
            const srv = snap.exists() && Array.isArray(snap.data().inspectionList) ? snap.data().inspectionList : [];
            if (srv.length > 0) { showToast("리스트 삭제 중 오류가 발생했습니다.", true); return; }
            State.appState.inspectionList = [];
        }
        renderTodoList();

        if (DOM.inspProductNameInput) DOM.inspProductNameInput.value = '';
        const qtyInput = document.getElementById('insp-inbound-qty');
        if (qtyInput) qtyInput.value = '';
        const sampleQtyInput = document.getElementById('insp-sample-qty');
        if (sampleQtyInput) sampleQtyInput.value = '1';

        if (DOM.inspOptionDisplay) DOM.inspOptionDisplay.textContent = '옵션: -';
        if (DOM.inspCodeDisplay) DOM.inspCodeDisplay.textContent = '코드: -';
        if (DOM.inspSupplierDisplay) DOM.inspSupplierDisplay.textContent = '공급처: -';
    showSupName('');
        if (DOM.inspThicknessRef) DOM.inspThicknessRef.textContent = '기준: -';

        currentTodoIndex = -1;
        currentKey = null;
        pendingSave = null;
        hideSaveError();
        resetEditingState();
        // 입력칸·이력 칸을 닫는다 — updateNavButtons 가 휴대폰 맨 위 줄(.insp-has-item)도 함께 푼다
        if (DOM.inspHistoryReport) DOM.inspHistoryReport.classList.add('hidden');
        if (DOM.inspCurrentInputArea) DOM.inspCurrentInputArea.classList.add('hidden');
        if (DOM.inspAlertBox) DOM.inspAlertBox.classList.add('hidden');
        updateNavButtons();

        showToast("검수 리스트가 초기화되었습니다.");
    } catch (e) {
        console.error("Error deleting list:", e);
        showToast("리스트 삭제 중 오류가 발생했습니다.", true);
    }
};

export const deleteHistoryInspectionList = async (dateKey) => {
    if (!dateKey) return false;
    if (!(await showConfirm(`${dateKey} 출고일자 리스트를 삭제하시겠습니까?\n(이미 완료된 검수 이력 데이터는 삭제되지 않습니다)`,
        { title: '출고일자 리스트를 삭제할까요?', okText: '삭제하기', danger: true }))) {
        return false;
    }
    const todayKey = getTodayDateString();
    // 끊긴 채로 지우면 지우기가 오프라인 대기열에 남았다가, 다시 연결될 때 그사이 다른 기기가 넣은 줄까지 지운다 — 연결됐을 때만
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showToast('인터넷 연결이 끊겨 리스트를 지우지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.', true);
        return false;
    }
    try {
        const dayData = State.allHistoryData.find(d => d.id === dateKey);
        if (dayData) {
            dayData.inspectionList = [];
            dayData.inspectionDone = [];
        }
        const empty = { inspectionList: [], inspectionDone: [] };
        if (dateKey === todayKey) {
            State.appState.inspectionList = [];
            State.appState.inspectionDone = [];
            await updateDailyData({ ...empty, inspPicked: deleteField() });   // 피킹 체크도 같이(같은 리스트를 다시 만들 때 되살아나지 않게)
            // 자동저장은 빈 inspectionDone 을 이력에 싣지 않는다 — 지운 것이 되살아나지 않게 이력도 직접 비운다
            await setDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'history', dateKey), empty, { merge: true });
        } else {
            const docRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'history', dateKey);
            await updateDoc(docRef, empty);
        }
        showToast(`${dateKey} 리스트가 삭제되었습니다.`);
        return true;
    } catch (e) {
        console.error("Error deleting history list:", e);
        showToast("리스트 삭제 중 오류가 발생했습니다.", true);
        return false;
    }
};

/** 카드 목록(data-index)에 클릭·Enter/Space 위임을 한 번만 붙인다. */
const bindCardDelegation = (container, onPick) => {
    if (!container || container.dataset.inspCardsBound) return;
    container.dataset.inspCardsBound = '1';
    const pick = (e) => {
        const card = e.target.closest('[data-index]');
        if (!card || !container.contains(card)) return null;
        const index = parseInt(card.dataset.index, 10);
        return Number.isInteger(index) ? index : null;
    };
    container.addEventListener('click', (e) => {
        if (e.target.closest('[data-pick-toggle]')) return;   // [가져옴] 버튼은 체크만(새창)
        const index = pick(e);
        if (index !== null) onPick(index);
    });
    container.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest('[data-pick-toggle]')) return;   // 버튼 자체의 Enter·Space 는 버튼 클릭으로 처리된다
        const index = pick(e);
        if (index === null) return;
        e.preventDefault();
        onPick(index);
    });
};

export const openInspectionListWindow = () => {
    const list = currentList();
    if (list.length === 0) {
        showToast("리스트 데이터가 없습니다.", true);
        return;
    }

    const packingDate = list[0].packingDate || getTodayDateString();
    const existingModal = document.getElementById('dynamic-inspection-list-modal');
    if (existingModal) existingModal.remove();

    const modal = document.createElement('div');
    modal.id = 'dynamic-inspection-list-modal';
    modal.className = 'fixed inset-0 bg-gray-900 bg-opacity-90 flex items-center justify-center z-[200] p-2';


    modal.innerHTML = `
        <div class="bg-white rounded-xl shadow-2xl w-full max-w-4xl h-[90vh] flex flex-col overflow-hidden animate-fade-in-up">
            <div class="p-4 bg-white border-b border-gray-200 flex justify-between items-center shrink-0">
                <div>
                    <h2 class="text-lg font-bold text-gray-900 flex items-center gap-2">
                        검수 대기 리스트
                        <span id="dyn-done-progress" class="bg-blue-50 text-blue-700 text-xs px-2 py-0.5 rounded-full font-extrabold">${escapeHtml(progress(list).text)}</span>
                        <span id="dyn-pick-progress" class="bg-green-50 text-green-700 text-xs px-2 py-0.5 rounded-full font-extrabold"></span>
                    </h2>
                    <p class="text-xs text-gray-500 mt-1">출고일자: <span class="font-bold text-gray-900">${escapeHtml(packingDate)}</span></p>
                </div>
                <button id="close-dynamic-modal-btn" class="text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-full p-2 transition min-h-[44px] min-w-[44px]" aria-label="닫기">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
            </div>
            <div class="px-3 py-2 bg-white border-b border-gray-200 flex flex-wrap items-center gap-2 shrink-0">
                <button type="button" id="dyn-tab-todo" data-pick-tab="todo" class="px-4 min-h-[40px] rounded-lg border text-sm font-bold"></button>
                <button type="button" id="dyn-tab-done" data-pick-tab="done" class="px-4 min-h-[40px] rounded-lg border text-sm font-bold"></button>
                <span class="flex-1"></span>
                <button type="button" id="dyn-group-src" class="px-3 min-h-[40px] rounded-lg border text-sm font-bold" title="켜면 제작 → 혼합 → 사입 순으로 묶은 뒤 정렬"></button>
                <label class="flex items-center gap-1 text-sm font-bold text-gray-600">정렬
                    <select id="dyn-sort-by" class="min-h-[40px] rounded-lg border border-gray-300 bg-white text-sm font-bold text-gray-700 px-2">
                        ${Object.entries(WINDOW_SORTS).map(([v, [label]]) => `<option value="${escapeHtml(v)}">${escapeHtml(label)}</option>`).join('')}
                    </select>
                </label>
            </div>
            <div id="dynamic-insp-list-scroll" class="flex-grow overflow-y-auto bg-gray-50 p-2">
                <div id="dynamic-insp-list-cards" class="divide-y divide-gray-100 bg-white border border-gray-200 rounded-lg"></div>
            </div>
            <div class="p-3 bg-gray-100 text-center border-t border-gray-200 text-xs text-gray-500 shrink-0">
                항목을 누르면 입력창에 자동 선택됩니다 · 샘플을 가져왔으면 오른쪽 [가져옴]을 누르세요 → '피킹됨'으로 옮겨집니다(모든 기기에 같이 보입니다)
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    document.getElementById('close-dynamic-modal-btn').addEventListener('click', () => modal.remove());
    const cards = modal.querySelector('#dynamic-insp-list-cards');
    // [가져옴] 버튼 — 체크만 한다(카드 위임 bindCardDelegation 은 이 버튼을 건너뛴다)
    cards.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pick-toggle]');
        if (!btn || !cards.contains(btn)) return;
        e.preventDefault();
        if (Date.now() < pickLockUntil) return;     // 바로 앞 누름으로 카드가 빠지며 올라온 카드를 같이 누르지 않게
        pickLockUntil = Date.now() + 450;
        togglePicked(parseInt(btn.dataset.pickToggle, 10));
    });
    bindCardDelegation(cards, (index) => {
        selectTodoItem(index);
        modal.remove();
    });
    modal.querySelectorAll('[data-pick-tab]').forEach(b => b.addEventListener('click', () => {
        if (winTab === b.dataset.pickTab) return;
        winTab = b.dataset.pickTab;
        renderListWindow();
    }));
    const sortSel = modal.querySelector('#dyn-sort-by');
    sortSel.value = winOpt.sortBy;
    sortSel.addEventListener('change', () => { winOpt.sortBy = windowSortOf(sortSel.value); saveWinOpt(); renderListWindow(); });
    modal.querySelector('#dyn-group-src').addEventListener('click', () => { winOpt.groupSource = !winOpt.groupSource; saveWinOpt(); renderListWindow(); });
    winTab = 'todo';          // 열 때는 늘 '피킹 전'
    renderListWindow();
    loadPackSources();        // 예전에 만든 리스트(구분 칸 없음)는 패킹 목록에서 제작/사입을 찾아 붙인다(1번 읽기)
};

// ── 새창 피킹 체크(2026-11-04) ─────────────────────────────────────────────
//   저장: daily_data/{오늘}.inspPicked = { pickKey: { at, by } } (리스트와 따로 — 검수 저장·1분 자동저장과 덮어쓰지 않는다)
//   탭 두 개: '피킹 전'(기본) / '피킹됨'. [가져옴]을 누르면 바로 '피킹됨'으로 옮겨진다(해제하면 '피킹 전'으로).
//   다른 기기에서 바뀐 카드는 바로 빼지 않고 흐리게 둔다(손가락 밑에서 카드가 사라져 다른 카드가 눌리지 않게) — 탭을 바꾸거나 내가 누르면 정리.
//   순서: [제작 먼저](기본 켬)면 제작 → 혼합 → 사입 → 모름으로 묶고, 그 안에서 [정렬] 기준(로케이션·상품명·코드·출고일·공급처…, js/lib/insp-flow.js WINDOW_SORTS).
//   기기마다 기억(localStorage). 예전 저장값 byLoc:true 는 로케이션순으로 읽는다.
const WIN_OPT_KEY = 'inspWinOpt';
const winOpt = (() => {
    try {
        const o = JSON.parse(localStorage.getItem(WIN_OPT_KEY) || '{}') || {};
        return { sortBy: windowSortOf(o.sortBy !== undefined ? o.sortBy : (o.byLoc ? 'loc' : '')), groupSource: o.groupSource !== false };
    } catch (e) { return { sortBy: '', groupSource: true }; }
})();
const saveWinOpt = () => { try { localStorage.setItem(WIN_OPT_KEY, JSON.stringify({ sortBy: winOpt.sortBy, groupSource: winOpt.groupSource })); } catch (e) { /* 무시 */ } };
let winTab = 'todo';      // 'todo' 피킹 전 | 'done' 피킹됨
let winShown = null;      // 지금 탭에 보이는 카드 키 — 다른 기기 변경으로 다시 그릴 때 이 목록은 유지(흐리게)
let packSrc = null;       // 패킹번호 → 제작|사입|혼합 (예전 리스트 보충용, 한 번 읽음 — 실패하면 다음에 열 때 다시)
let packSrcLoading = false;
let pickLockUntil = 0;    // [가져옴]을 누른 직후 잠깐 다음 누름을 무시(카드가 빠지며 아래 카드가 올라와 같이 눌리지 않게)

const pickedMap = () => (State.appState.inspPicked && typeof State.appState.inspPicked === 'object') ? State.appState.inspPicked : {};

/** 구분 칸이 없는 예전 항목에 패킹 목록(integrations/inspPacks)의 제작/사입을 붙인다 — 리스트 항목은 바꾸지 않고 화면용 사본만 */
async function loadPackSources() {
    if (packSrc || packSrcLoading || !currentList().some(it => it && !it.source && it.packNo)) return;
    packSrcLoading = true;
    renderListWindow();
    await fetchPackSources();
    packSrcLoading = false;
    renderListWindow();
}
/** integrations/inspPacks 에서 패킹번호 → 제작|사입|혼합 표를 읽어 packSrc 에 둔다(실패하면 null — 다음에 다시) */
async function fetchPackSources() {
    try {
        const snap = await getDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'integrations', 'inspPacks'));
        const obj = JSON.parse((snap.exists() && snap.data().packsJson) || '{}');
        const m = {};
        Object.keys(obj || {}).forEach(no => { const v = obj[no] && obj[no].src; if (v) m[no] = String(v); });
        packSrc = m;
    } catch (e) {
        packSrc = null;        // 다음에 창을 열 때 다시 시도
        console.warn('[샘플검수] 패킹 구분 읽기 실패 — 구분 표시 없이 보입니다');
    }
}

/** 제작 상품인가 — 리스트 줄의 구분(source), 없으면 패킹 목록의 패킹 단위 구분. '혼합' 패킹은 상품별로 알 수 없어 제외 */
async function isMadeItem(item) {
    if (!item) return false;
    if (item.source) return item.source === '제작';
    if (!item.packNo) return false;
    if (!packSrc) await fetchPackSources();
    return !!(packSrc && packSrc[item.packNo] === '제작');
}

/** 제작 상품 첫 입고 — '샘플 1개 챙겨주세요' 큰 안내(2026-12-03 사용자 요청). [확인]·Enter·Esc 로 닫힌다.
 *  이미 떠 있으면(연달아 저장) 지우지 않고 상품 이름을 한 줄 덧붙인다 — 앞 상품 샘플을 놓치지 않게(리뷰 12/03) */
function showKeepSampleNotice(productName) {
    const name = String(productName || '').trim();
    const open = document.getElementById('insp-keep-sample-notice');
    if (open) {
        const names = open.querySelector('.insp-keep-name');
        if (names && name) { const line = document.createElement('div'); line.textContent = name; names.appendChild(line); }
        return;
    }
    const prevFocus = document.activeElement;
    const box = document.createElement('div');
    box.id = 'insp-keep-sample-notice';
    box.className = 'fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/60';
    box.innerHTML = `<div class="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border-4 border-red-500 shadow-2xl p-6 text-center">
        <div class="text-5xl mb-2" aria-hidden="true">📦</div>
        <div class="text-sm font-bold text-red-600 dark:text-red-400 mb-1">제작 상품 · 첫 입고</div>
        <div class="insp-keep-name text-base font-bold text-gray-800 dark:text-gray-100 break-words mb-3"></div>
        <div class="text-2xl md:text-3xl font-extrabold text-red-600 dark:text-red-400 leading-snug mb-5">상품 1개 샘플로<br>챙겨주세요</div>
        <button type="button" class="insp-keep-ok w-full min-h-[52px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-lg font-bold">확인</button>
    </div>`;
    if (name) { const line = document.createElement('div'); line.textContent = name; box.querySelector('.insp-keep-name').appendChild(line); }
    const close = () => {
        box.remove();
        document.removeEventListener('keydown', onKey, true);
        // 닫은 뒤 입력하던 칸으로 커서를 돌려준다(그 칸이 아직 화면에 있을 때만)
        try { if (prevFocus && prevFocus !== document.body && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus({ preventScroll: true }); } catch (e) { /* 무시 */ }
    };
    const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
    box.querySelector('.insp-keep-ok').addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
    if (typeof navigator !== 'undefined') navigator.vibrate?.([80, 60, 80]);
    box.querySelector('.insp-keep-ok').focus({ preventScroll: true });
}
const withSource = (list) => list.map(it => (it && !it.source && it.packNo && packSrc && packSrc[it.packNo]) ? { ...it, source: packSrc[it.packNo] } : it);

/** 새창 카드 그리기.
 *  keep=true(실시간 구독으로 다시 그림): 지금 탭에 보이던 카드는 남기고(다른 탭으로 갈 것은 흐리게), 새로 이 탭에 들어올 것만 더한다. 스크롤 유지.
 *  keepScroll=true(내가 누름): 목록은 새로 정리하되 스크롤은 그대로. */
function renderListWindow({ keep = false, keepScroll = false } = {}) {
    const cards = document.getElementById('dynamic-insp-list-cards');
    if (!cards) return;
    const list = withSource(currentList());
    ensureSupNames(list);   // 공급처상품명 — 새 코드만 요청, 받으면 이 함수를 다시 부른다
    const picked = pickedMap();
    const inTab = (it) => (winTab === 'done') === isPicked(it, picked);
    let rows = windowOrder(list, picked, { sortBy: winOpt.sortBy, groupSource: winOpt.groupSource });
    if (!(keep && winShown)) winShown = new Set();
    rows.forEach(r => { if (inTab(r.item)) winShown.add(pickKey(r.item)); });
    rows = rows.filter(r => winShown.has(pickKey(r.item)));
    if (!keep) winShown = new Set(rows.filter(r => inTab(r.item)).map(r => pickKey(r.item)));
    const scroll = document.getElementById('dynamic-insp-list-scroll');
    const top = scroll ? scroll.scrollTop : 0;
    if (packSrcLoading) {
        cards.innerHTML = '<div class="py-10 text-center text-sm text-gray-500">제작/사입 구분을 불러오는 중…</div>';
        return;
    }
    const empty = !list.length ? '리스트가 비었습니다.'
        : winTab === 'todo' ? '남은 샘플이 없습니다 — 모두 가져왔습니다.' : '아직 가져온 샘플이 없습니다.';
    cards.innerHTML = rows.length
        ? rows.map(r => {
            const on = isPicked(r.item, picked);
            const html = todoCardHtml(r.item, r.idx, { showReserve: true, pickable: true, picked: on, supName: supNameOf(String(r.item.code || '').trim()) });
            return inTab(r.item) ? html : `<div class="opacity-40">${html}</div>`;
        }).join('')
        : `<div class="py-10 text-center text-sm text-gray-500">${escapeHtml(empty)}</div>`;
    if (scroll) scroll.scrollTop = (keep || keepScroll) ? top : 0;
    const doneBadge = document.getElementById('dyn-done-progress');
    if (doneBadge) doneBadge.textContent = progress(list).text;
    const pp = pickProgress(list, picked);
    const prog = document.getElementById('dyn-pick-progress');
    if (prog) prog.textContent = `피킹 ${pp.done}/${pp.total}`;
    // 켜짐 색은 토큰으로 직접(css/form-d.css 가 초록 채움 버튼을 테두리로 바꾼다)
    const paint = (b, on, pad) => { if (!b) return; b.style.cssText = on ? 'background-color:var(--c-ok-strong);border-color:var(--c-ok-strong);color:#fff;' : ''; b.className = `${pad} min-h-[40px] rounded-lg border text-sm font-bold ${on ? '' : 'bg-white border-gray-300 text-gray-700'}`; };
    const tTodo = document.getElementById('dyn-tab-todo'), tDone = document.getElementById('dyn-tab-done');
    if (tTodo) { tTodo.textContent = `피킹 전 ${pp.total - pp.done}`; paint(tTodo, winTab === 'todo', 'px-4'); tTodo.setAttribute('aria-pressed', winTab === 'todo' ? 'true' : 'false'); }
    if (tDone) { tDone.textContent = `피킹됨 ${pp.done}`; paint(tDone, winTab === 'done', 'px-4'); tDone.setAttribute('aria-pressed', winTab === 'done' ? 'true' : 'false'); }
    const b2 = document.getElementById('dyn-group-src');
    if (b2) { b2.textContent = winOpt.groupSource ? '✓ 제작 먼저' : '제작 먼저'; paint(b2, winOpt.groupSource, 'px-3'); b2.setAttribute('aria-pressed', winOpt.groupSource ? 'true' : 'false'); }
    const sel = document.getElementById('dyn-sort-by');
    if (sel && sel.value !== winOpt.sortBy) sel.value = winOpt.sortBy;
}

/** [가져옴] 누름 — 켜기/끄기. 화면은 먼저 바꾸고(그 카드는 바로 다른 탭으로), 저장이 실패하면 되돌린다. */
async function togglePicked(index) {
    const item = currentList()[index];
    if (!item) return;
    const k = pickKey(item);
    const map = { ...pickedMap() };
    const on = !map[k];
    const before = pickedMap()[k];
    if (on) map[k] = { at: new Date().toISOString(), by: State.appState.currentUser || '' };
    else delete map[k];
    State.appState.inspPicked = map;
    renderListWindow({ keepScroll: true });
    try {
        const ok = await updateDailyData({ inspPicked: { [k]: on ? map[k] : deleteField() } }, { requireOnline: true });
        if (ok === false) throw new Error('저장 안 됨');
    } catch (e) {
        const now = { ...pickedMap() };          // 그사이 다른 기기 체크가 들어왔을 수 있다 — 이 키만 되돌린다
        if (before) now[k] = before; else delete now[k];
        State.appState.inspPicked = now;
        renderListWindow({ keepScroll: true });
        showToast('가져옴 표시를 저장하지 못했습니다. 연결을 확인하고 다시 눌러 주세요.', true);
    }
}

/** 고른 줄의 칸 번호를 지금 리스트에 맞춘다. 개별 추가 줄이 패킹 카드로 바뀌어 출고일이 생겼으면 열쇠·출고일 칸도 따라간다.
 *  못 찾으면 -1(저장 때 막고 안내 — saveInspectionAndNext). */
const syncCurrentIndex = (list) => {
    if (!currentKey) return;   // -1 이 된 뒤에도 열쇠는 남겨 둔다 — 줄이 돌아오면(다른 기기 되돌림·구독 지연) 다시 찾는다
    const i = relocateIndex(list, currentTodoIndex, currentKey);
    currentTodoIndex = i;
    if (i === -1) return;
    const k = itemKey(list[i]);
    if (k.packingDate !== currentKey.packingDate) {
        const pd = document.getElementById('insp-packing-date');
        if (pd && !pd.value && editingLogIndex === -1) pd.value = k.packingDate;   // 새 검수 입력 중일 때만(수정 중 기록의 출고일은 그대로)
    }
    currentKey = k;
};

/** 지금 고른 대기 줄(없으면 null) — 전량검수 [전량검수로 전환]이 화면 글자 대신 이 값을 읽는다(js/total-inspection-logic.js, 2026-11-17). */
export const getCurrentInspItem = () => {
    const list = currentList();
    const i = currentKey ? relocateIndex(list, currentTodoIndex, currentKey) : currentTodoIndex;
    return i >= 0 && list[i] ? list[i] : null;
};

/** listOverride — 저장 직후 화면에만 쓰는 리스트(State 는 건드리지 않는다). 인자 없이 부르면(실시간 구독 등) State 로 돌아간다. */
export const renderTodoList = (listOverride) => {
    shownList = Array.isArray(listOverride) ? listOverride : null;
    const list = currentList();
    syncCurrentIndex(list);   // 패킹 카드가 끼어들거나 다른 기기에서 줄이 늘어도 고른 상품을 그대로 가리키게
    const todoArea = document.getElementById('insp-todo-list-area');
    const todoBody = document.getElementById('insp-todo-list-body');
    const placeholder = document.getElementById('insp-todo-empty-placeholder');
    updateTodoPanel();
    updateNavButtons();
    renderListWindow({ keep: true });   // 새창이 열려 있으면 피킹 체크·리스트 변화를 반영(실시간 구독이 이 함수를 부른다 — 리스트가 비어도)
    if (!todoArea || !todoBody) return;

    if (list.length > 0) {
        todoArea.classList.remove('hidden');
        if (placeholder) placeholder.classList.add('hidden');
    } else {
        todoArea.classList.add('hidden');
        if (placeholder) placeholder.classList.remove('hidden');
        todoBody.innerHTML = '';
        return;
    }

    // 카드 HTML 은 js/lib/insp-flow.js todoCardHtml(값은 전부 escape). 클릭은 위임으로 한 번만 붙인다
    todoBody.innerHTML = list.map((item, idx) => todoCardHtml(item, idx)).join('');
    bindCardDelegation(todoBody, (index) => selectTodoItem(index));
};

/** 대기 상품을 새 검수로 채운다(출고일·입고일·수량, 샘플 1, 메모·두께 비움). */
const fillNewInputs = (item) => {
    resetEditingState();

    const packingDateInput = document.getElementById('insp-packing-date');
    if (packingDateInput) packingDateInput.value = item.packingDate || '';

    const inboundDateInput = document.getElementById('insp-inbound-date');
    if (inboundDateInput) {
        inboundDateInput.value = item.inboundDate || getTodayDateString();
    }

    const qtyInput = document.getElementById('insp-inbound-qty');
    if (qtyInput) qtyInput.value = item.qty > 0 ? item.qty : '';

    const sampleQtyInput = document.getElementById('insp-sample-qty');
    if (sampleQtyInput) sampleQtyInput.value = '1';

    const notesInput = document.getElementById('insp-notes');
    if (notesInput) notesInput.value = '';

    const thickInput = document.getElementById('insp-check-thickness');
    if (thickInput) thickInput.value = '';
};

/** opts.silent — '선택됨' 토스트를 띄우지 않는다(저장 뒤 다음 상품으로 넘어갈 때 '저장됨 → 다음' 토스트와 겹치지 않게). */
export const selectTodoItem = async (index, opts = {}) => {
    if (saving) return;   // 저장 중에는 다른 상품으로 옮기지 않는다(저장이 끝나며 입력을 지운다)
    const item = currentList()[index];
    if (!item) return;
    const seq = ++selectSeq;

    currentTodoIndex = index;
    currentKey = itemKey(item);
    pendingSave = null;
    hideSaveError();
    clearMissingMarks();
    resetEditingState();   // 앞 상품의 수정 모드·선택값이 남지 않게(검색이 선택칸을 비운다)

    if (DOM.inspProductNameInput) DOM.inspProductNameInput.value = item.name;
    if (DOM.inspOptionDisplay) DOM.inspOptionDisplay.textContent = `옵션: ${item.option || '-'}`;
    if (DOM.inspCodeDisplay) DOM.inspCodeDisplay.textContent = `코드: ${item.code || '-'}`;
    showSupName(item.code);

    let supplierText = `공급처: ${item.supplierCode || item.supplierName || '-'}`;
    if (item.location) supplierText += ` / 📦 Loc: ${item.location}`;
    if (item.sampleLocation) supplierText += ` / 📌 샘플: ${item.sampleLocation}`;
    if (item.packingDate) supplierText += ` / 📅 출고: ${item.packingDate}`;

    if (DOM.inspSupplierDisplay) DOM.inspSupplierDisplay.textContent = supplierText;
    if (DOM.inspThicknessRef) DOM.inspThicknessRef.textContent = `기준: ${item.thickness || '-'}`;

    await searchProductHistory();
    if (seq !== selectSeq) return;   // 그사이 다른 상품을 골랐다

    if (item.status === '완료') {
        // 그 옵션의 기록을 못 찾으면 수정 모드로 들어가지 않고 새 검수로(다른 색상 기록을 덮어쓰지 않게)
        const loaded = await loadCompletedInspectionData(item, seq);
        if (seq !== selectSeq) return;
        if (!loaded) fillNewInputs(item);
    } else {
        fillNewInputs(item);
    }

    todoCollapsed = true;
    updateTodoPanel();
    syncInspSegments();
    // 휴대폰은 상품 정보 칸(#insp-info-card)부터, PC 는 그 칸이 숨어 있으니 이력 칸부터 보이게
    const infoCard = document.getElementById('insp-info-card');
    const report = (infoCard && infoCard.offsetParent !== null) ? infoCard : document.getElementById('insp-history-report');
    if (report) report.scrollIntoView({ block: 'start' });
    updateNavButtons();
    openedSnapshot = formSnapshot();
    if (!(opts && opts.silent)) showToast(`'${item.name}' 선택됨`);
};
window.selectInspectionTodoItem = selectTodoItem;

/** ◀ 이전 — 리스트 바로 앞 상품으로. 입력이 열었을 때와 다르면 먼저 묻는다. 완료 상품이면 수정 모드로 불러온다. */
export const goPrevInspectionItem = async () => {
    if (saving) return;
    const list = currentList();
    const target = currentTodoIndex >= 0 ? prevIndex(list, currentTodoIndex) : -1;
    if (target === -1) {
        showToast('이전 상품이 없습니다.');
        return;
    }
    const inputShown = !!(DOM.inspCurrentInputArea && !DOM.inspCurrentInputArea.classList.contains('hidden'));
    if (inputShown && formSnapshot() !== openedSnapshot) {
        const ok = await showConfirm('입력한 내용이 아직 저장되지 않았습니다.\n이전 상품으로 이동하면 지금 입력이 사라집니다.', { title: '이전 상품으로', okText: '이동', cancelText: '머무르기' });
        if (!ok) return;
    }
    await selectTodoItem(target);
};

/** 완료 상품의 기록을 수정 모드로 불러온다. 출고일+옵션(+코드)이 맞는 기록이 없으면 false(부르는 쪽이 새 검수로 채움). */
const loadCompletedInspectionData = async (item, seq = selectSeq) => {
    try {
        const docRef = doc(State.db, 'product_history', historyId(item.name));   // 저장과 같은 id(`/` → `-`)
        const docSnap = await getDoc(docRef);
        if (seq !== selectSeq) return false;   // 늦게 도착 — 지금 상품이 아니면 수정 모드를 켜지 않는다

        if (docSnap.exists()) {
            const data = docSnap.data();
            const logs = data.logs || [];

            const realIndex = findLogForItem(logs, item);

            if (realIndex !== -1) {
                const log = logs[realIndex];

                const qtyInput = document.getElementById('insp-inbound-qty');
                if (qtyInput) qtyInput.value = log.inboundQty || 0;

                const sampleQtyInput = document.getElementById('insp-sample-qty');
                if (sampleQtyInput) sampleQtyInput.value = log.sampleQty || 1;

                const notesInput = document.getElementById('insp-notes');
                if (notesInput) notesInput.value = log.note || '';

                const packingDateInput = document.getElementById('insp-packing-date');
                if (packingDateInput) packingDateInput.value = log.packingDate || log.inboundDate || '';

                const inboundDateInput = document.getElementById('insp-inbound-date');
                if (inboundDateInput) inboundDateInput.value = log.inboundDate || '';

                const cl = log.checklist || {};
                const setSelect = (id, val) => {
                    const el = document.getElementById(id);
                    if (el) el.value = val || (el.options && el.options.length > 0 ? el.options[0].value : '');
                };

                const thickEl = document.getElementById('insp-check-thickness');
                if (thickEl) thickEl.value = cl.thickness || '';

                setSelect('insp-check-fabric', cl.fabric);
                setSelect('insp-check-color', cl.color);
                setSelect('insp-check-distortion', cl.distortion);
                setSelect('insp-check-unraveling', cl.unraveling);
                setSelect('insp-check-finishing', cl.finishing);
                setSelect('insp-check-zipper', cl.zipper);
                setSelect('insp-check-button', cl.button);
                setSelect('insp-check-lining', cl.lining);
                setSelect('insp-check-pilling', cl.pilling);
                setSelect('insp-check-dye', cl.dye);
                const brushedSel = document.getElementById('insp-check-brushed');
                if (brushedSel) brushedSel.value = cl.brushed || '';
                editingHadBrushed = !!cl.brushed;   // 기모 칸이 생기기 전 기록이면 고칠 때 기모를 묻지 않는다
                syncInspSegments();

                setExistingPhoto(log);   // images(여러 장) 또는 image 한 장

                editingLogIndex = realIndex;
                editingIdentity = logIdentity(log);
                setSaveBtnLabel();
                showToast("이전 검수 기록을 불러왔습니다. 수정 가능합니다.");
                return true;
            }
        }
        showToast("이 옵션의 이전 검수 기록을 찾지 못했습니다. 새 검수로 입력합니다.", true);
        resetEditingState();
        return false;
    } catch (e) {
        console.error("Error loading completed item details:", e);
        showToast("이전 검수 기록을 불러오지 못했습니다. 새 검수로 입력합니다.", true);
        resetEditingState();
        return false;
    }
};

export const searchProductHistory = async () => {
    let searchTerm = DOM.inspProductNameInput ? DOM.inspProductNameInput.value.trim() : document.getElementById('insp-product-name').value.trim();
    if (!searchTerm) {
        showToast('상품명 또는 상품코드를 입력해주세요.', true);
        return;
    }

    const list = currentList();
    let matchedIndex = -1;

    if (currentTodoIndex >= 0 && list[currentTodoIndex] && list[currentTodoIndex].name === searchTerm) {
        matchedIndex = currentTodoIndex;
    } else {
        matchedIndex = list.findIndex(item =>
            (item.code && item.code.trim() === searchTerm) ||
            (item.name && item.name.trim() === searchTerm)
        );
    }

    // 리스트에 없으면 바로 열지 않고 그 글자로 개별 추가 창을 연다(2026-11-17 사용자 결정) — 지금 열린 상품·입력은 그대로 둔다
    if (matchedIndex === -1) {
        openManualAdd(searchTerm);
        return;
    }

    // 직접 검색으로 다른 상품을 열면 앞 상품의 수정 모드·저장 대기 기록을 버린다
    if (editingLogIndex !== -1) resetEditingState();
    // 다른 상품이면 앞 상품 사진을 비운다(스캔·직접 검색 길 — 목록에서 고를 때처럼). 같은 상품 재조회면 붙인 사진은 두고 읽는 중이던 것만 버린다
    if (matchedIndex !== currentTodoIndex) clearImageState();
    else bumpPhotoEpoch();   // 읽는 중이던 사진은 이 상품에 붙이지 않는다
    pendingSave = null;
    hideSaveError();
    clearMissingMarks();

    let targetProductName = searchTerm;

    if (matchedIndex > -1) {
        const matchedItem = list[matchedIndex];
        targetProductName = matchedItem.name;
        currentTodoIndex = matchedIndex;
        currentKey = itemKey(matchedItem);

        if(DOM.inspProductNameInput) DOM.inspProductNameInput.value = targetProductName;
        if (DOM.inspOptionDisplay) DOM.inspOptionDisplay.textContent = `옵션: ${matchedItem.option || '-'}`;
        if (DOM.inspCodeDisplay) DOM.inspCodeDisplay.textContent = `코드: ${matchedItem.code || '-'}`;
        showSupName(matchedItem.code);

        let supplierText = `공급처: ${matchedItem.supplierCode || matchedItem.supplierName || '-'}`;
        if (matchedItem.location) supplierText += ` / 📦 Loc: ${matchedItem.location}`;
        if (matchedItem.sampleLocation) supplierText += ` / 📌 샘플: ${matchedItem.sampleLocation}`;
        if (matchedItem.packingDate) supplierText += ` / 📅 출고: ${matchedItem.packingDate}`;

        if (DOM.inspSupplierDisplay) DOM.inspSupplierDisplay.textContent = supplierText;
        if (DOM.inspThicknessRef) DOM.inspThicknessRef.textContent = `기준: ${matchedItem.thickness || '-'}`;

        const packingDateInput = document.getElementById('insp-packing-date');
        if (packingDateInput) packingDateInput.value = matchedItem.packingDate || '';

        const inboundDateInput = document.getElementById('insp-inbound-date');
        if (inboundDateInput) inboundDateInput.value = matchedItem.inboundDate || getTodayDateString();

        const qtyInput = document.getElementById('insp-inbound-qty');
        if (matchedItem.status !== '완료' && qtyInput) {
             qtyInput.value = matchedItem.qty > 0 ? matchedItem.qty : '';
        }
    }   // 리스트에 없는 경우는 위에서 개별 추가 창으로 넘겼다

    if(DOM.inspHistoryReport) DOM.inspHistoryReport.classList.remove('hidden');
    if(DOM.inspCurrentInputArea) DOM.inspCurrentInputArea.classList.remove('hidden');
    if(DOM.inspAlertBox) DOM.inspAlertBox.classList.add('hidden');
    if(DOM.inspReportTitle) DOM.inspReportTitle.textContent = targetProductName;
    setReportLine('이력 불러오는 중…');
    const contentEl = document.getElementById('insp-modal-content');
    if (contentEl) contentEl.classList.remove('insp-search-open');   // 휴대폰: 상품을 열면 검색 줄을 접는다

    if (editingLogIndex === -1) {
        const selects = document.querySelectorAll('#insp-current-input-area select');
        selects.forEach(sel => sel.value = "");
        syncInspSegments();
    }
    updateNavButtons();
    openedSnapshot = formSnapshot();

    const seq = ++historySeq;
    try {
        const docRef = doc(State.db, 'product_history', historyId(targetProductName));   // 저장과 같은 id(`/` → `-`)
        const docSnap = await getDoc(docRef);
        if (seq !== historySeq) return;   // 그사이 다른 상품을 조회했다 — 이력 칸을 덮지 않는다

        if (docSnap.exists()) {
            const data = docSnap.data();
            if(DOM.inspReportCount) DOM.inspReportCount.textContent = data.totalInbound || 0;
            // 최근 검수일 = 당일(오늘)을 제외한 가장 최근 검수 날짜
            if (DOM.inspReportDate) {
                const todayStr = getTodayDateString();
                const logs = Array.isArray(data.logs) ? data.logs : [];
                const pastDates = logs
                    .map(l => String(l.date || l.inboundDate || '').slice(0, 10))
                    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== todayStr)
                    .sort();
                let lastDate = pastDates.length ? pastDates[pastDates.length - 1] : '';
                if (!lastDate && data.lastInspectionDate && String(data.lastInspectionDate).slice(0, 10) !== todayStr) {
                    lastDate = data.lastInspectionDate; // 로그가 없어도 과거 검수일이 있으면 사용
                }
                DOM.inspReportDate.textContent = lastDate || '-';
            }

            let specialIssues = [];

            if (data.logs && data.logs.length > 0) {
                specialIssues = data.logs
                    .filter(log => {
                        const hasDefects = log.status === '불량' || (log.defects && log.defects.length > 0);
                        const hasNote = log.note && log.note.trim() !== '';
                        return hasDefects || hasNote;
                    })
                    .map(log => {
                        const date = log.date || log.inboundDate || '날짜미상';
                        const defectStr = (log.defects && log.defects.length > 0) ? log.defects.join(', ') : '';
                        const noteStr = log.note ? `[메모: ${log.note}]` : '';
                        const content = [defectStr, noteStr].filter(Boolean).join(' ');
                        return `${date}: ${content}`;
                    });
            }
            else if (data.defectSummary && data.defectSummary.length > 0) {
                specialIssues = data.defectSummary;
            }

            setReportLine(
                `총 ${data.totalInbound || 0}회 · 최근 ${mmdd(DOM.inspReportDate ? DOM.inspReportDate.textContent : '')} · `
                + (specialIssues.length > 0 ? `특이사항 있음 ${specialIssues.length}건` : '특이사항 없음'),
                specialIssues.length > 0
            );

            if (specialIssues.length > 0) {
                // 예전 alert 대신 빨간 상자를 굵게 — 건수 + 최근 3건(textContent 로만 넣는다)
                if (DOM.inspAlertBox) {
                    DOM.inspAlertBox.classList.remove('hidden', 'border-red-200');
                    DOM.inspAlertBox.classList.add('border-2', 'border-red-500');
                }
                if (DOM.inspAlertMsg) {
                    const recentIssues = specialIssues.slice(-3).reverse();
                    DOM.inspAlertMsg.replaceChildren();
                    const countLine = document.createElement('div');
                    countLine.className = 'font-bold';
                    countLine.textContent = `특이사항(불량/메모) ${specialIssues.length}건 — 최근 ${recentIssues.length}건:`;
                    DOM.inspAlertMsg.appendChild(countLine);
                    recentIssues.forEach(issue => {
                        const line = document.createElement('div');
                        line.className = 'break-words';
                        line.textContent = `· ${issue}`;
                        DOM.inspAlertMsg.appendChild(line);
                    });
                }
            }

            const newBadge = document.getElementById('insp-new-product-badge');
            if (newBadge) newBadge.classList.add('hidden');

        } else {
            if(DOM.inspReportCount) DOM.inspReportCount.textContent = '0 (신규)';
            setReportLine('최초 입고 상품 · 이력 없음');

            const newBadge = document.getElementById('insp-new-product-badge');
            if (newBadge) newBadge.classList.remove('hidden');

            if (editingLogIndex === -1) showToast('신규 상품입니다. (최초 입고)');
        }
    } catch (e) {
        console.error("Error searching product history:", e);
        if (seq !== historySeq) return;
        setReportLine('이력을 불러오지 못했습니다', true);
        showToast("이력 조회 중 오류가 발생했습니다.", true);
    }
};

/** 빈 칸 표시 — 빨간 테두리, 첫 칸으로 스크롤(두께면 커서), 짧은 토스트. */
const markMissing = (missing) => {
    clearMissingMarks();
    const root = document.getElementById('inspection-manager-modal') || document;
    missing.forEach(key => {
        const field = root.querySelector(`[data-insp-field="${key}"]`);
        if (field) field.classList.add('insp-missing');
    });
    const first = missing[0];
    const firstField = root.querySelector(`[data-insp-field="${first}"]`);
    if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (first === 'thickness') {
        const thickInput = document.getElementById('insp-check-thickness');
        if (thickInput) {
            thickInput.focus({ preventScroll: true });
            // 두께는 선택 버튼이 아니라 segments 가 표시를 떼지 않는다 — 입력하면 뗀다
            thickInput.addEventListener('input', () => {
                const f = thickInput.closest('[data-insp-field]');
                if (f) f.classList.remove('insp-missing');
            }, { once: true });
        }
    }
    const firstLabel = FIELD_LABELS[first] || first;
    showToast(missing.length > 1 ? `${firstLabel} 외 ${missing.length - 1}개 미선택` : `${firstLabel} 미선택`, true);
};

export const saveInspectionAndNext = async () => {
    if (saving) return;
    if (isPhotoBusy()) {
        showToast('사진을 처리하는 중입니다. 잠시 뒤 저장해 주세요.', true);
        return;
    }
    const getVal = (id) => {
        const el = document.getElementById(id);
        return el ? el.value : '';
    };

    const rawName = (DOM.inspProductNameInput ? DOM.inspProductNameInput.value : getVal('insp-product-name')).trim();
    if (!rawName) {
        showToast('상품 조회를 먼저 진행해주세요.', true);
        return;
    }
    const productName = rawName.replace(/\//g, '-');

    // 기모 상품이면 '기모'도 검수 항목(이름을 고친 뒤 바로 저장해도 칸이 맞게 먼저 맞춘다)
    syncBrushedField(rawName);
    let keys = checkKeysFor(rawName);
    // 옛 기록(기모 칸 없이 저장됨)을 고칠 때 기모를 안 골랐으면 묻지도 저장하지도 않는다(검수이력 수정 창과 같게)
    if (editingLogIndex !== -1 && !editingHadBrushed && !getVal(`insp-check-${BRUSHED_KEY}`)) keys = CHECK_KEYS;
    const checklist = { thickness: getVal('insp-check-thickness') };
    keys.forEach(k => { checklist[k] = getVal(`insp-check-${k}`); });

    const missing = missingFields({ thickness: checklist.thickness, checklist, keys });
    if (missing.length > 0) {
        markMissing(missing);
        return;
    }
    clearMissingMarks();

    const inboundDate = getVal('insp-inbound-date') || getTodayDateString();
    const packingDate = getVal('insp-packing-date') || '-';
    const inboundQty = getVal('insp-inbound-qty');
    const sampleQty = getVal('insp-sample-qty') || 1;
    const note = getVal('insp-notes');

    // 고른 줄이 리스트 변화로 밀렸으면 열쇠로 다시 찾는다 — 못 찾으면 엉뚱한 줄을 완료로 찍지 않게 저장을 막는다
    let listGone = false;   // 수정 저장인데 줄이 없어짐 — 기록만 고치고 리스트는 건드리지 않는다
    if (currentTodoIndex >= 0 || currentKey) {
        const at = relocateIndex(currentList(), currentTodoIndex, currentKey);
        if (at === -1 && editingLogIndex !== -1) {
            // 수정 저장은 줄이 없어져도(리스트를 비움 등) 기록만 고친다 — 리스트 줄은 건드리지 않는다
            listGone = true;
        } else if (at === -1) {
            showToast('리스트가 바뀌어 이 상품 줄을 찾지 못했습니다. 리스트에서 다시 골라 주세요(입력은 남아 있습니다).', true);
            return;
        }
        currentTodoIndex = at;
        currentKey = itemKey(currentList()[at]);
    }
    let currentItem = null;
    if (currentTodoIndex >= 0 && currentList()[currentTodoIndex]) {
        currentItem = currentList()[currentTodoIndex];
    }

    const { defects: defectsFound, status } = judge(checklist);

    // 초기화하기 전에 잡아 둔다(예전에는 초기화 뒤에 보고 있어서 수정 저장 뒤에도 다음 상품으로 넘어갔다)
    const wasEditing = editingLogIndex !== -1;
    const editIdentity = wasEditing ? editingIdentity : '';

    // 저장 시도 한 번에 saveId·날짜·시각·검수자를 한 번만 정한다 — 실패 뒤 다시 저장해도 같은 saveId 라 두 번 쌓이지 않는다
    // (분 단위 logIdentity 는 옛 기록 수정 때만 쓴다)
    // 칸 번호 대신 줄 열쇠(상품명+옵션) — 리스트가 밀려 번호가 바뀌어도 다시 저장이 같은 saveId 를 쓰게
    const key = [productName, currentItem ? `${currentItem.name}|${currentItem.option}` : '', editIdentity].join('#');
    if (!pendingSave || pendingSave.key !== key) {
        pendingSave = {
            key,
            saveId: newSaveId(),
            date: getTodayDateString(),
            time: getCurrentTime(),
            inspector: State.appState.currentUser || 'Unknown'
        };
    }
    const today = pendingSave.date;
    const nowTime = pendingSave.time;

    const btn = document.getElementById('insp-save-next-btn');
    saving = true;
    setPhotoLocked(true);   // 저장 중에는 사진 고르기·빼기를 막는다(올리는 목록이 바뀌지 않게)
    hideSaveError();
    if (btn) { btn.disabled = true; btn.innerHTML = '<span>저장 중…</span>'; }
    updateNavButtons();

    try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            throw Object.assign(new Error('offline'), { code: 'unavailable' });
        }

        const pics = await resolvePhotosForSave();   // 고른 순서대로 주소들(새 사진은 장마다 한 번만 올림)

        const inspectionRecord = withPhotos({
            saveId: pendingSave.saveId,   // 새 저장 재시도 판정용(수정 저장이면 옛 기록의 값이 남는다 — upsertLog)
            date: today,
            time: nowTime,
            inspector: pendingSave.inspector,
            inboundDate: inboundDate,
            packingDate: packingDate,
            inboundQty: Number(inboundQty) || 0,
            sampleQty: Number(sampleQty) || 1,
            option: currentItem ? currentItem.option : '-',
            code: currentItem ? currentItem.code : '-',
            supplierName: currentItem ? currentItem.supplierName : '-',
            supplierCode: currentItem ? (currentItem.supplierCode || '') : '', // 패킹에서 만든 항목의 공급처 코드(실명 대신)
            location: currentItem ? currentItem.location : '-',
            // 개별 추가 줄이면 표시·유형(sample|request)을 남긴다 — 검수이력 '유형' 칸(js/ui-history-inspection.js · lib/insp-manual.js inspTypeLabel)
            ...(currentItem && currentItem.origin === 'manual' ? { origin: 'manual', kind: String(currentItem.kind || 'sample') } : {}),
            checklist,
            defects: defectsFound,
            note,
            status
        }, pics);   // image = 첫 장(없으면 null), 2장 이상일 때만 images

        const productRef = doc(State.db, 'product_history', productName);
        const dailyRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'daily_data', today);

        // 상품 이력 + 오늘 처리량 + 대기 리스트 완료 표시를 한 번에(하나만 반영되는 일이 없게). 선례 js/app-logic.js 업무 시작
        let outcome = null;
        await runTransaction(State.db, async (tx) => {
            const productSnap = await tx.get(productRef);
            const dailySnap = await tx.get(dailyRef);
            const productData = productSnap.exists() ? productSnap.data() : {};
            const logs = Array.isArray(productData.logs) ? productData.logs : [];

            // 대기 리스트 완료 표시를 먼저 정한다 — 서버 리스트에서 고른 줄을 열쇠로 다시 찾는다(화면 칸 번호는 힌트만).
            //   새 검수인데 못 찾으면 throw — 같은 트랜잭션이라 이력·처리량도 들어가지 않는다(엉뚱한 줄을 완료로 찍지 않게).
            //   수정 저장은 기록만 고치므로 줄이 없어도(리스트를 비운 뒤 등) 막지 않는다.
            const dailyData = dailySnap.exists() ? dailySnap.data() : {};
            const srvList = Array.isArray(dailyData.inspectionList) ? dailyData.inspectionList : [];
            const doneArgsTx = {
                index: currentTodoIndex,
                name: currentItem ? currentItem.name : rawName,
                option: currentItem ? currentItem.option : undefined,
                packingDate,
                sampleQty,
                inboundQty,
                editing: wasEditing
            };
            const done = listGone ? { list: [...srvList], changed: false, index: -1, missing: true }
                : currentKey ? applyDoneByKey(srvList, currentKey, doneArgsTx) : applyDoneToList(srvList, doneArgsTx);
            if (done.missing && !wasEditing) {
                throw Object.assign(new Error('리스트 줄을 찾지 못함'), { code: 'insp/item-missing' });
            }

            // 수정 저장은 identity 를 옛 값으로 지키므로(upsertLog), 응답만 못 받고 다시 저장해도 같은 기록을 찾는다(차이 0)
            const r = upsertLog(logs, inspectionRecord, { editIdentity: editIdentity || undefined, today });
            if (r.mode === 'missing') {
                throw Object.assign(new Error('기록이 바뀌었습니다. 다시 불러오세요'), { code: 'insp/edit-missing' });
            }
            // upsertLog 는 { ...옛, ...새 } 로 합쳐 옛 images 가 남는다 — 사진을 줄였으면(5장 → 1장 등) 사진 칸은 새 목록으로 덮는다
            if (r.mode === 'replace') r.logs[r.index] = withPhotos(r.logs[r.index], pics);

            if (r.mode === 'append') {
                const updates = {
                    lastInspectionDate: today,
                    totalInbound: uniqueInboundCount(r.logs),
                    logs: arrayUnion(inspectionRecord),
                    updatedAt: serverTimestamp()
                };
                if (currentItem) {
                    if (currentItem.code) updates.lastCode = currentItem.code;          // 빈 값(직접 입력 줄 등)으로 옛 코드를 덮지 않는다
                    if (currentItem.option) updates.lastOption = currentItem.option;
                    if (currentItem.supplierCode) updates.lastSupplierCode = currentItem.supplierCode; // 빈 값(개별 추가 줄 등)으로 옛 코드를 덮지 않는다
                    if (currentItem.supplierName) updates.lastSupplierName = currentItem.supplierName; // 빈 값으로 옛 값을 덮지 않는다
                }
                if (defectsFound.length > 0) {
                    updates.defectSummary = addDefectSummary(productData.defectSummary, today, defectsFound);
                }
                tx.set(productRef, updates, { merge: true });
            } else {
                tx.set(productRef, {
                    logs: r.logs,
                    defectSummary: defectSummaryOf(r.logs),
                    totalInbound: uniqueInboundCount(r.logs),
                    updatedAt: serverTimestamp()
                }, { merge: true });
            }

            const dailyUpdates = {};
            if (r.qtyDelta !== 0) dailyUpdates.taskQuantities = { [tName(TASK.sample)]: increment(r.qtyDelta) };   // 지금 이름 칸(업무 id 2단계)
            if (done.changed) dailyUpdates.inspectionList = done.list;
            if (Object.keys(dailyUpdates).length > 0) tx.set(dailyRef, dailyUpdates, { merge: true });

            // 이 상품(이력 문서) 첫 검수 기록인가 — 새 검수만(수정 저장 제외)
            outcome = { qtyDelta: r.qtyDelta, done, firstEver: !wasEditing && logs.every(l => l && l.saveId === inspectionRecord.saveId) };   // 응답 못 받고 다시 저장(같은 saveId)해도 첫 입고로 본다(리뷰 12/03)
        });

        // ── 여기부터는 저장이 끝난 뒤에만 ──
        pendingSave = null;
        // 제작 상품의 첫 입고면 샘플 1개를 챙기라고 크게 알린다(기다리지 않음 — 구분을 못 읽으면 조용히 넘어감)
        if (outcome.firstEver) {
            const itemForNotice = currentItem;
            isMadeItem(itemForNotice).then(made => { if (made) showKeepSampleNotice(itemForNotice ? itemForNotice.name : rawName); })
                .catch(() => { /* 안내만 — 저장에는 영향 없음 */ });
        }
        // 샘플검수 [패킹에서 만들기]의 '검수함' 표시가 5분 캐시 때문에 늦게 붙지 않게(js/inspection-packs.js 가 듣는다)
        document.dispatchEvent(new CustomEvent('product-history-changed'));
        hideSaveError();

        // 처리량·대기 리스트의 State 는 실시간 구독(js/app-sync.js)이 서버 값으로 바꾼다 — 여기서 더하면 이중으로 세고
        // 1분 자동저장(saveStateToFirestore)이 그 값을 확정할 수 있다. 화면만 저장 결과로 먼저 그린다(shownList).
        const afterList = outcome.done.changed ? outcome.done.list : currentList();

        // 지난 날짜 리스트 갱신(기다리지 않음)
        //   오늘 리스트와 같은 규칙(applyDoneToList — 상품명+옵션+출고일로 한 칸)으로 고친다. 메모리 캐시로 맞을 것 같은 날만 고르고,
        //   쓰기는 그 날 이력 문서를 runTransaction 으로 다시 읽어 그 칸만 고친다(캐시의 옛 리스트로 통째 덮지 않게, 2026-11-17).
        const doneArgs = {
            name: currentItem ? currentItem.name : rawName,
            option: currentItem ? currentItem.option : undefined,
            packingDate,
            sampleQty,
            inboundQty,
            editing: wasEditing
        };
        for (let i = 0; i < State.allHistoryData.length; i++) {
            const dayData = State.allHistoryData[i];
            if (!Array.isArray(dayData.inspectionList) || dayData.inspectionList.length === 0) continue;
            const res = applyDoneToList(dayData.inspectionList, doneArgs);
            if (!res.changed) continue;
            dayData.inspectionList = res.list;   // 화면 캐시는 먼저
            const pastDocRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'history', dayData.id);
            runTransaction(State.db, async (tx) => {
                const snap = await tx.get(pastDocRef);
                const srv = snap.exists() && Array.isArray(snap.data().inspectionList) ? snap.data().inspectionList : null;
                if (!srv) return;
                const r2 = applyDoneToList(srv, doneArgs);
                if (r2.changed) tx.update(pastDocRef, { inspectionList: r2.list });
            }).catch(e => console.error("과거 리스트 갱신 실패", e && e.code ? e.code : e));
        }

        if (!wasEditing) {
            todayInspectionList.unshift({
                productName,
                inboundDate: packingDate !== '-' ? packingDate : inboundDate,
                status,
                defects: defectsFound,
                note,
                time: nowTime
            });
        }
        renderTodayInspectionList();

        resetInspectionForm(true);
        resetEditingState();
        renderTodoList(outcome.done.changed ? afterList : undefined);

        const next = wasEditing ? -1 : nextPendingIndex(afterList, currentTodoIndex);
        if (wasEditing) {
            showToast('수정 저장됨');
        } else {
            if (typeof navigator !== 'undefined') navigator.vibrate?.(30);   // 지원하는 기기만(아이폰·PC 는 조용히 넘어감)
            showToast(next !== -1 ? `저장됨 → 다음: ${afterList[next].name}` : '저장됨 · 모두 검수 완료');
        }
        if (next !== -1) {
            selectTodoItem(next, { silent: true });
        } else {
            if (DOM.inspHistoryReport) DOM.inspHistoryReport.classList.add('hidden');
            if (DOM.inspCurrentInputArea) DOM.inspCurrentInputArea.classList.add('hidden');
            currentTodoIndex = -1;
            currentKey = null;
            todoCollapsed = false;
            updateTodoPanel();
        }
    } catch (e) {
        console.error("Error saving inspection:", e);
        const code = String((e && e.code) || '');
        showSaveError(saveErrorMessage(e), code.startsWith('storage/') || code === 'insp/photo-timeout');
        showToast("저장하지 못했습니다. 입력은 남아 있습니다.", true);
    } finally {
        saving = false;
        setPhotoLocked(false);
        if (btn) btn.disabled = false;
        setSaveBtnLabel();
        updateNavButtons();
    }
};

const resetInspectionForm = (clearProductName = false) => {
    const pNameInput = document.getElementById('insp-product-name');
    if (clearProductName && pNameInput) pNameInput.value = '';

    const qtyInput = document.getElementById('insp-inbound-qty');
    if (qtyInput) qtyInput.value = '';

    const sampleQtyInput = document.getElementById('insp-sample-qty');
    if (sampleQtyInput) sampleQtyInput.value = '1';

    const notesInput = document.getElementById('insp-notes');
    if (notesInput) notesInput.value = '';

    const thickInput = document.getElementById('insp-check-thickness');
    if (thickInput) thickInput.value = '';

    const packingDateInput = document.getElementById('insp-packing-date');
    if (packingDateInput) packingDateInput.value = '';

    const inboundDateInput = document.getElementById('insp-inbound-date');
    if (inboundDateInput) inboundDateInput.value = getTodayDateString();

    if (DOM.inspOptionDisplay) DOM.inspOptionDisplay.textContent = '옵션: -';
    if (DOM.inspCodeDisplay) DOM.inspCodeDisplay.textContent = '코드: -';
    if (DOM.inspSupplierDisplay) DOM.inspSupplierDisplay.textContent = '공급처: -';
    showSupName('');
    if (DOM.inspThicknessRef) DOM.inspThicknessRef.textContent = '기준: -';

    const selects = document.querySelectorAll('#insp-current-input-area select');
    selects.forEach(sel => sel.value = "");
    syncInspSegments();
    clearMissingMarks();
};

export const renderTodayInspectionList = () => {
    const body = document.getElementById('insp-today-list-body');
    const countEl = document.getElementById('insp-today-count');
    if (!body) return;
    if (countEl) countEl.textContent = todayInspectionList.length;

    if (todayInspectionList.length === 0) {
        body.innerHTML = '<div class="p-4 text-center text-gray-400 text-xs">아직 검수된 상품이 없습니다.</div>';
        return;
    }
    // 카드 HTML 은 js/lib/insp-flow.js doneCardHtml(값은 전부 escape)
    body.innerHTML = todayInspectionList.map(item => doneCardHtml(item)).join('');
};

/** 샘플검수 매니저 창 열기 — 업무 카드 [정밀검수 매니저 열기](listeners-main-board.js)와 휴대폰 퀵메뉴(js/quick-menu.js)가 같이 쓴다.
 *  휴대폰·터치 화면에서는 자동 초점을 주지 않는다(키보드가 올라와 창을 가림) */
export const openInspectionManager = () => {
    renderTodayInspectionList();
    if (DOM.inspectionManagerModal) DOM.inspectionManagerModal.classList.remove('hidden');
    if (!matchMedia('(max-width:768px), (pointer:coarse)').matches) {
        if (DOM.inspProductNameInput) DOM.inspProductNameInput.focus();
    }
};

export const clearTodayList = async () => {
    if (todayInspectionList.length === 0) {
        showToast("비울 완료 목록이 없습니다.");
        return;
    }
    const ok = await showConfirm("오늘 검수 완료 목록(이 화면)을 비우시겠습니까?\n(저장된 검수 기록은 지워지지 않습니다)", { title: '완료 목록 초기화', okText: '비우기', danger: true });
    if (!ok) return;
    todayInspectionList = [];
    renderTodayInspectionList();
};

export { toggleScanner, handleImageSelect, clearImageState, handleManualImageSelect, clearManualImageState } from './inspection-media.js?v=d7ebfff57836-38a2c859';
export { loadAllInspectionHistory, loadInspectionLogs, prepareEditInspectionLog, updateInspectionLog, deleteInspectionLog, deleteProductHistory, savePreInspectionNote } from './inspection-editor.js?v=d7ebfff57836-a6083ed1';
