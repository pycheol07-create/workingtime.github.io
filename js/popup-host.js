// === js/popup-host.js ===
// 대시보드 밖 화면에서 대시보드 창을 바로 연다(2026-12-02 사용자 결정) — 공통 셸(js/app-shell.js)이 localOpenPlan 'host' 일 때 늦게 불러 openHosted(값)을 부른다.
//   refill(채우기표)·locrec(변경추천표): 그 화면이 이미 띄운 Firebase(기본 앱)의 db·auth 로 대시보드와 같은 모듈(js/refill-dash.js·js/locrec-dash.js)을 연다.
//     로케이션관리(#refill-card·#locrec-card 가 있는 화면)는 그 카드의 창(window.openRefillTable·openLocRecTable) — 창·구독이 두 벌 생기지 않게.
//     채우기는 창을 닫으면 구독을 끊는다(stopOnClose — 변경 추천은 원래 닫을 때 끊는다).
//   leave(내 연차·근태관리): 창 안 화면 popup/leave.html(js/popup-page.js)을 iframe 으로 띄운다 — 근태 저장은 그 화면이 대시보드와 같은 코드로 한다.
//     iframe 은 사용자 정의 태그(app-popup-frame) + 섀도 DOM 안에 둔다. 창 안 화면이 준비되면 'popup:ready', 닫히면 'popup:closed' 를 보낸다(같은 출처만 받는다).
// 돌려주는 값: false = 여기서 못 염(셸이 지금처럼 대시보드로 이동한다), true = 열었거나 안내함.
// ⚠️ 봇 안전: role="dialog"·data-act·봇이 읽는 id 를 쓰지 않는다(업무마감봇·업무예상알림 선택자). 봇·창 안에서는 셸이 이 모듈을 부르지 않는다.
// ⚠️ Firebase 를 새로 만들지 않는다(그 화면 것만). 🧪 ?emu=1 인데 에뮬레이터 띠가 없으면 운영으로 붙었을 수 있다 — 쓰지 않고 이동시킨다(js/app-shell-noti.js pageDb 와 같은 규칙).
// ⚠️ 직원 이름은 메모리에만 둔다(로그·저장소에 남기지 않는다).
import { getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { emulatorEnabled } from './firebase-emulator.js?v=071adc2867a0-c60c17d2';
import { currentPerm, denyNotice } from './feature-gate.js?v=d9bfa6fef4f4-cda21766';
import { can } from './lib/perm.js?v=2c45bf0f12dc-7ac181cd';
import { memberNameFor } from './app-shell-data.js?v=b381a6592005-3d82b2ee';
import { showToast } from './utils.js?v=65bb3512764f-e315797c';

const BASE = new URL('../', import.meta.url).href;      // 앱 폴더(js/ 의 부모)
const LEAVE_PAGE = 'popup/leave.html';
const READY_WAIT = 15000;     // 창 안 화면이 이만큼 안에 준비되지 않으면 대시보드로 이동한다
const NOTICE_ID = 'popup-host-notice';

// ── 안내 ── 토스트 칸(#toast-container)이 있는 화면은 그 토스트로, 없으면 아래쪽 작은 띠(role=status)로
let noticeTimer = null;
function notice(msg, isError = false) {
    const text = String(msg == null ? '' : msg);
    if (!text) return;
    if (document.getElementById('toast-container')) { showToast(text, isError); return; }
    let el = document.getElementById(NOTICE_ID);
    if (!el) {
        el = document.createElement('div');
        el.id = NOTICE_ID;
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        el.style.cssText = `position:fixed; left:50%; bottom:24px; transform:translateX(-50%); z-index:2147483580;
            max-width:min(92vw,520px); padding:10px 16px; border-radius:12px; color:#fff; white-space:pre-line;
            font:600 13px/1.5 'SUIT','Noto Sans KR','Malgun Gothic',sans-serif; text-align:center;
            box-shadow:0 6px 20px rgba(0,0,0,.18); pointer-events:none;`;
        document.body.appendChild(el);
    }
    el.style.background = isError ? '#A0525C' : '#23272E';
    el.textContent = text;
    el.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { el.style.display = 'none'; }, isError ? 8000 : 4000);
}

