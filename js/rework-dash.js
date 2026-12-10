// === js/rework-dash.js ===
// 상품재작업 매니저(2026-12-03)의 가벼운 입구 — 대시보드 업무 카드(js/ui-main-board.js)·퀵메뉴가 부른다.
//   창 모듈(js/rework-logic.js — 사진·스캐너 때문에 검수 모듈이 딸려 온다)은 처음 열 때 동적 import(모듈 순환 막기, refill-dash.js 와 같은 방식).
//   설정(ReworkSettings/main — 사유·원인·연결 업무)은 처음 필요할 때 한 번 읽고, 창이 열린 동안은 rework-logic 이 구독해 여기로 넘긴다.
//   권한: dash.rework(열기) · dash.reworkEdit(등록·수정) — js/lib/feature-catalog.js.
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { can } from './lib/perm.js?v=14caef021cc1-7ac181cd';
import { settingsOf } from './lib/rework.js?v=700b266f344f-6f9e6630';
import { canonicalTaskName } from './lib/task-ids.js?v=9c41e71742ef-83b1f46d';
import { showToast } from './utils.js?v=65bb3512764f-e315797c';

let raw = null;          // 설정 문서 데이터(없으면 null)
let loaded = false;
let loading = null;
let failedAt = 0;        // 읽기 실패 시각 — 10분 동안 다시 읽지 않는다(대시보드가 그릴 때마다 부르므로)
const RETRY_MS = 10 * 60 * 1000;

const idNames = () => (State.appConfig && State.appConfig.taskIdNames) || {};

/** 지금 설정(문서가 없거나 아직 못 읽었으면 기본값) */
export const reworkSettings = () => settingsOf(raw, idNames());
/** 창이 구독한 값을 넘긴다(js/rework-logic.js) */
export function setReworkSettingsRaw(data) { raw = data || null; loaded = true; failedAt = 0; }

/** 설정 한 번 읽기(실패하면 10분 뒤에 다시) */
export function loadReworkSettings() {
    if (loaded || loading || !State.db) return loading || Promise.resolve();
    if (failedAt && Date.now() - failedAt < RETRY_MS) return Promise.resolve();
    loading = getDoc(doc(State.db, 'ReworkSettings', 'main'))
        .then(s => { raw = s.exists() ? s.data() : null; loaded = true; failedAt = 0; })
        .catch(e => { failedAt = Date.now(); console.warn('[재작업] 설정 읽기 실패(기본값으로, 10분 뒤 다시):', e && e.code ? e.code : e); })
        .finally(() => { loading = null; });
    return loading;
}

export const reworkAllowed = () => can(State.appState && State.appState.perm, 'dash.rework');
export const reworkEditAllowed = () => can(State.appState && State.appState.perm, 'dash.reworkEdit');

/** 연결 업무의 지금 이름('' = 연결 안 됨) */
export function reworkTaskName() {
    const id = reworkSettings().taskId;
    return id ? String(idNames()[id] || '') : '';
}
/** 이 업무 카드가 재작업 업무인가 — 이름을 바꾼 업무·별칭도 같은 업무로(canonicalTaskName) */
export function isReworkTask(task) {
    if (!loaded) loadReworkSettings();
    const n = reworkTaskName();
    return !!n && !!task && canonicalTaskName(task, State.appConfig) === n;
}

/** 창 열기 — 권한이 없으면 안내만 */
export async function openReworkFromDash(opts = {}) {
    if (!reworkAllowed()) { showToast('「상품재작업」 권한이 필요합니다 — 관리자에게 요청하세요.', true); return; }
    try {
        const m = await import('./rework-logic.js?v=d7ebfff57836-5f042b6a');
        m.openRework(opts);
    } catch (e) {
        console.error('[재작업] 창을 열지 못했습니다:', e && e.message);
        showToast('재작업 창을 열지 못했습니다. 새로고침 뒤 다시 눌러 주세요.', true);
    }
}
