// === js/refill-dash.js ===
// 대시보드(index.html) '채우기' 업무 카드의 [지시서] 버튼·진행률 + 업무 시작 때 지시서 창 열기.
//   데이터·표 창은 로케이션관리와 같은 js/refill-store.js · js/refill-table.js(처음 필요할 때 동적 import).
//   권한: 기능 location.refill(js/lib/feature-catalog.js). 로케이션관리 메뉴 권한이 없어도 이 기능만 있으면 쓴다.
// 💰 구독은 '채우기' 카드가 화면에 있을 때만 켠다(syncRefillDash). 그날 지시서 문서(엑셀 base64 포함)는 store 가 rev 가 바뀔 때만 1회 읽는다.
// 카드는 30초마다 innerHTML 로 다시 그려진다 — 그릴 때는 refillProgressText() 로 마지막 값을 넣고, store 가 바뀌면 [data-refill-progress] 글자만 고친다.
// ⚠️ Firebase 를 새로 만들지 않는다 — index 의 State.db · State.auth 를 넘긴다. 체크에 남는 이름은 memberNameFor(직원 이름)만.
// ⚠️ 페이지를 열 때 저절로 창을 열지 않는다(업무마감봇 화면 보호). 창에는 role="dialog" · data-act 를 쓰지 않는다(refill-table.js).
// 2026-12-02: 대시보드 밖 화면(공통 셸 퀵메뉴 → js/popup-host.js)에서도 연다 — configureDash 로 그 화면의 db·auth·권한·이름·안내를 넘긴다
//   (기본값 = 대시보드·데이터 관리의 State). 그때는 창을 닫으면 구독을 끊는다(stopOnClose). 스타일은 처음 열 때 css/refill-modal.css 를 붙인다.
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { showToast, getHolidayName } from './utils.js?v=65bb3512764f-e315797c';
import { ensureCss } from './ensure-css.js?v=d3a57e909d65-6b3bfb4b';
import { can } from './lib/perm.js?v=14caef021cc1-7ac181cd';
import { REFILL_TASK } from './lib/feature-catalog.js?v=ff27c6e6928f-8ae92562';
import { isT } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';
import { dayKey, dayStatus, dashProgress } from './lib/refill-view.js?v=3416a867c2d7-24e9bb3d';
import { memberNameFor } from './app-shell-data.js?v=562b95f231cc-eeb218b3';

// 이 화면의 Firebase·권한·이름·안내 — 처음 창을 만들기(load) 전에만 바꾼다(store·표 창은 한 탭에 하나)
let deps = {
    getDb: () => State.db,
    getAuth: () => State.auth,
    getPerm: () => State.appState.perm,
    getMemberName: () => memberNameFor(State.appConfig && State.appConfig.memberEmails,
        State.auth && State.auth.currentUser && State.auth.currentUser.email),
    toast: (msg, isError) => showToast(msg, isError),
    stopOnClose: false        // 창을 닫으면 구독을 끊는다(대시보드 밖 화면)
};
/** 대시보드 밖 화면이 부른다(js/popup-host.js). 준 칸만 바꾼다 */
export function configureDash(o) { deps = { ...deps, ...(o || {}) }; }

export const isRefillTask = (task) => isT(task, REFILL_TASK);
export const refillAllowed = () => can(deps.getPerm(), 'location.refill');

let mods = null;        // { store, table } — 처음 필요할 때 만든다
let loading = null;
let active = false;     // 지금 구독 중인가(카드가 화면에 있음)
let last = dashProgress({ st: null });

const PROG_SEL = '[data-refill-progress]';

function compute(S, store) {
    if (!S || !S.signedIn || S.meta == null) return dashProgress({ st: null, err: S && S.metaErr });
    const today = dayKey(Date.now());
    const st = dayStatus({ meta: S.meta, key: today, todayKey: today, nowMs: Date.now(), holidayName: getHolidayName });
    const d = store.currentDay();
    return dashProgress({ st, parsed: d && d.key === today ? d.parsed : null, checkMap: S.work.checks, err: S.dayErr });
}

function paint() {
    document.querySelectorAll(PROG_SEL).forEach(el => {
        if (el.textContent !== last.text) el.textContent = last.text;
        el.dataset.tone = last.tone || '';
    });
}

