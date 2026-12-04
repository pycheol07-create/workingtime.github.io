// === js/popup-page.js ===
// 창 안 화면(popup/leave.html) — 대시보드 밖 화면에서 '내 연차·근태관리'를 이동 없이 연다(2026-12-02 사용자 결정, js/popup-host.js 가 iframe 으로 띄운다).
//   대시보드와 같은 코드로 연다·저장한다: 연차 창 조각(components/modals-form-attendance.html 의 #leave-type-modal) + js/listeners-form-attendance.js
//   + js/ui-modals.js renderLeaveTypeModalOptions. 근태 저장 경로·알림(notifyLeaveScheduleChanged)은 그 파일들 그대로 — 여기서 새로 쓰지 않는다.
// 순서: Firebase(이 창 것) → 로그인 확인 → mainConfig(loadAppConfig) → 사용자 판정(js/lib/who-am-i.js, 대시보드와 같은 규칙)
//   → 기능 권한 dash.leave 없으면 닫기 → 근태 일정(loadLeaveSchedule + 구독) → 오늘 daily_data 1건·내 오늘 업무 기록 1회
//     (외출·조퇴 등록 때 중복 확인·진행 중 업무 끝내기 — forceEndMemberWork — 에 필요) → 조각 넣기 → 리스너 → 대시보드와 같은 순서로 연다.
//   창이 닫히면(닫기·X·Esc·바깥 누르기·외출 저장) 부모에 'popup:closed'(같은 출처로만) — 창 안에서 띄운 안내 문구를 같이 넘겨 부모가 다시 보여 준다.
// ⚠️ 이 화면은 app.js·app-shell.js·page-gate.js 를 싣지 않는다(업무판·셸·구독이 두 벌 돌지 않게). 잠금 맞추기도 끈다(app-sync.js disableLockReconcile).
// ⚠️ dom-elements.js 는 불러올 때 요소를 찾는다 — 그것을 쓰는 모듈(listeners-form-attendance.js 등)은 조각을 넣은 뒤에 불러온다.
// ⚠️ 이름·이메일·근태 내용을 로그로 남기지 않는다.
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { initializeFirebase, loadAppConfig, loadLeaveSchedule } from './config.js?v=f37aaf429f84-7da08469';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { whoAmI } from './lib/who-am-i.js?v=bf711220a43d-3b3f1fea';
import { resolve as resolvePerm, can } from './lib/perm.js?v=2c45bf0f12dc-7ac181cd';
import { subscribeLeaveSchedule } from './leave-schedule-sync.js?v=152edbc1d09a-ab7817f6';
import { getTodayDateString } from './utils.js?v=65bb3512764f-e315797c';

const KIND = (document.body && document.body.dataset.popup) || '';
const IN_FRAME = (() => { try { return window.parent !== window; } catch (e) { return true; } })();
const FRAGMENT = new URL('../components/modals-form-attendance.html', import.meta.url).href;
const MODAL_ID = 'leave-type-modal';

let closedSent = false;
/** 부모에 알린다(같은 출처만). 창 밖에서 직접 연 경우 닫히면 대시보드로 간다 */
function sendClosed(reason) {
    if (closedSent) return;
    closedSent = true;
    // showToast 는 새 안내를 맨 앞에 넣는다(utils.js prepend) — 최신 2개를 고르고, 최신이 성공이면 그 전 오류(이미 고친 것)는 뺀다. 보낼 때는 오래된 → 최신 순
    let toasts = [...document.querySelectorAll('#toast-container > *')]
        .filter(t => !t.dataset.closing)
        .map(t => ({ msg: String(t.dataset.msg || t.textContent || '').trim(), err: t.dataset.err === '1' }))
        .filter(t => t.msg);
    if (toasts.length && !toasts[0].err) toasts = toasts.filter(t => !t.err);
    toasts = toasts.slice(0, 2).reverse();
    if (IN_FRAME) {
        try { window.parent.postMessage({ type: 'popup:closed', ...(reason ? { reason } : {}), toasts }, location.origin); } catch (e) { /* 무시 */ }
    } else {
        location.replace(new URL('../index.html', import.meta.url).href);
    }
}
function sendReady() {
    if (IN_FRAME) { try { window.parent.postMessage({ type: 'popup:ready' }, location.origin); } catch (e) { /* 무시 */ } }
}