// ── 그 화면의 Firebase ── 없으면 null(여기서 만들지 않는다)
function pageFirebase() {
    if (!getApps().some(a => a.name === '[DEFAULT]')) return null;
    if (emulatorEnabled() && !document.getElementById('emulator-banner')) return null;
    const app = getApp();
    return { db: getFirestore(app), auth: getAuth(app) };
}

// 직원 이름(완료 체크에 남는 이름) — 셸 컨텍스트에 있으면 그것, 없으면 mainConfig 를 한 번 읽어 찾는다(같은 로그인 동안 기억)
let nameCache = { uid: null, name: null };
async function memberNameOf(fb) {
    const u = fb.auth.currentUser;
    if (!u) return null;
    const ctx = window.__appShellCtx;
    if (ctx && ctx.signedIn && typeof ctx.memberName === 'string' && ctx.memberName && (!ctx.uid || ctx.uid === u.uid)) return ctx.memberName;
    if (nameCache.uid === u.uid) return nameCache.name;
    let name = null;
    try {
        const snap = await getDoc(doc(fb.db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig'));
        name = memberNameFor(snap.exists() ? (snap.data() || {}).memberEmails : null, u.email);
    } catch (e) {
        console.warn('[popup-host] 직원 이름을 찾지 못했습니다(이름 없음으로 남깁니다):', e && e.code);
    }
    nameCache = { uid: u.uid, name };
    return name;
}

// ── 채우기표·변경추천표 ──
async function openTable(what) {
    const isRefill = what === 'refill';
    const feat = isRefill ? 'location.refill' : 'location.locrec';
    // 로케이션관리 — 그 화면 카드가 만든 창(카드는 권한이 있을 때만 시작한다). 아직 없으면 대시보드로
    if (document.getElementById(isRefill ? 'refill-card' : 'locrec-card')) {
        const fn = isRefill ? window.openRefillTable : window.openLocRecTable;
        if (typeof fn !== 'function') return false;
        fn();
        return true;
    }
    const perm = currentPerm();
    if (!perm) return false;                        // 권한 판정이 없는 화면 — 대시보드가 판정한다
    if (!can(perm, feat)) { denyNotice(feat); return true; }
    const fb = pageFirebase();
    if (!fb || !fb.auth.currentUser) return false;
    const name = await memberNameOf(fb);
    const m = await import(isRefill ? './refill-dash.js' : './locrec-dash.js');
    m.configureDash({
        getDb: () => fb.db, getAuth: () => fb.auth, getPerm: () => currentPerm(),
        getMemberName: () => name, toast: notice,
        ...(isRefill ? { stopOnClose: true } : {})
    });
    if (isRefill) await m.openRefillFromDash({ quick: true });
    else await m.openLocRecFromDash({ quick: true });
    return true;
}

// ── 내 연차·근태관리(iframe) ──
const FRAME_CSS = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147482000; display: block; }
.load { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
        background: rgba(30,40,60,.45); color: #fff; font: 600 14px/1.5 'SUIT','Noto Sans KR','Malgun Gothic',sans-serif; cursor: default; }
.load span { padding: 10px 18px; border-radius: 999px; background: rgba(35,39,46,.85); }
iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: transparent; color-scheme: normal; opacity: 0; }
.ready iframe { opacity: 1; }
.ready .load { display: none; }
`;
let frame = null;   // { host, wrap, iframe, prevFocus, timer, done(ok) }

function frameUrl() {
    const u = new URL(LEAVE_PAGE, BASE);
    if (emulatorEnabled()) u.searchParams.set('emu', '1');   // 🧪 시험 탭이면 창 안 화면도 에뮬레이터로
    return u.href;
}

function onFrameMessage(e) {
    if (!frame || e.origin !== location.origin || e.source !== frame.iframe.contentWindow) return;
    const d = e.data && typeof e.data === 'object' ? e.data : {};
    if (d.type === 'popup:ready') {
        frame.wrap.classList.add('ready');
        clearTimeout(frame.timer);
        try { frame.iframe.focus(); if (frame.iframe.contentWindow) frame.iframe.contentWindow.focus(); } catch (err) { /* 무시 */ }
        frame.done(true);
    } else if (d.type === 'popup:closed') {
        closeFrame(d);
    }
}

function onFrameKey(e) {
    if (!frame || !(e.key === 'Escape' || e.key === 'Esc')) return;
    // 창 안 화면에 초점이 없을 때(불러오는 중·바깥을 누른 뒤) 받은 Esc — 창을 닫는다. 아래 화면의 Esc 처리로 넘기지 않는다
    e.preventDefault();
    e.stopImmediatePropagation();
    closeFrame({});
}

function onCtx() {
    const c = window.__appShellCtx;
    if (frame && c && c.signedIn === false) closeFrame({});   // 로그아웃 — 창 안 화면도 뗀다
}

/** 창을 뗀다. d = 창 안 화면이 보낸 'popup:closed' 내용({ reason?, toasts?: [{msg, err}] }) */
function closeFrame(d) {
    if (!frame) return;
    const f = frame;
    frame = null;
    clearTimeout(f.timer);
    window.removeEventListener('message', onFrameMessage);
    window.removeEventListener('keydown', onFrameKey, true);
    window.removeEventListener('appshell:context', onCtx);
    f.host.remove();
    const p = f.prevFocus;
    if (p && p.isConnected && typeof p.focus === 'function') { try { p.focus({ preventScroll: true }); } catch (err) { /* 무시 */ } }
    const reason = d && d.reason;
    if (reason === 'denied') denyNotice('dash.leave');
    else if (reason === 'unregistered') notice('앱에 등록된 사용자가 아니거나 퇴사 처리된 계정입니다. 관리자에게 문의하세요.', true);
    // 창 안에서 띄운 안내(저장 완료·자동 종료 등)는 창이 닫히면 안 보이므로 이 화면에서 다시 보여 준다(창 안이 최신 2개를 오래된 → 최신 순으로 보낸다)
    const toasts = Array.isArray(d && d.toasts) ? d.toasts.filter(t => t && typeof t.msg === 'string' && t.msg).slice(-2) : [];
    toasts.forEach(t => notice(t.msg.slice(0, 300), !!t.err));
    // 준비 전에 닫혔다 — 오류·로그인 없음·이유 없음(시간 초과)이면 대시보드로 이동하게, 권한·취소는 안내로 끝
    f.done(!!reason && reason !== 'error' && reason !== 'signedOut');
}

function openLeaveFrame() {
    const perm = currentPerm();
    if (perm && !can(perm, 'dash.leave')) { denyNotice('dash.leave'); return Promise.resolve(true); }
    if (frame) { try { frame.iframe.focus(); } catch (e) { /* 무시 */ } return Promise.resolve(true); }
    return new Promise(resolve => {
        let settled = false;
        const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
        const host = document.createElement('app-popup-frame');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = `<style>${FRAME_CSS}</style><div class="wrap"><div class="load"><span>내 연차·근태관리 불러오는 중…</span></div>`
            + `<iframe title="내 연차·근태관리"></iframe></div>`;
        const wrap = root.querySelector('.wrap');
        const iframe = root.querySelector('iframe');
        root.querySelector('.load').addEventListener('click', () => closeFrame({ reason: 'cancel' }));   // 불러오는 중 바깥 누르기 = 그만
        let prevFocus = document.activeElement;
        while (prevFocus && prevFocus.shadowRoot && prevFocus.shadowRoot.activeElement) prevFocus = prevFocus.shadowRoot.activeElement;
        frame = { host, wrap, iframe, prevFocus, done, timer: null };
        frame.timer = setTimeout(() => {
            if (!frame || frame.host !== host) return;
            console.warn('[popup-host] 연차 창이 제때 준비되지 않아 대시보드로 이동합니다.');
            closeFrame({});
        }, READY_WAIT);
        window.addEventListener('message', onFrameMessage);
        window.addEventListener('keydown', onFrameKey, true);
        window.addEventListener('appshell:context', onCtx);
        iframe.src = frameUrl();
        document.body.appendChild(host);
    });
}

/** 셸이 부른다. what = 'refill' | 'locrec' | 'leave'. false = 대시보드로 이동해 주세요 */
export async function openHosted(what) {
    if (what === 'refill' || what === 'locrec') return openTable(what);
    if (what === 'leave') return openLeaveFrame();
    return false;
}