async function load() {
    if (mods) return mods;
    if (!loading) {
        loading = Promise.all([import('./refill-store.js?v=19c86fc8c3a0-f7e79867'), import('./refill-table.js?v=a185a298fc24-e20c8584'), ensureCss('css/refill-modal.css')]).then(([s, t]) => {
            const db = deps.getDb();
            const store = s.getRefillStore({
                db, auth: deps.getAuth(), watchRequest: false,
                getMemberName: () => deps.getMemberName()
            });
            const table = t.mountRefillTable({ store, db });   // db: 공급처상품명 칸(2026-11-27)
            store.on(S => { last = compute(S, store); paint(); });
            // 대시보드 밖 화면: 닫으면 구독을 끊는다(카드가 없어 다음 보드 그리기가 정리해 주지 않는다)
            table.onClose(() => { if (deps.stopOnClose) stopHosted(); });
            mods = { store, table };
            return mods;
        }).catch(e => { loading = null; throw e; });
    }
    return loading;
}

/** 카드를 그릴 때 진행률 칸에 넣을 글자(마지막 값) */
export const refillProgressText = () => last.text;
export const refillProgressTone = () => last.tone || '';

/** 보드를 그린 뒤 부른다. present = 화면에 '채우기' 카드가 있고 권한이 있음 → 구독 켜기, 아니면 끄기 */
export function syncRefillDash(present) {
    const want = !!present && refillAllowed() && !!deps.getDb() && !!deps.getAuth();
    if (want === active) { if (want) paint(); return; }
    // 카드 없이 연 창(퀵메뉴 — js/quick-menu.js·다른 화면의 셸 퀵메뉴)은 보드를 다시 그려도 닫지 않는다. 닫힌 뒤 다음 그리기에서 정리된다
    //   여는 중(지시서 읽기를 기다리는 동안)도 같다 — 다른 화면에서 막 와서 첫 그리기가 겹치면 구독을 끊어 창이 안 열렸다(리뷰 2026-12-01)
    if (!want && fromQuick && mods && (quickOpening || mods.table.isOpen()) && refillAllowed()) return;
    fromQuick = false;
    active = want;
    if (want) {
        load().then(m => { if (active) { m.store.start(); paint(); } })
            .catch(e => { active = false; console.warn('[refill] 모듈을 불러오지 못했습니다', e); });
    } else if (mods) {
        mods.table.close();
        mods.store.stop();
        last = dashProgress({ st: null });
    }
}

/** 지시서가 읽힐 때까지(최대 ms) 기다린다 */
function waitMeta(store, ms) {
    const S = store.get();
    if (S.meta != null || S.metaErr) return Promise.resolve();
    return new Promise(res => {
        let off = null;
        const done = () => { clearTimeout(t); if (off) off(); res(); };
        const t = setTimeout(done, ms);
        off = store.on(s => { if (s.meta != null || s.metaErr) done(); });
    });
}

/** [지시서] 버튼 · 업무 시작 때. 오늘 지시서가 없거나 휴일이면 안내만 한다 */
let fromQuick = false;   // 퀵메뉴에서 연 창(카드 없이) — 이때만 보드를 다시 그려도 창을 유지(리뷰: 카드에서 연 창은 예전처럼)
let quickOpening = false;   // 퀵메뉴로 여는 중(모듈·지시서를 기다리는 동안)
export async function openRefillFromDash({ quick = false } = {}) {
    if (!refillAllowed()) return;
    fromQuick = !!quick;
    quickOpening = !!quick;
    try { await openRefill(); } finally { quickOpening = false; }
    // 대시보드 밖 화면: 창을 못 열었으면(지시서 없음·휴일 안내) 구독을 바로 끊는다
    if (deps.stopOnClose && !(mods && mods.table.isOpen())) stopHosted();
}
function stopHosted() {
    active = false;
    fromQuick = false;
    if (mods) mods.store.stop();
}
async function openRefill() {
    let m;
    try { m = await load(); }
    catch (e) { deps.toast('채우기 지시서를 열지 못했습니다. 새로고침해 주세요.', true); return; }
    active = true; m.store.start();     // 여러 번 불러도 한 번만 구독. 카드 없이 불려도 동작하게 — 다음 보드 그리기(syncRefillDash)에서 정리된다
    await waitMeta(m.store, 6000);
    const S = m.store.get();
    if (S.metaErr) { deps.toast(`채우기 지시서 상태를 읽지 못했습니다(${S.metaErr}).`, true); return; }
    last = compute(S, m.store); paint();
    if (!last.open) { deps.toast(last.note || '오늘 채우기 지시서가 없습니다.'); return; }
    m.table.open();
}