/** 오늘 daily_data 의 당일 근태(외출·조퇴·지각)와 내 오늘 업무 기록을 한 번 읽는다 — 못 읽어도 창은 연다(서버 트랜잭션이 다시 확인한다) */
async function loadToday(name) {
    const today = getTodayDateString();
    const base = ['artifacts', 'team-work-logger-v2', 'daily_data', today];
    try {
        const snap = await getDoc(doc(State.db, ...base));
        const d = snap.exists() ? (snap.data() || {}) : {};
        State.appState.dailyOnLeaveMembers = Array.isArray(d.onLeaveMembers) ? d.onLeaveMembers : [];
    } catch (e) {
        console.warn('[popup] 오늘 근태를 읽지 못했습니다:', e && e.code);
    }
    try {
        const qs = await getDocs(query(collection(State.db, ...base, 'workRecords'), where('member', '==', name)));
        const list = [];
        qs.forEach(s => { const r = s.data() || {}; list.push({ ...r, id: r.id || s.id }); });
        State.appState.workRecords = list;
    } catch (e) {
        console.warn('[popup] 내 오늘 업무 기록을 읽지 못했습니다(외출·조퇴 때 진행 중 업무를 끝내지 못할 수 있음):', e && e.code);
    }
}

/** 연차 창 조각만 넣는다(같은 파일의 다른 창은 넣지 않는다) */
async function mountFragment() {
    const res = await fetch(FRAGMENT);
    if (!res.ok) throw new Error('조각 HTTP ' + res.status);
    const tpl = document.createElement('template');
    tpl.innerHTML = await res.text();
    const modal = tpl.content.getElementById(MODAL_ID);
    if (!modal) throw new Error('연차 창 조각 없음');
    document.getElementById('modals-container-form-attendance').appendChild(modal);
    return document.getElementById(MODAL_ID);
}

async function openLeave(name) {
    const modal = await mountFragment();
    // 이 창에서는 진행 중 업무의 잠금 전체를 맞추지 않는다(내 기록만 읽었다 — app-sync.js 머리말)
    (await import('./app-sync.js?v=22e3e897b983-2b6d8a03')).disableLockReconcile();
    const { setupFormAttendanceListeners } = await import('./listeners-form-attendance.js?v=566778eae695-36cbd1f9');
    const { renderLeaveTypeModalOptions } = await import('./ui-modals.js?v=7cee1aac595c-57f42e5c');
    setupFormAttendanceListeners();

    // 닫기 — X·[닫기](.modal-close-btn, 대시보드는 listeners-modals.js 공통 닫기)·바깥 누르기. Esc 는 js/modal-esc.js 가 [닫기]를 누른다
    modal.querySelectorAll('.modal-close-btn, .modal-cancel-btn').forEach(btn => btn.addEventListener('click', () => modal.classList.add('hidden')));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
    // 저장 중([확인] 비활성)에 닫혀도 iframe 을 떼지 않는다 — 외출 저장 뒤 진행 중 업무 끝내기(forceEndMemberWork)가 끊기지 않게(리뷰 12/02).
    // 저장이 끝나 버튼이 풀린 뒤에 알린다(최대 60초).
    const saveBtn = document.getElementById('confirm-leave-btn');
    const closeWhenIdle = (tries = 0) => {
        if (!modal.classList.contains('hidden')) return;          // 그 사이 다시 열렸다
        if (saveBtn && saveBtn.disabled && tries < 600) { setTimeout(() => closeWhenIdle(tries + 1), 100); return; }
        sendClosed();
    };
    new MutationObserver(() => { if (modal.classList.contains('hidden')) closeWhenIdle(); })
        .observe(modal, { attributes: true, attributeFilter: ['class'] });

    // 대시보드 [내 연차관리] 버튼과 같은 순서(js/listeners-main.js openMyLeave)
    State.context.memberToSetLeave = name;
    const span = document.getElementById('leave-member-name');
    if (span) span.textContent = name;
    renderLeaveTypeModalOptions(State.LEAVE_TYPES, 'status');
    modal.classList.remove('hidden');
    sendReady();
}

async function start(user) {
    State.setAppConfig(await loadAppConfig(State.db));
    const me = whoAmI(State.appConfig, user.email);
    if (!me.name || me.resigned) { sendClosed('unregistered'); return; }
    const perm = resolvePerm(State.appConfig, me.email, { role: me.role });
    if (!can(perm, 'dash.leave')) { sendClosed('denied'); return; }
    State.appState.currentUser = me.name;
    State.appState.currentUserRole = me.role;
    State.appState.perm = perm;
    State.setPersistentLeaveSchedule(await loadLeaveSchedule(State.db));
    subscribeLeaveSchedule();
    await loadToday(me.name);
    await openLeave(me.name);
}

function main() {
    if (KIND !== 'leave') { sendClosed('error'); return; }
    const fb = initializeFirebase();
    if (!fb || !fb.db || !fb.auth) { sendClosed('error'); return; }
    State.setDb(fb.db);
    State.setAuth(fb.auth);
    let started = false;
    onAuthStateChanged(fb.auth, (user) => {
        if (!user) { sendClosed(started ? undefined : 'signedOut'); return; }   // 로그아웃(다른 탭 포함) — 창을 닫는다
        if (started) return;
        started = true;
        start(user).catch(e => {
            console.error('[popup] 연차 창을 열지 못했습니다:', e && (e.code || e.message));
            sendClosed('error');
        });
    });
}

main();
