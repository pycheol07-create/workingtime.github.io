// === js/return-scan.js — 교환반품 스캔(return-scan.html, 2026-12-14) ===
// 입고(js/return-intake.js)·불량(js/return-defect.js)을 한 화면에서 위 [입고]/[불량] 으로 골라 쓴다(사용자 요청 — 따로 하는 일이 아니라 순서 차이).
//   처음 정할 모드: 주소 ?mode= > 이 기기에 마지막으로 고른 것 > 입고(js/lib/return-scan.js modeFrom).
//   처음 고른 모드의 모듈만 불러오고, 다른 모드는 처음 고를 때 import() — 입고만 쓰는 사람은 불량 화면이 읽는 로케이션(ZONE_)을 읽지 않는다.
//     불러오기에 실패하면 그 칸에 '연결 필요 — 다시 누르세요'(같은 단추를 다시 누르면 다시 시도, 한 번만).
//     실패한 모듈 주소는 브라우저가 기억해 같은 탭에서는 또 실패하기 쉬워 — 두 번째 실패부터(처음 연 모드면 바로) '새로고침 필요' + [새로고침]
//     (가림막 위로 띄움). 입고가 작성 중이면 새로고침 전에 묻는다(확인 = 새로고침, 취소 = 그대로)(2026-12-14 리뷰).
//   바꿀 때: 지금 모드 leaveMode()(입고 = 카메라만 끔·인식은 계속 / 불량 = 수선 묻기 조용히 취소·카메라 끔) → 칸 바꾸기
//     → 주소는 history.replaceState 로 ?mode= 만 바꿈(?emu=1 같은 다른 값·#은 그대로, 기록이 쌓이지 않음) → 기기에 기억 → enterMode() → 탭 제목.
//   입고 칸 단추에 '작성 중'·'읽는 중' — 입고 모듈이 보내는 'return-scan:state' 이벤트(참거짓만, 송장·이름 없음).
//   박스번호는 입고·불량이 따로 기억한다(각 모듈 그대로). 권한·규칙은 두 화면과 같다(dash.defect · dash.defectEdit).
import { MODES, MODE_KEY, modeFrom, searchWithMode, pageTitle, intakeBadge, isMode, failKind, failText, reloadAsk } from './lib/return-scan.js?v=41468e3c3249-10bd1e9b';

const LOADERS = {
    intake: () => import('./return-intake.js?v=7dd74ed487d2-d82bdd2c'),
    defect: () => import('./return-defect.js?v=af48e7acc0ff-ea56cc7e'),
};
const $ = (id) => document.getElementById(id);
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 */ } };

const mods = {};       // 불러온 모듈
const loading = {};    // 불러오는 중인 약속
const fails = {};      // 모드별 불러오기 실패 횟수
let mode = '';
let firstMode = '';    // 이 화면을 열 때의 모드 — 이것이 실패하면 바로 새로고침 안내
let intakeState = {};  // 입고 칸이 알려 준 {dirty, busy, up}(참거짓만)

function load(m) {
    if (mods[m]) return Promise.resolve(mods[m]);
    if (!loading[m]) {
        loading[m] = LOADERS[m]().then((x) => { mods[m] = x; return x; })
            .catch((e) => { loading[m] = null; throw e; });
    }
    return loading[m];
}

function renderButtons() {
    document.querySelectorAll('#rs-mode [data-mode]').forEach((b) => {
        const on = b.dataset.mode === mode;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    MODES.forEach((m) => { const p = $(`rs-pane-${m}`); if (p) p.hidden = m !== mode; });
}
/** kind: '' 숨김 | 'retry' [다시 누르기] | 'reload' [새로고침](가림막 위로 띄움 — css .rs-fail.is-top) */
function setFail(m, kind) {
    const el = $(`rs-fail-${m}`);
    if (!el) return;
    el.hidden = !kind;
    if (!kind) return;
    const reload = kind === 'reload';
    const t = $(`rs-fail-text-${m}`); if (t) t.textContent = failText(m, kind);
    const r = $(`rs-retry-${m}`); if (r) r.hidden = reload;
    const n = $(`rs-reload-${m}`); if (n) n.hidden = !reload;
    el.classList.toggle('is-top', reload);
}
function reloadPage() {
    const ask = reloadAsk(intakeState);
    if (ask && !window.confirm(ask)) return;   // 취소 = 그대로(입고 칸에서 먼저 저장)
    if (ask) window.__appShellLeaveConfirmed = true;   // 방금 물었다 — 입고의 나가기 경고가 한 번 더 묻지 않게(app-shell-bridge leaveAlreadyConfirmed)
    location.reload();
}

async function setMode(m) {
    if (!isMode(m)) m = MODES[0];
    if (m === mode && mods[m]) return;   // 같은 모드(이미 불러옴) — 할 일 없음. 못 불러온 모드면 다시 시도
    const prev = mode;
    if (prev && prev !== m && mods[prev] && typeof mods[prev].leaveMode === 'function') {
        try { mods[prev].leaveMode(); } catch (e) { console.warn('[교환반품 스캔] 모드 나가기 실패:', e && e.message); }
    }
    mode = m;
    if (!firstMode) firstMode = m;
    renderButtons();
    MODES.forEach((x) => { if (x !== m) setFail(x, ''); });   // 다른 칸의 띄운 안내는 내린다(칸이 숨으면 안 보여야 함)
    try { history.replaceState(history.state, '', searchWithMode(location.search, m) + location.hash); } catch (_) { /* 주소 못 바꿈 — 화면은 그대로 */ }
    lsSet(MODE_KEY, m);   // 옛 주소에서 넘어온 mode 도 기억(다음에 그 모드로)
    document.title = pageTitle(m);
    // 주소·기억을 먼저 바꾼 뒤 — 새로고침하면 이 모드로 다시 열린다
    if (fails[m] && failKind(fails[m], m === firstMode) === 'reload') { setFail(m, 'reload'); return; }   // 같은 탭에서 다시 불러도 소용없음
    setFail(m, '');
    try {
        const mod = await load(m);
        delete fails[m];
        if (mode !== m) return;   // 불러오는 사이 다른 모드로 바뀜
        if (typeof mod.enterMode === 'function') mod.enterMode();
    } catch (e) {
        console.warn('[교환반품 스캔] 화면 불러오기 실패:', e && e.message);
        fails[m] = (fails[m] || 0) + 1;
        if (mode === m) setFail(m, failKind(fails[m], m === firstMode));
    }
}

$('rs-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) setMode(b.dataset.mode);
});
MODES.forEach((m) => {
    const r = $(`rs-retry-${m}`);
    if (r) r.addEventListener('click', () => { if (mode === m) setMode(m); });
    const n = $(`rs-reload-${m}`);
    if (n) n.addEventListener('click', reloadPage);
});
window.addEventListener('return-scan:state', (e) => {
    const d = (e && e.detail) || {};
    intakeState = { dirty: !!d.dirty, busy: !!d.busy, up: !!d.up };
    const el = $('rs-intake-state');
    if (!el) return;
    const t = intakeBadge(e && e.detail);
    el.textContent = t;
    el.hidden = !t;
});

setMode(modeFrom(location.search, lsGet(MODE_KEY)));
