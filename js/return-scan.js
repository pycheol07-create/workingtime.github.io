// === js/return-scan.js — 교환반품 스캔(return-scan.html, 2026-12-14 · 2026-12-21 입고·불량 합침) ===
// 2026-12-21 사용자 결정으로 [불량] 칸을 없앴다 — 입고(js/return-intake.js)에서 상품을 고르면 바로 정상/불량 사유를 고른다(js/return-reason.js).
//   여기는 입고 모듈 불러오기와 실패 안내만 한다. 주소 ?mode=defect·기기에 남은 'defect' 도 입고로 연다(js/lib/return-scan.js modeFrom).
//     불러오기에 실패하면 '새로고침 필요' + [새로고침](가림막 위로 띄움 — 처음 연 화면이라 같은 탭에서 다시 불러도 소용없음, failKind).
//     입고가 작성 중이면 새로고침 전에 묻는다(확인 = 새로고침, 취소 = 그대로)(2026-12-14 리뷰).
//   주소는 history.replaceState 로 ?mode=intake 로 맞춘다(?emu=1 같은 다른 값·#은 그대로, 기록이 쌓이지 않음).
//   입고 모듈이 보내는 'return-scan:state' 이벤트(참거짓만, 송장·이름 없음)로 작성 중인지 안다. 권한·규칙은 dash.defect · dash.defectEdit.
import { MODES, MODE_KEY, modeFrom, searchWithMode, pageTitle, failKind, failText, reloadAsk } from './lib/return-scan.js?v=abd3d51ee402-6081e2c0';

const $ = (id) => document.getElementById(id);
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 */ } };

const mode = modeFrom(location.search, lsGet(MODE_KEY));   // 지금은 늘 'intake'
let mod = null;
let fails = 0;
let intakeState = {};  // 입고 칸이 알려 준 {dirty, busy, up}(참거짓만)

/** kind: '' 숨김 | 'retry' [다시 누르기] | 'reload' [새로고침](가림막 위로 띄움 — css .rs-fail.is-top) */
function setFail(kind) {
    const el = $(`rs-fail-${mode}`);
    if (!el) return;
    el.hidden = !kind;
    if (!kind) return;
    const reload = kind === 'reload';
    const t = $(`rs-fail-text-${mode}`); if (t) t.textContent = failText(mode, kind);
    const r = $(`rs-retry-${mode}`); if (r) r.hidden = reload;
    const n = $(`rs-reload-${mode}`); if (n) n.hidden = !reload;
    el.classList.toggle('is-top', reload);
}
function reloadPage() {
    const ask = reloadAsk(intakeState);
    if (ask && !window.confirm(ask)) return;   // 취소 = 그대로(입고 칸에서 먼저 저장)
    if (ask) window.__appShellLeaveConfirmed = true;   // 방금 물었다 — 입고의 나가기 경고가 한 번 더 묻지 않게(app-shell-bridge leaveAlreadyConfirmed)
    location.reload();
}

async function start() {
    if (mod) return;
    MODES.forEach((m) => { const p = $(`rs-pane-${m}`); if (p) p.hidden = m !== mode; });
    try { history.replaceState(history.state, '', searchWithMode(location.search, mode) + location.hash); } catch (_) { /* 주소 못 바꿈 — 화면은 그대로 */ }
    lsSet(MODE_KEY, mode);   // 옛 저장값 'defect' 를 입고로 덮는다
    document.title = pageTitle(mode);
    if (fails && failKind(fails, true) === 'reload') { setFail('reload'); return; }
    setFail('');
    try {
        mod = await import('./return-intake.js?v=46db35b3f6c3-f0a31e23');
        fails = 0;
        if (typeof mod.enterMode === 'function') mod.enterMode();
    } catch (e) {
        console.warn('[교환반품 스캔] 화면 불러오기 실패:', e && e.message);
        fails++;
        setFail(failKind(fails, true));
    }
}

const retry = $(`rs-retry-${mode}`);
if (retry) retry.addEventListener('click', start);
const reload = $(`rs-reload-${mode}`);
if (reload) reload.addEventListener('click', reloadPage);
window.addEventListener('return-scan:state', (e) => {
    const d = (e && e.detail) || {};
    intakeState = { dirty: !!d.dirty, busy: !!d.busy, up: !!d.up };
});

start();
