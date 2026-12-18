// === js/ui-history-prediction.js ===
// 설명: '실적 예측' 탭(매출/배송 AI 차트) + '업무 예상' 탭(오늘·내일 자동 예측 + 업무량 시뮬레이션).
//  - renderPredictionTab: 실적 예측 탭 (차트/KPI)
//  - renderForecastTab: 업무 예상 탭 (시뮬레이션·요약 카드)

import { predictFutureTrends } from './analysis-logic.js?v=57ac82db966c-7bdf1161';
import { doc, getDoc, collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { mibalByArrival, makeArrivalLookup, makeArrivalsLookup } from './lib/mibal-forecast.js?v=60b17128e7b7-2e3b80a2';
import { parseInspPacks, sampleCardsByArrival } from './lib/insp-packs.js?v=607199138b7a-98d936eb';
import { inspListCountFor } from './lib/insp-day.js?v=df2594fe0811-d324b1d1';
import { getSubscribedDate } from './app-sync.js?v=b9bd8f562329-2b6d8a03';
import { runDay } from './lib/refill-view.js?v=3416a867c2d7-24e9bb3d';
import { parseRecDay, pickRecDay, recCount, applyLocRecCount, dayKey as recDayKey } from './lib/locrec-view.js?v=0469e72b3b04-fdf32cdb';
import { LOCREC_TASK } from './lib/feature-catalog.js?v=f5f173cdf67f-ce20960a';
import { TASK, tName, isT, tQty } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';
import { systemIdOfName, taskIdOf } from './lib/task-ids.js?v=9c41e71742ef-83b1f46d';
import { LEGACY_SIM_TASKS, legacySimTasksOf, namesOf, timeTaskExcludeOf, DEFAULT_SIM_ALWAYS_TASKS, DEFAULT_SIM_ZERO_TASKS,
         DEFAULT_FORECAST_EXCLUDED_TASKS, DEFAULT_LOADOUT_SOURCES, defaultAutoModeOf, defaultTimeTaskDepsOf,
         isDefaultNextDayDep, defaultPrecursorMapOf, transmitTaskIdOf, BASIC_SIM_TASKS } from './lib/forecast-task-ids.js?v=95bc71a1ca59-4199b83e';
import { summarizeTransmitChunks, transmitValueFor, transmitNoneFor, lastWorkedDayBefore, lockedTransmitNone, mergeTransmitByDate, TRANSMIT_SOURCES,
         parsePickMarks, PICK_MARK_TASKS, PICK_MARK_KEEP_DAYS } from './lib/ship-transmit.js?v=9cea2bde16e8-85383ea2';
import { setPickMark, PICK_MARKS_PATH } from './pick-mark-store.js?v=6ea634f8913a-a70d2e6b';
import { can } from './lib/perm.js?v=098305173981-7ac181cd';
import { histIsAdmin, histAdminOk } from './history-perm.js?v=cc75ffc3a384-de6b3da0';
// 🔒 예정 물량 저장·자동값 되돌리기·계획 확정·확정 취소·확정 계획 지우기 = 관리자만(2026-12-01 — 일반 직원도 data.forecast 로 이 화면에 온다).
//    업무예상알림 봇은 관리자 계정이라 그대로다. 전날 피킹 표시(data.forecast·ship.edit)는 따로.
const SIM_ADMIN_BTNS = ['sim-save-btn', 'sim-autofill-btn', 'sim-snapshot-btn'];
const applySimAdminButtons = () => {
    const on = histIsAdmin();
    SIM_ADMIN_BTNS.forEach(id => { const b = document.getElementById(id); if (b) b.style.display = on ? '' : 'none'; });
};
import { precursorOffGate, noneNextStats, noneNextObs, precursorStateOfDay as precursorStateOfDayLib, looksRecorded } from './lib/cadence-gate.js?v=174fc3ed4bb2-634081b5';
import { DELIVERY_CHANNELS, channelScope } from './revenue-channels.js?v=553320652df2-c473a26d';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { saveView } from './view-state.js?v=57add542cb9e-0da8b754';
import { getTodayDateString, getRegularMembersForCount, showToast, showConfirm, showAlert, getHolidayName, formatHM, getAllTaskKeys, escapeHtml } from './utils.js?v=65bb3512764f-e315797c';
import { groupIncomingRowsByArrival } from './widget-incoming-schedule.js?v=98c211d9a608-237bc1dd';
import { getIncomingQtyByDateFromCache, getIncomingDetailsByDateFromCache,
         isIncomingCacheFreshToday } from './widget-incoming-schedule.js?v=98c211d9a608-237bc1dd';
import { getPlannedQuantitiesForDate, getPlannedTimeTasksForDate, getPlannedExcludeMinutesForDate, getPlannedAdminWorkersForDate,
         fetchPlannedData, savePlannedQuantities,
         saveForecastSnapshot, saveForecastSnapshotIfAbsent, deleteForecastSnapshot, fetchForecastSnapshots,
         getForecastSnapshotForDate, historyLoadFailed, hasHistoryLoaded, fetchAllHistoryData } from './history-data-manager.js?v=b9bd8f562329-05c81804';
import { decomposeAccuracy, summarizeAccuracyRows, aggregateByTask, excludeTasksForAccuracy } from './forecast-accuracy.js?v=14735a690ed1-00c766d3';
import { computeDayProgress, buildProgressRows, projectFinish, spentMinutesOf,
         nowTimeString, hhmmToMin, minToHhmm } from './forecast-progress.js?v=dbbe835978a6-40fe586a';
import { LUNCH_END_MIN } from './lib/calc.js?v=c29c2f406e7f-0cf37820';
import { applyAdminWorkers, normalizeAdminWorkers, ADMIN_TASK_ID, DEFAULT_ADMIN_WORKERS,
         buildExcludedProgressRows, excludedActualByTask } from './lib/forecast-exclude.js?v=16797e217c0c-3d086ab1';
import { taskUph, recentDays, RECENT_SPEED, recentTaskSpeeds } from './task-throughput.js?v=6c5add29d96b-0d55f842';
import { normalizedUtilization } from './lib/ops-metrics.js?v=b095729461f4-2394b131';
import { foldReasonFor, FOLD_REASON_TEXT, shouldSaveQty, shouldSaveTime,
         normalizeTimeEntry } from './lib/sim-fold.js?v=47dacd3eb964-9cb392d3';
import { weekdayQty } from './lib/weekday-qty.js?v=aa2580ae05a6-417601be';
import { learnCarryPerOffDay, backlogFactor, carryReason, carrySourceNote,
         DEFAULT_CARRY, resolveBacklogTasks, carriedQty,
         excessOffDays } from './lib/backlog-carry.js?v=2828abeda11d-b60237d5';
import { D } from './d-chart.js?v=e918595219dd-dfe55644';
import { aliasHistoryView, aliasNameMap, aliasSnapshot, aliasTaskName, sameTaskKeys } from './lib/task-alias-view.js?v=2e131477eb8e-af660ceb';
import { withCorrected, correctSnapRange, correctInputOf, NOTE_CALC_FAILED, NOTE_SNAP_FETCH_FAILED } from './lib/forecast-correct-snap.js?v=89e206c559b2-0f2d9ea9';
import { correctPlan, toAccuracySnap } from './lib/forecast-correct.js?v=9e2844a72b2a-e347261e';
import { correctedInputs, planBaseOf, noExtraKeysOf, RESERVE_KEY, presenceSureKeys, presenceDoneKeys,
         maybeAltKeys, maybeBasisOf } from './lib/forecast-correct-apply.js?v=d8b965c34b86-a992afab';
import { readCache, writeCache, removeCache, sessionStore } from './lib/session-cache.js?v=3811bcb62513-ce1e78c3';   // 같은 탭에서 다시 열 때 보정 사본(2026-11-30)
import { 상태 as ezadmin상태 } from './ezadmin-sync.js?v=31eccc182e0d-764bb82a';
import { subscribeShipAuto, morningForecastToday, morningAutoToday, domesticRatioPairs } from './ship-auto-sync.js?v=3c1bb413a79b-249b6957';
import { pickRatio, liveRaise, liveEstimate } from './lib/domestic-live.js?v=365d60017a71-288f11b0';   // 국내배송 실제 연동 추정(2026-12-01)

/** 🆔 계산용 이력 — 업무 이름을 바꾼 뒤에도 옛 이름 기록을 지금 이름으로 합쳐 본 사본(업무 id 3단계).
 *  원본(State.allHistoryData)과 저장은 그대로다. 이 파일은 이력을 읽기만 하고 저장하지 않는다.
 *  ⚠️ 오늘실적_없이 는 원본 배열을 잠깐 바꿔치기하므로 거기서만 State.allHistoryData 를 직접 쓴다
 *     (바꿔 끼운 날은 이 보기에도 바로 반영된다 — js/lib/task-alias-view.js). */
const 이력 = () => aliasHistoryView(State.allHistoryData, State.appConfig);

/** 해당 날짜·작업의 예정 물량(수동 입력값). 없으면 null → 자동 추정값으로 폴백.
 *  0도 '0으로 하기로 한 값'이므로 그대로 인정한다(키가 아예 없을 때만 자동값).
 *  🆔 옛 이름으로 저장된 값도 지금 이름으로 본다(같은 업무에 지금 이름 값이 있으면 그것). */
const getPlanned = (dateStr, taskKey) => {
    const p = aliasNameMap(getPlannedQuantitiesForDate(dateStr) || {}, State.appConfig);
    if (!Object.prototype.hasOwnProperty.call(p, taskKey)) return null;
    const v = Number(p[taskKey]);
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
};

/** 대상일(YYYY-MM-DD)에 도착 예정인 입고 수량 = 중국제작 자동값. 캐시에 없으면 0. */
const getIncomingChinaForDate = (dateStr) => {
    if (!dateStr) return 0;
    const map = getIncomingQtyByDateFromCache();
    return Math.round(Number(map[dateStr]) || 0);
};

/** 대상일에 도착 예정인 입고 '박스 수' = 상.하차 자동값의 재료. 캐시에 없으면 0.
 *  (대시보드 입고일정 위젯이 시트를 읽어 캐시에 넣어 둔다 — 위젯을 한 번도 안 열었으면 0) */
const getIncomingBoxesForDate = (dateStr) => {
    if (!dateStr) return 0;
    const map = getIncomingDetailsByDateFromCache();
    // 시트에 정정행(-5 박스 등)이 있으면 합계가 음수가 될 수 있다 — 음수는 0으로 본다
    return Math.max(0, Math.round(Number(map[dateStr]?.boxes) || 0));
};

// ───────────────────────────────────────────────────────────
// 시뮬레이션 상수/헬퍼
// ───────────────────────────────────────────────────────────
// 모든 업무를 기본 등록으로 둔다('+ 추가 선택' 폐지).
// 자동값 규칙: ai=국내배송 예측 / incoming=입고일정 / china-linked=그날 도착 패킹의 샘플검수 장수(없으면 중국제작 입고량×검수비율)
//              daily=매일 하는 업무(근무일마다 하루치, 교환반품) / last7=지난 7회 업무량 평균
// 어느 경우든 '예정 물량'에 수기 입력값이 있으면 그 값이 최우선이다.
// 🆔 업무 id 2단계(2026-10-30): 기존 10개(LEGACY_SIM_TASKS)·기본값 표는 업무 id 로 js/lib/forecast-task-ids.js 에 있고,
//    key·label(지금 이름)은 설정에서 얻는다. id 는 화면 칸(sim-qty-<id>)용 짧은 이름이라 그대로 둔다.
/** 기존 10개 — key·label 은 지금 설정의 업무 이름 */
const legacySimTasks = () => legacySimTasksOf(State.appConfig);
// 입력 칸을 성격별로 묶어 보여준다(10개를 한 덩어리로 늘어놓으면 읽기 어렵다).
const BASE_SIM_GROUPS = [
    { label: '출고',      ids: ['domestic', 'direct', 'ably'] },
    { label: '입고 · 제작', ids: ['china', 'sample', 'localprod'] },
    { label: '그 외 작업',  ids: ['fill', 'return', 'full', 'other'] }
];

// 위 10개는 '늘 하는 업무'라 코드에 두지만, 그 밖에도 실제로 처리량을 세는 업무가 계속 늘어난다.
// 목록에 없으면 계획 칸이 아예 안 생기고 나중에 전부 '계획 외'로 찍히므로,
// 관리자에 등록돼 있고 최근에 실제로 물량이 잡힌 업무는 자동으로 뒤에 붙인다.
// ⚠️ 저장 키는 id 가 아니라 업무명(key)이다 — 기존 10개의 key 를 바꾸면 저장된 계획이 깨진다.
let SIM_TASKS = legacySimTasks();
let SIM_GROUPS = BASE_SIM_GROUPS.map(g => ({ ...g, ids: g.ids.slice() }));

// ⏳ '시간으로 잡는 업무' — 처리량(개수)이 없고 얼마나 오래 붙어 있었나로만 남는 업무.
//    UPH를 낼 수 없으므로 수량 대신 '투입시간(분)'으로 넣고, 그 시간을 총 소요시간에 더한다.
//    목록을 코드에 박지 않고, 실제 업무 기록에서 '자주·오래 하는 순서'로 뽑는다.
//    (관리자 설정에 simTimeTasks 배열이 있으면 그 목록을 그대로 쓴다)
let SIM_TIME_TASKS = [];

const TIME_TASK_MAX = 12;             // 화면에 세울 최대 항목 수
const TIME_TASK_MIN_AVG_MIN = 3;      // 근무일 1일 평균 3분 미만이면 뺀다(잡음 제거)
const TIME_TASK_MIN_DAYS = 3;         // 한 번 크게 한 일회성 업무를 거른다(진행일 3일 이상)
const TIME_TASK_RARE_RATIO = 0.3;     // 진행일이 근무일의 30% 미만이면 '가끔 하는 업무'로 따로 묶는다
// 근태로 이미 가용 인원에서 빠지는 항목 · 시뮬레이션 대상이 아닌 항목
// 🆔 업무(매장근무·교육)는 id 로 지금 이름을 얻고, 근태 글자(출장·연차·휴직·결근)는 업무가 아니라 그대로 둔다(forecast-task-ids.js).
const timeTaskExclude = () => timeTaskExcludeOf(State.appConfig);
// 🙋 기본 0명으로 두는 업무 — 목록에는 두되, 자동 추정은 0명·0분으로 잡는다.
//    매일 하는 일이 아니거나 그날 붙을 사람이 정해져 있어서, 평균으로 미리 깔아 두면
//    계획 시간만 부풀린다. 필요한 날에 인원을 올리면 '1인 기준 시간 × 인원'으로 살아난다.
//    설정값 simTimeTasksZero(업무명 배열)로 바꿀 수 있다 — []로 두면 자동 추정으로 돌아간다.
//    ⚠️ 연동 물량이 있는 업무('직진배송 사전작업' 등)는 이 목록에 넣지 말 것 — dep 추정이
//       통째로 무력화되고, 0명 저장값이 선행 신호(precursorStateFor)까지 '안 했음'으로 뒤틀어
//       다음 근무일 출고가 0으로 잡힌다. 아래 분기에서 한 번 더 막는다.
// 📌 늘 보여야 하는 주요 업무 — 자동값 그대로여도 접지 않는다.
//    매일 눈으로 확인하는 숫자라, 접히면 '고칠 것이 없다' 가 아니라 '안 보인다' 로 느껴진다.
//    관리자 설정 simAlwaysShowTasks 로 덮을 수 있다.
//    기본값(DEFAULT_SIM_ALWAYS_TASKS)은 업무 id — 쓸 때 지금 이름으로.
let warnedAlwaysCfg = false;
const simAlwaysTasks = () => {
    const cfg = State.appConfig?.simAlwaysShowTasks;
    if (cfg != null && !Array.isArray(cfg)) {
        if (!warnedAlwaysCfg) {
            warnedAlwaysCfg = true;
            console.warn('simAlwaysShowTasks 는 업무명 배열이어야 합니다. 기본값을 씁니다:', cfg);
        }
    }
    const list = Array.isArray(cfg) ? cfg : namesOf(DEFAULT_SIM_ALWAYS_TASKS, State.appConfig);
    return new Set(list.map(k => String(k == null ? '' : k).trim()).filter(Boolean));
};

// 기본값(DEFAULT_SIM_ZERO_TASKS — 청소·앵글정리)은 업무 id — 쓸 때 지금 이름으로.
let warnedZeroCfg = false;
const simZeroTasks = () => {
    const cfg = State.appConfig?.simTimeTasksZero;
    if (cfg != null && !Array.isArray(cfg)) {
        if (!warnedZeroCfg) { warnedZeroCfg = true; console.warn('simTimeTasksZero 는 업무명 배열이어야 합니다. 기본값을 씁니다:', cfg); }
    }
    const list = Array.isArray(cfg) ? cfg : namesOf(DEFAULT_SIM_ZERO_TASKS, State.appConfig);
    // 업무명은 저장할 때 trim 되므로 설정값도 같이 다듬는다(끝 공백 하나로 조용히 안 맞는 걸 막는다)
    return new Set(list.map(k => String(k == null ? '' : k).trim()).filter(Boolean));
};

// 🚫 업무 예상(계획·정확도)에서 아예 빼는 업무 — 관리자 개인 업무처럼 물량으로 예측할 대상이 아닌 것.
//    설정 forecastExcludedTasks. 옛 이름으로 적혀 있어도 지금 이름으로 맞춘다.
//    기본값(DEFAULT_FORECAST_EXCLUDED_TASKS — 관리자 개별업무)은 업무 id — 쓸 때 지금 이름으로.
let warnedExclTaskCfg = false;
const forecastExcludedTasks = () => {
    const cfg = State.appConfig?.forecastExcludedTasks;
    if (cfg != null && !Array.isArray(cfg)) {
        if (!warnedExclTaskCfg) { warnedExclTaskCfg = true; console.warn('forecastExcludedTasks 는 업무명 배열이어야 합니다. 기본값을 씁니다:', cfg); }
    }
    const list = Array.isArray(cfg) ? cfg : namesOf(DEFAULT_FORECAST_EXCLUDED_TASKS, State.appConfig);
    return new Set(list.map(k => String(k == null ? '' : k).trim()).filter(Boolean)
        .map(k => aliasTaskName(k, State.appConfig)));
};
// '관리자 개별업무'(지금 이름) — 계획 화면에서 시간 대신 인원만 정하는 줄. 제외 업무에 없으면 인원도 안 뺀다.
const adminTaskKey = () => aliasTaskName(tName(ADMIN_TASK_ID), State.appConfig);
const adminTaskOn = () => forecastExcludedTasks().has(adminTaskKey());

// ───────────────────────────────────────────────────────────
// 수량형 업무 목록 자동 구성
// ───────────────────────────────────────────────────────────
const SIM_WINDOW_DAYS = 56;           // '최근에 실제로 한 업무' 판정 구간

// 이력은 배열 길이를 바꾸지 않고 제자리 갱신된다(과거 날짜 물량 정정 등).
// 길이만 시그니처로 쓰면 캐시가 세션 내내 굳으므로 내용까지 훑는다.
// 경로마다 다시 세지 않도록 ensureSimTasks 에서 한 번만 갱신해 공유한다.
let historySigValue = '0';
const refreshHistorySig = () => {
    const data = 이력();
    const today = getTodayDateString();
    // 합으로 누르면 '직진배송 100 → 에이블리 100' 처럼 총량이 같은 정정을 못 잡는다.
    // 업무명·물량·근무기록(업무·시간)을 순서대로 섞는다.
    let h = 7;
    const mix = (v) => {
        const str = String(v == null ? '' : v);
        for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
        h = (h * 31 + 1) | 0;
    };
    let n = 0;
    (Array.isArray(data) ? data : []).forEach(d => {
        if (typeof d?.id !== 'string' || d.id > today) return;
        n++;
        mix(d.id);
        (d.workRecords || []).forEach(r => { mix(r?.task); mix(r?.duration); });
        Object.entries(d.taskQuantities || {}).forEach(([k, v]) => { mix(k); mix(v); });
    });
    historySigValue = `${n}:${h}:${today}`;
    return historySigValue;
};
/** 기존 10개의 지금 이름 */
const legacySimKeys = () => new Set(legacySimTasks().map(t => t.key));

/** 업무명 → DOM/맵에 쓸 id. 한글은 살리고 나머지 기호는 뗀다('상.하차' → 'k상하차').
 *  ⚠️ 이 id 는 getElementById 로만 쓸 것 — querySelector('#...') 는 한글 id 에서 깨진다. */
const safeTaskId = (key, used) => {
    let base = 'k' + String(key).replace(/[^0-9A-Za-z가-힣]/g, '');
    if (base === 'k') {
        let h = 7;
        for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) | 0;
        base = 'k' + Math.abs(h);
    }
    let id = base, n = 2;
    while (used.has(id)) id = `${base}_${n++}`;
    used.add(id);
    return id;
};

/** 최근 구간의 업무별 처리량 합계 */
const recentQtyTotals = (historyData) => {
    const out = new Map();
    const today = getTodayDateString();
    recentDays(historyData, SIM_WINDOW_DAYS, today).forEach(d => {
        if (typeof d?.id !== 'string' || d.id > today) return;   // 미래 날짜 문서는 실적이 아니다
        Object.entries(d?.taskQuantities || {}).forEach(([k, v]) => {
            const q = Number(v) || 0;
            if (q > 0) out.set(k, (out.get(k) || 0) + q);
        });
    });
    return out;
};

/** 📦 자동으로 목록에 붙는 물량 업무의 추정 방식 지정.
 *  기본은 'cadence'(빈도형)인데, 입고 박스 수처럼 확실한 근거가 있으면 그것을 쓴다.
 *  'incoming-boxes:중국제작' 처럼 콜론 뒤에 '어느 입고에 연동할지'를 함께 적는다
 *  — 연동 업무명을 코드에 숨겨 두면, 다른 업무를 이 모드로 지정했을 때 엉뚱한 입고에 붙는다.
 *  설정값 simAutoModes({업무명: 모드}) 로 바꿀 수 있다.
 *  🆔 기본값(상.하차 → 'incoming-boxes:<중국제작 지금 이름>')은 업무 id 로 적는다 — forecast-task-ids.js defaultAutoModeOf. */
const AUTO_MODES = new Set(['ai', 'incoming', 'china-linked', 'incoming-boxes', 'cadence', 'daily', 'last7']);
/** 📦 '다음날 상차'를 만드는 출고 업무 — 설정값 simLoadoutSources 로 바꿀 수 있다. 기본값(직진·에이블리)은 업무 id. */
const loadoutSourceTasks = () => {
    const cfg = State.appConfig?.simLoadoutSources;
    const list = Array.isArray(cfg) ? cfg : namesOf(DEFAULT_LOADOUT_SOURCES, State.appConfig);
    return list.map(k => String(k == null ? '' : k).trim()).filter(Boolean);
};
let warnedAutoMode = false;
/** 'incoming-boxes:중국제작' → { mode:'incoming-boxes', arg:'중국제작' } */
const parseAutoMode = (raw) => {
    const str = String(raw == null ? '' : raw).trim();
    const i = str.indexOf(':');
    const mode = (i < 0 ? str : str.slice(0, i)).trim();
    const arg = i < 0 ? '' : str.slice(i + 1).trim();
    if (!AUTO_MODES.has(mode)) {
        // 오타 하나가 조용히 'last7'(매일 하는 날 물량)로 떨어지면 계획이 몇 배로 부푼다
        if (mode && !warnedAutoMode) {
            warnedAutoMode = true;
            console.warn(`simAutoModes 에 모르는 추정 방식이 있습니다: '${mode}'. 'cadence' 로 대신합니다.`,
                         [...AUTO_MODES]);
        }
        return { mode: 'cadence', arg: '' };
    }
    return { mode, arg };
};
const autoModeFor = (taskKey) => {
    const key = String(taskKey == null ? '' : taskKey).trim();
    const cfg = State.appConfig?.simAutoModes;
    if (cfg && typeof cfg === 'object' && typeof cfg[key] === 'string') return cfg[key];
    return defaultAutoModeOf(key, State.appConfig) || 'cadence';
};

/** 기존 10개 + (관리자에 '처리량 업무'로 등록됐고 최근 물량이 잡힌 업무).
 *  등록만 되고 최근 실적이 없는 업무는 넣지 않는다 — 빈 칸만 늘면 더 읽기 어렵다. */
const buildSimTasks = (historyData, appConfig) => {
    const list = legacySimTasks();
    const used = new Set(LEGACY_SIM_TASKS.map(t => t.id));
    const legacyKeys = new Set(list.map(t => t.key));
    const timeExclude = timeTaskExclude();
    const totals = recentQtyTotals(historyData);
    const registered = new Set(appConfig?.quantityTaskTypes || []);
    const excluded = forecastExcludedTasks();
    getAllTaskKeys(appConfig).forEach(key => {
        if (legacyKeys.has(key) || timeExclude.has(key) || excluded.has(key)) return;
        if (!registered.has(key)) return;
        if (!((totals.get(key) || 0) > 0)) return;
        // 새 업무의 기본 추정은 'cadence' — 안 하는 날은 0으로 잡혀 화면에서 접힌다.
        // 표본이 적으면(최근 4번 미만) cadenceValueFor 가 0(안 하는 날)으로 두고, 하는 날 값은 '하는 날' 단추로 넣는다.
        // 확실한 근거가 있는 업무(상.하차 ← 입고 박스 수)는 그 방식을 쓴다.
        list.push({ id: safeTaskId(key, used), key, label: key, auto: autoModeFor(key) });
    });
    return list;
};

let simTasksSig = null;

/** 수량형 목록 갱신. 목록이 바뀌면 true (입력칸을 다시 그려야 한다).
 *  ⚠️ appConfig·업무이력이 늦게 도착하므로 모듈 최상위에서 한 번 만들면 안 된다. */
const ensureSimTasks = () => {
    const cfg = State.appConfig;
    const data = 이력();
    // auto 모드가 설정 의존값이 됐으므로 시그니처·비교에 모두 넣는다.
    // (id 목록만 비교하면 '상.하차를 cadence로 되돌리기' 같은 설정 변경이 새로고침 전까지 안 먹는다)
    // 🆔 업무 이름(taskIdNames·taskAliases)도 넣는다 — 빠지면 이름을 바꿔도 새로고침 전까지 옛 이름(key)으로 계산한다.
    const sig = [(cfg?.quantityTaskTypes || []).join('|'),
                 JSON.stringify(cfg?.simAutoModes || null),
                 [...forecastExcludedTasks()].join('|'),
                 JSON.stringify(cfg?.taskIdNames || null),
                 JSON.stringify(cfg?.taskAliases || null),
                 refreshHistorySig()].join('#');
    if (sig === simTasksSig) return false;
    simTasksSig = sig;

    const next = buildSimTasks(data, cfg);
    // key 도 비교한다 — 기존 10개는 이름이 바뀌어도 id·auto 가 같다
    const shape = (arr) => arr.map(t => `${t.id}:${t.key}:${t.auto}`).join('|');
    if (shape(next) === shape(SIM_TASKS)) return false;
    SIM_TASKS = next;

    // 어느 구획에도 안 들어간 업무는 조용히 화면에서 사라진다 → 남는 건 뒤에 모아 붙인다
    SIM_GROUPS = BASE_SIM_GROUPS.map(g => ({ ...g, ids: g.ids.slice() }));
    // 입고에 연동되는 업무는 '가끔 하는 업무'가 아니다 — 입고·제작 구획에 붙인다
    const incomingGroup = SIM_GROUPS.find(g => g.label === '입고 · 제작');
    SIM_TASKS.forEach(t => {
        if (parseAutoMode(t.auto).mode !== 'incoming-boxes') return;
        if (!incomingGroup || incomingGroup.ids.includes(t.id)) return;
        if (BASE_SIM_GROUPS.some(g => g.ids.includes(t.id))) return;
        incomingGroup.ids.push(t.id);
    });
    const placed = new Set(SIM_GROUPS.flatMap(g => g.ids));
    const extras = SIM_TASKS.filter(t => !placed.has(t.id)).map(t => t.id);
    if (extras.length > 0) SIM_GROUPS.push({ label: '가끔 하는 업무', ids: extras });
    return true;
};

/** 업무 기록에서 시간형 업무 후보를 뽑는다 — 수량으로 잡히는 업무는 제외(그쪽은 UPH로 계산). */
const buildTimeTaskList = (historyData, appConfig, windowDays = 56) => {
    const manual = appConfig?.simTimeTasks;
    // 수량형으로 확정된 업무만 뺀다.
    // (quantityTaskTypes 전체를 빼면, 등록만 돼 있고 물량 기록이 없어 수량형에도 못 들어간 업무가
    //  양쪽에서 모두 빠져 계획 시간이 통째로 사라진다)
    const qtyKeys = new Set(SIM_TASKS.map(t => t.key));
    // 업무 예상 제외 업무는 수기 목록에 있어도 뺀다(정확도 쪽도 같은 기준으로 지운다)
    const excluded = forecastExcludedTasks();
    const timeExclude = timeTaskExclude();

    const used = new Set();
    const toEntry = (key, rare = false) => ({ id: safeTaskId(key, used), key, label: key, rare });
    if (Array.isArray(manual) && manual.length > 0) {
        return manual.filter(k => k && !qtyKeys.has(k) && !excluded.has(k)).slice(0, TIME_TASK_MAX).map(k => toEntry(k));
    }

    const today = getTodayDateString();
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - windowDays);
    const cutoffStr = ymd(cutoff);
    const days = (historyData || [])
        .filter(d => d && typeof d.id === 'string' && d.id >= cutoffStr && d.id <= today)
        .filter(d => (d.workRecords || []).length > 0);
    if (days.length === 0) return [];

    // 업무별 총 투입시간 · 진행 일수
    const agg = new Map();
    days.forEach(d => {
        const seen = new Set();
        (d.workRecords || []).forEach(r => {
            const key = r && r.task;
            if (!key || qtyKeys.has(key) || timeExclude.has(key) || excluded.has(key)) return;
            const cur = agg.get(key) || { minutes: 0, days: 0 };
            cur.minutes += Number(r.duration) || 0;
            if (!seen.has(key)) { cur.days += 1; seen.add(key); }
            agg.set(key, cur);
        });
    });

    return [...agg.entries()]
        .map(([key, v]) => ({ key, avg: v.minutes / days.length, days: v.days, minutes: v.minutes }))
        .filter(x => x.avg >= TIME_TASK_MIN_AVG_MIN && x.days >= TIME_TASK_MIN_DAYS)
        .sort((a, b) => b.minutes - a.minutes)      // 오래 걸리는 업무부터
        .slice(0, TIME_TASK_MAX)
        .map(x => toEntry(x.key, x.days < days.length * TIME_TASK_RARE_RATIO));
};

const timeTaskSig = (arr) => arr.map(t => t.key + (t.rare ? '*' : '')).join('|');

/** 시간형 업무 목록 갱신. 목록이 바뀌면 true (입력칸을 다시 그려야 한다) */
const refreshTimeTasks = () => {
    const next = buildTimeTaskList(이력(), State.appConfig);
    if (timeTaskSig(next) === timeTaskSig(SIM_TIME_TASKS)) return false;
    SIM_TIME_TASKS = next;
    return true;
};

/** 계산에 쓸 시간형 업무 — 수량형에 이미 들어간 업무는 뺀다.
 *  목록은 만들어진 시점의 SIM_TASKS 로만 걸러지므로, 나중에 수량형이 늘어나면
 *  같은 업무가 양쪽에 남아 시간이 두 번 더해진다. 여기서 한 번 더 막는다. */
const activeTimeTasks = () => {
    const qty = new Set(SIM_TASKS.map(t => t.key));
    return SIM_TIME_TASKS.filter(t => !qty.has(t.key));
};

let timeListSig = null;
let timeListBuilt = false;
let simInputsStale = false;   // 목록이 바뀌었는데 입력칸은 아직 옛 세대

/** 수량형 → 시간형 순으로 목록을 맞춘다(시간형은 수량형 키를 빼고 뽑으므로 순서가 중요).
 *  ⚠️ '비어 있을 때만 다시 뽑기'로 두면, 관리자가 simTimeTasks 를 고치거나 날이 바뀌어도
 *     목록이 옛것으로 굳어 화면마다 계획 총시간이 달라진다. 자체 시그니처로 판단한다.
 *  반환: 목록이 바뀌었는가 (입력칸을 다시 그려야 하는지) */
const ensureSimLists = (force = false) => {
    const qtyChanged = ensureSimTasks();
    const cfg = State.appConfig;
    const sig = [
        historySigValue,
        Array.isArray(cfg?.simTimeTasks) ? cfg.simTimeTasks.join('|') : '',
        [...forecastExcludedTasks()].join('|'),
        [...timeTaskExclude()].join('|')
        // ※ simTimeTasksZero 는 여기 넣지 않는다 — 목록 구성(buildTimeTaskList)에는 쓰이지 않고,
        //    값은 autoTimeValueFor 가 매번 State.appConfig 에서 직접 읽으므로 화면 간 차이가 없다.
    ].join('#');
    const stale = force || qtyChanged || sig !== timeListSig || !timeListBuilt;
    timeListSig = sig;
    let timeChanged = false;
    if (stale) { timeChanged = refreshTimeTasks(); timeListBuilt = true; }
    const changed = timeChanged || qtyChanged;
    // 계획 화면을 안 거치는 경로(대시보드 띠·인력 운영·정확도)에서 목록이 바뀌면
    // 입력칸은 옛 세대 그대로다 — 계획 화면으로 돌아올 때 다시 그리도록 표시해 둔다.
    if (changed && document.getElementById('sim-task-list')?.dataset.built === 'true') simInputsStale = true;
    return changed;
};

/** 저장해 둔 시간형 업무 값(수기). 없으면 null → 실적 평균으로 폴백 */
const getPlannedTime = (dateStr, taskKey) => {
    const m = aliasNameMap(getPlannedTimeTasksForDate(dateStr) || {}, State.appConfig);
    if (!Object.prototype.hasOwnProperty.call(m, taskKey)) return null;
    const e = m[taskKey] || {};
    const minutes = Math.round(Number(e.minutes));
    if (!Number.isFinite(minutes) || minutes < 0) return null;
    return { minutes, workers: Math.max(0, Math.round(Number(e.workers) || 0)) };
};

const LEAVE_OFF_TYPES = new Set(['연차', '결근', '휴직', '출장', '매장근무']);
// 가동률 = 설정값(appConfig.utilizationRate, 없으면 80%) — 운영 리포트·운영 계획과 같은 함수(2026-11-23, 같은 내용이니 늘 맞게)
const UTILIZATION_OF = () => normalizedUtilization(State.appConfig);
// 업무 제외시간 입력 단위(분)
const EXCLUDE_STEP_MIN = 10;

// 로컬 컴포넌트 기반 YYYY-MM-DD (toISOString은 UTC라 KST에서 하루씩 밀림)
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays = (dateStr, n) => {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return ymd(d);
};
const isWeekendDate = (dateStr) => {
    const dow = new Date(dateStr + 'T00:00:00').getDay();
    return dow === 0 || dow === 6;
};
/** 법정 공휴일인가 */
const isHolidayDate = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return false;
    return !!getHolidayName(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
/** 쉬는 날(주말·공휴일) */
const isOffDay = (dateStr) => isWeekendDate(dateStr) || isHolidayDate(dateStr);
/** 공휴일 이름('추석 연휴' 등). 공휴일이 아니면 빈 문자열 */
const holidayNameOf = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    return getHolidayName(d.getFullYear(), d.getMonth() + 1, d.getDate()) || '';
};
/** 대상일 직전 휴일 묶음에 붙은 공휴일 이름 — '추석 연휴로 4일 쉰 뒤' 처럼 쓴다.
 *  주말만 쉰 경우는 이름이 없으므로 빈 문자열(그때는 문구에서 날수만 말한다). */
const precedingHolidayName = (dateStr, maxBack = 10) => {
    let cur = addDays(dateStr, -1);
    for (let i = 0; i < maxBack && isOffDay(cur); i++) {
        const nm = holidayNameOf(cur);
        if (nm) return nm;
        cur = addDays(cur, -1);
    }
    return '';
};
/** 기준일 다음의 첫 근무일 — 주말·공휴일은 건너뛴다(연휴가 길어도 최대 14일까지 찾는다) */
const nextWorkingDay = (fromDateStr, maxSteps = 14) => {
    let d = addDays(fromDateStr, 1);
    for (let i = 0; i < maxSteps && isOffDay(d); i++) d = addDays(d, 1);
    return d;
};
/** 기준일 직전의 첫 근무일 — 주말·공휴일은 건너뛴다 */
const prevWorkingDay = (fromDateStr, maxSteps = 14) => {
    let d = addDays(fromDateStr, -1);
    for (let i = 0; i < maxSteps && isOffDay(d); i++) d = addDays(d, -1);
    return d;
};
const dayLabel = (dateStr) => {
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const d = new Date(dateStr + 'T00:00:00');
    return isNaN(d.getTime()) ? dateStr : `${dateStr} (${days[d.getDay()]})`;
};

/** 🧊 오늘 실적을 비운 기록으로 fn 을 한 번 돌린다 — **자동 계획 스냅샷 전용**.
 *
 *  왜 이렇게 하는가
 *    계획 스냅샷은 '그날 아침의 예상치'여야 한다. 그런데 자동 추정값은 오늘 실적을 여러 경로로
 *    끌어온다 — autoValueFor 의 1순위 실측, analyzeCadence 의 '하는 날 물량'과 마지막 진행일,
 *    국내배송 AI 의 오늘 실측 우선, 시간형 업무의 최근 평균, 샘플검수 비율까지.
 *    실적을 계획으로 얼리면 계획 = 실적이 되어 정확도가 늘 100% 로 나온다(측정이 무의미해진다).
 *
 *  왜 함수마다 플래그를 넘기지 않는가
 *    경로가 8곳이 넘고, 하나만 빠뜨려도 조용히 왜곡된 계획이 **영구 저장**된다(그날이 지나면
 *    되돌릴 수 없다). 들어오는 자료를 한 곳에서 비우면 모든 경로가 동시에 막힌다.
 *
 *  ⚠️ State.allHistoryData 를 잠깐 바꿔치기한다. 이유: analyzeCadence·workDayMap·weekPlanFor 등의
 *     캐시 키가 historySigValue 이고, 그 값은 인자가 아니라 State.allHistoryData 에서 나온다.
 *     인자만 바꿔 넘기면 **비운 결과가 평소 서명으로 캐시돼 화면 전체를 오염시킨다.**
 *     그래서 바꿔치기 + refreshHistorySig() 로 서명까지 함께 바꾼다.
 *  ⚠️ fn 은 **반드시 동기 함수**여야 한다. await 가 끼면 그 사이 다른 코드가 비워진 기록을 본다.
 *     (비동기를 넘기면 던진다 — 조용히 틀리는 것보다 낫다)
 *  ⚠️ fn 안에서 ensureSimTasks()·ensureSimLists() 를 부르지 않는다. 그 함수들이 목록 서명을
 *     저장하므로, 비워진 기록으로 만든 업무 목록이 그대로 굳는다(오늘만 물량이 있는 신규
 *     업무가 목록에서 빠진다). 업무 목록은 비우기 **전에** 맞춰 둔다.
 */
let 실적없는계산중 = false;
const 오늘실적_없이 = (fn) => {
    const arr = State.allHistoryData;
    if (!Array.isArray(arr)) return fn();
    const today = getTodayDateString();
    const 바꾼곳 = [];
    try {
        // state.js 의 allHistoryData 는 const 배열(제자리 수정)이라 재할당할 수 없다.
        // 오늘 항목 하나만 바꿔 끼우고 끝나면 되돌린다 — 길이는 건드리지 않는다.
        for (let i = 0; i < arr.length; i++) {
            const d = arr[i];
            if (!d || d.id !== today) continue;
            바꾼곳.push([i, d]);
            arr[i] = {
                ...d,
                taskQuantities: {}, workRecords: [],
                // '0 으로 확정' 표시도 오늘의 실적이다. 남겨 두면 qtyZeroConfirmed 가 true 가 되고,
                // weekPlanFor 가 오늘을 '이미 끝난 날'로 보아 빈도형 업무가 계획 0 으로 얼려진다
                // (isQuantityVerified 가 켜져 있으면 전 업무가 한꺼번에 0 이 된다).
                confirmedZeroTasks: [], isQuantityVerified: false
            };
        }
        refreshHistorySig();
        실적없는계산중 = true;   // 검수 매니저 리스트도 오늘 실적이다(완료분이 섞인다) — 자동 계획은 패킹 기준으로
        const r = fn();
        // 비동기 fn 이면 finally 가 먼저 돌아 평소 데이터로 계산된다 — 조용히 틀리는 대신 터뜨린다
        if (r && typeof r.then === 'function') throw new Error('오늘실적_없이: fn 은 동기 함수여야 합니다');
        return r;
    } finally {
        실적없는계산중 = false;
        바꾼곳.forEach(([i, d]) => { arr[i] = d; });
        refreshHistorySig();
    }
};

/** 작업별 최근 4주 UPH(개/시) = Σ 처리량 ÷ Σ 그 작업 투입시간.
 *  계산 자체는 js/task-throughput.js 한 곳에 모여 있다(화면마다 다른 답이 나오지 않도록). */
const UPH_MIN_MINUTES_NEW = RECENT_SPEED.minTaskMinutes;   // 새로 편입된 업무의 최소 표본(최근 4주 총 투입시간) — 운영 리포트와 같은 값

// 빈도형 업무 판정 기준 — '그날 진행할 확률'을 요일 + 연속성으로 추정한다.
//   과거 데이터 검증: 날짜 적중은 정밀도 66% / 재현율 61%가 한계다(주간 횟수는 잘 맞는다).
//   그래서 확실한 날만 물량을 넣고, 애매한 날은 0으로 두되 '진행 시' 결과를 따로 보여준다.
const HAZARD_MAX_GAP = 5;         // 마지막 진행 후 5근무일 이상은 한 칸으로 묶어 본다
const CADENCE_ON_P = 0.6;         // 이 확률 이상이면 '하는 날'로 보고 물량을 넣는다
const CADENCE_OFF_P = 0.3;        // 이 확률 이하면 '안 하는 날'
const CADENCE_MIN_HITS = 4;       // 판정에 필요한 최소 진행 횟수 — 이보다 적게 한 업무는 '가끔 하는 업무'로 보고 0(안 하는 날)
// ⏳ 시간형도 빈도로 본다(2026-11-26 사용자 요청) — 업무 키 앞에 붙여 analyzeCadence·weekPlanFor 가 근무 기록의 분으로 센다.
//    진행률이 이 값 이상이면 '매일 하는 업무'로 보고 예전처럼 평균을 쓴다(실측 40근무일: 로케이션관리 40/40).
const TIME_CAD_PREFIX = 't:';
const TIME_DAILY_P = 0.95;
// 창 길이: 패턴(요일·연속성)은 최근 40근무일, '하는 날 물량'은 최근 5회 진행분.
// 빈도보다 물량이 먼저 변한다(예: 채우기는 최근 한 달 하는 날 물량이 437 → 68로 줄었다).
const CADENCE_PATTERN_DAYS = 40;
const CADENCE_QTY_HITS = 5;       // '하는 날 물량'은 최근 5회 진행분으로 낸다
// 🔁 선행 업무(사전작업) 신호 — 전 근무일에 준비를 했는지로 그날 진행 여부를 가른다.
//    실측(최근 60근무일, 직진배송): 전날 사전작업 O → 98% 진행 / X → 30%. 에이블리도 67% / 20%.
const PRECURSOR_MIN_TOTAL = 3;    // 배율 보정에 필요한 최소 표본(3·4·2 비교 결과 3이 가장 나았다)
// '준비만 하고 출고 없던 날' 다음을 확정으로 보려면 표본이 이만큼 있어야 한다.
// 2로 두면 진행률 67% 업무도 0.67²≈45% 확률로 우연히 '반례 0'이 되어 확정 판정이 오작동한다.
const PRECURSOR_SURE_MIN = 4;

const computeTaskUPHs = (historyData) => {
    const today = getTodayDateString();
    // ⚠️ 합계(Σ물량÷Σ시간)가 아니라 '하루 속도의 가운데값'을 쓴다.
    //    기록을 시작하고 '종료'를 안 누른 건이 쌓여 있어(전체 830건·2,374시간),
    //    그런 날은 그 업무 시간이 하루 끝까지 잡혀 분모가 통째로 부푼다.
    //    합계는 그 하루에 그대로 끌려간다 — 실측: 에이블리배송 49.8 (실제 100 안팎),
    //    상.하차 62.9 (실제 92), 반대로 시간 기록이 빠진 날 때문에 직진배송은 143 (실제 123).
    //    검증(최근 30근무일): 물량을 시간으로 바꿀 때의 오차 23.96h → 20.77h,
    //    '종료된 기록만'을 실제로 보면 17.86h → 13.74h.
    //    minMinutes 10 — 몇 분짜리 기록 하나가 극단적인 속도를 만드는 것을 막는다.
    //    skipDate — 오늘은 물량이 덜 차 있어 속도가 튄다.
    //    minSamples 3 — 표본 1~2개짜리 중앙값은 이상치 저항이 0 이라, 그럴 땐 합계로 돌아간다
    //    (실측: 로케이션 동선관리는 표본 2일뿐이라 중앙값이 합계의 절반으로 튀었다)
    //    2026-11-23: 처리량 없는 날·평소(최근 90일 가운데값)의 3배 밖인 날은 표본에서 빼고, 남은 표본이 3일 미만이면
    //    평소 가운데값을 쓴다(task-throughput.js recentTaskSpeeds — 운영 리포트와 같은 함수). 사용자 결정 '크게 벗어난 기록 제외'
    const [ty, tm, td] = today.split('-').map(Number);
    const yd = new Date(Date.UTC(ty, tm - 1, td - 1));
    const yesterday = `${yd.getUTCFullYear()}-${String(yd.getUTCMonth() + 1).padStart(2, '0')}-${String(yd.getUTCDate()).padStart(2, '0')}`;
    const { speeds, windowMinutes: minutes } = recentTaskSpeeds(historyData, { end: yesterday, skipDate: today, tasks: new Set(SIM_TASKS.map(t => t.key)) });
    const uph = {};
    Object.entries(speeds).forEach(([k, v]) => { uph[k] = v * 60; });

    // 새로 편입된 업무는 표본이 몇 분뿐이면 속도가 수십 배로 튀어, 계획 시간이
    // 비현실적으로 짧게 잡힌다. 표본이 모자라면 '기준 없음'(0)으로 둔다.
    // 기존 10개는 지금까지의 값을 그대로 유지한다(회귀 방지).
    //    minutes = 최근 28일(오늘 제외) 그 업무 기록 분 합 — recentTaskSpeeds 가 같은 창으로 센 값(windowMinutes)
    const legacyKeys = legacySimKeys();
    Object.keys(uph).forEach(k => {
        if (legacyKeys.has(k)) return;
        if ((minutes[k] || 0) < UPH_MIN_MINUTES_NEW) uph[k] = 0;
    });
    return uph;
};

/** 샘플검수 비율 = 최근 4주에서 중국제작 > 0 인 날들의 (Σ샘플검수 ÷ Σ중국제작).
 *  중국제작 입고가 있는 날에만 샘플검수가 생기므로, 그 비율로 입고량에서 역산한다. */
const computeSampleRatio = (historyData) => {
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 28);
    const cutoffStr = ymd(cutoff);
    const recent = (historyData || []).filter(d => typeof d.id === 'string' && d.id >= cutoffStr);
    let chinaSum = 0, sampleSum = 0;
    recent.forEach(d => {
        const china = Number(tQty(d.taskQuantities, TASK.china)) || 0;
        if (china > 0) {
            chinaSum += china;
            sampleSum += Number(tQty(d.taskQuantities, TASK.sample)) || 0;
        }
    });
    return chinaSum > 0 ? sampleSum / chinaSum : 0;
};

/** ⏳ 시간형 업무의 실적 통계 — 최근 4주(근무 기록이 있는 날)의 실제 투입시간.
 *   avgMinutes : 근무일 1일 평균 투입시간(인분). 일이 없던 날의 0도 포함해 평균낸다
 *                — 매일 하는 일이 아니어도 기간 총량이 맞도록.
 *   workers    : 그 업무를 한 날의 평균 투입 인원(동시에 몇 명이 붙는지)
 *   maxMinutes : 가장 많이 쓴 날 (편차를 알려주기 위한 참고값)
 */
const computeTimeTaskStats = (historyData, taskKey, windowDays = 28, dayFilter = null) => {
    const today = getTodayDateString();
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - windowDays);
    const cutoffStr = ymd(cutoff);
    let days = (historyData || [])
        .filter(d => d && typeof d.id === 'string' && d.id >= cutoffStr && d.id <= today)
        .filter(d => (d.workRecords || []).length > 0);
    // 연동 업무가 있는 날에만 생기는 업무는 그런 날만 모아 평균을 낸다
    // (전체 근무일로 나누면 '입고 있는 날'의 실제 소요보다 훨씬 작게 나온다)
    if (typeof dayFilter === 'function') days = days.filter(dayFilter);
    if (days.length === 0) return null;

    let sumMin = 0, hitDays = 0, maxMin = 0, workerSum = 0, perPersonSum = 0;
    days.forEach(d => {
        let m = 0;
        const members = new Set();
        (d.workRecords || []).forEach(r => {
            if (!r || r.task !== taskKey) return;
            m += Number(r.duration) || 0;
            if (r.member) members.add(r.member);
        });
        sumMin += m;
        if (m > 0) {
            const n = Math.max(1, members.size);
            hitDays++; maxMin = Math.max(maxMin, m / n); workerSum += n;
            perPersonSum += m / n;               // 그날 '1인이 쓴 시간'
        }
    });

    if (hitDays === 0) return { avgMinutes: 0, hitAvgMinutes: 0, teamMinutes: 0, workers: 1, hitDays: 0, sampleDays: days.length, maxMinutes: 0 };
    const r10 = (x) => Math.round(x / 10) * 10;
    return {
        // 입력 단위는 '1인 기준' — 여러 명이 나눠 한 날도 한 사람이 쓴 시간으로 환산한다
        avgMinutes: r10(perPersonSum / days.length),
        // '그 업무를 한 날'만 모은 1인 평균. 기본 0명인 업무에 인원을 올릴 때 쓴다
        // (전체 근무일로 나눈 평균을 쓰면 '오늘 한다'고 정한 날의 실제 소요보다 훨씬 작다)
        hitAvgMinutes: r10(perPersonSum / hitDays),
        teamMinutes: r10(sumMin / days.length),       // 참고: 팀 전체 합계(인분)
        workers: Math.max(1, Math.round(workerSum / hitDays)),
        hitDays, sampleDays: days.length,
        maxMinutes: Math.round(maxMin)
    };
};

/** 대상일의 시간형 업무 값 — 저장한 수기값 › 실적 평균 */
/** 🔗 물량 업무와 묶인 담당 업무 — 그 물량이 있는 날에만 생긴다.
 *  (중국제작 입고가 없으면 '중국제작(담당)'도 없고, 직진·에이블리 출고가 없으면 사전작업도 없다)
 *  관리자 설정 simTimeTaskDeps 로 덮어쓸 수 있고, 없으면 업무명에 물량 업무명이 들어간 경우를 자동으로 잇는다.
 *  🆔 기본값(중국제작(담당) → 중국제작, 직진배송 사전작업 → 직진·에이블리)은 업무 id 로 적는다 — forecast-task-ids.js defaultTimeTaskDepsOf.
 */
const timeTaskDeps = (taskKey) => {
    const cfg = State.appConfig?.simTimeTaskDeps;
    if (cfg && Array.isArray(cfg[taskKey])) return cfg[taskKey];
    // 기본 표에 없으면 이름에 물량 업무명이 들어 있는 경우를 잇는다 (예: 'OO 사전작업', 'OO(담당)')
    // ⚠️ 기존 10개로만, 기본 이름 기준으로만 판단한다(defaultTimeTaskDepsOf 주석).
    return defaultTimeTaskDepsOf(taskKey, State.appConfig);
};

/** 🔁 '전날 준비 → 다음 근무일 출고' 인 담당 업무.
 *  직진배송 사전작업은 그날 나갈 물건이 아니라 '다음 근무일에 나갈 물건'을 준비한다.
 *  (실측 최근 40근무일: 다음날 물량 기준이 정밀 94%/재현 100%, 같은날 기준은 79%/87%.
 *   같은날 기준으로만 보면 준비만 하고 출고가 없는 날의 시간이 통째로 빠진다 — 최근 18%)
 *  관리자 설정 simTimeTaskDepsNextDay(업무명 배열)로 바꿀 수 있다. 기본값(직진배송 사전작업)은 업무 id. */
let warnedNextDayCfg = false;
const isNextDayDep = (taskKey) => {
    const cfg = State.appConfig?.simTimeTaskDepsNextDay;
    if (cfg != null && !Array.isArray(cfg)) {
        // 형식이 어긋난 설정은 조용히 기본값으로 되돌아간다 — 바꿨다고 오해하지 않도록 알린다
        if (!warnedNextDayCfg) { warnedNextDayCfg = true; console.warn('simTimeTaskDepsNextDay 는 업무명 배열이어야 합니다. 기본값을 씁니다:', cfg); }
    }
    if (Array.isArray(cfg)) return cfg.includes(taskKey);
    return isDefaultNextDayDep(taskKey, State.appConfig);
};

/** 🔁 선행 업무 → 다음 근무일에 생기는 물량 업무 (위 관계의 반대 방향).
 *  전 근무일에 사전작업을 했으면 그날 출고가 나간다 — 특히 '사전작업만 하고 출고가 없던 날'
 *  다음은 실측 4/4로 반드시 나갔다. 관리자 설정 simPrecursorTasks 로 덮어쓸 수 있다.
 *  🆔 기본값(직진·에이블리 ← 직진배송 사전작업)은 업무 id 로 적는다 — 쓸 때 지금 이름 키·값으로(설정값은 이름 그대로 덮는다). */
const precursorMap = () => {
    const def = defaultPrecursorMapOf(State.appConfig);
    const cfg = State.appConfig?.simPrecursorTasks;
    return (cfg && typeof cfg === 'object') ? { ...def, ...cfg } : def;
};
const precursorTasks = (taskKey) => {
    const v = precursorMap()[taskKey];
    return Array.isArray(v) ? v : [];
};
/** 그 선행 업무가 준비하는 물량 업무들 — 선행관계의 역방향에서 구한다.
 *  simTimeTaskDeps(사전작업 시간 계산용)와 엮으면 한쪽을 바꿀 때 다른 쪽 판정이 같이 뒤틀린다.
 *  ⚠️ 설정으로 한 업무의 선행관계를 지우면(예: {'직진배송': []}) 같은 사전작업을 공유하는
 *     다른 업무('에이블리배송')의 ready/with 판정 기준도 함께 바뀐다. 전체를 끄려면 두 키 모두 [] 로. */
const precursorOutputs = (preKeys) => {
    const map = precursorMap();
    return Object.keys(map).filter(qk => Array.isArray(map[qk]) && map[qk].some(k => preKeys.includes(k)));
};

/** 내용이 들어 있는 날 → 그 날의 문서. 이력이 바뀔 때만 다시 만든다.
 *  ⚠️ 캐시 키가 historySigValue 다 — 이 함수를 부르는 새 경로를 만들 때는 앞단에서
 *     ensureSimTasks()(또는 ensureSimLists())를 먼저 태울 것. 안 그러면 빈 맵이 굳어
 *     사전작업이 조용히 '0분 · 기록 없음'이 된다(에러가 안 난다). */
let workDayMapCache = null, workDayMapSig = '';
const workDayMap = (historyData) => {
    const today = getTodayDateString();
    const sig = `${historySigValue}#${today}`;
    if (workDayMapCache && workDayMapSig === sig) return workDayMapCache;
    const m = new Map();
    (historyData || []).forEach(d => {
        // 미래 날짜 문서가 섞이면 '오늘의 다음날'이 그 문서로 잡혀 오늘이 표본에서 빠진다
        if (!d || typeof d.id !== 'string' || d.id > today) return;
        // 판정 대상이 '물량'이므로 물량만 들어간 날(근무기록 입력 누락)도 아는 날로 본다.
        // 근무기록만 보면 그런 날 앞의 표본이 통째로 빠져 평균이 소수의 완전기록일로 계산된다.
        if ((d.workRecords || []).length > 0 || Object.keys(d.taskQuantities || {}).length > 0) m.set(d.id, d);
    });
    // 이력 서명이 아직 안 잡힌 상태(초기값)면 캐시하지 않는다 — 빈 맵이 굳는 것을 막는다
    if (historySigValue) { workDayMapCache = m; workDayMapSig = sig; }
    return m;
};

/** 연동 물량이 있는 날인지 판단하는 필터. nextDay 면 '그 날의 다음 근무일' 물량을 본다.
 *  다음 근무일 기준은 추론 쪽(autoTimeValueFor)과 같은 nextWorkingDay 정의를 쓴다 —
 *  '다음 기록일'로 세면 기록이 빠진 날이 끼었을 때 학습과 추론이 다른 날을 본다. */
const depDayFilter = (historyData, deps, nextDay) => {
    const has = (d) => deps.some(k => (Number(d?.taskQuantities?.[k]) || 0) > 0);
    if (!nextDay) return has;
    const map = workDayMap(historyData);
    return (d) => {
        if (!d || typeof d.id !== 'string') return false;
        const nx = map.get(nextWorkingDay(d.id));
        // 다음 근무일 기록이 없으면 판단할 수 없다 → 표본에서 뺀다(분모에서도 빠지므로 평균은 안 낮아진다)
        return nx ? has(nx) : false;
    };
};

/** 대상일의 담당 업무 값 — 저장값 › (연동 물량이 있을 때만) 실적 평균
 *  qtyLookup: 연동 물량을 어디서 볼지. 기본은 자동 추정값, 화면에서는 지금 입력된 값. */
const autoTimeValueFor = (dateStr, t, historyData, qtyLookup = null) => {
    const deps = timeTaskDeps(t.key);
    // '전날 준비 → 다음날 출고' 업무는 그날이 아니라 다음 근무일의 물량을 본다
    const nextDay = isNextDayDep(t.key);
    const depDate = nextDay ? nextWorkingDay(dateStr) : dateStr;
    const depWord = nextDay ? '다음 근무일 ' : '';
    const saved = getPlannedTime(dateStr, t.key);
    if (saved) {
        // 인원을 올렸을 때 시간을 다시 잡으려면 '1인 기준 시간'이 있어야 한다.
        if (saved.workers > 0) {
            return { ...saved, unitMinutes: Math.round(saved.minutes / saved.workers), source: 'planned-time' };
        }
        // 0명으로 저장해 둔 날 = 그날은 안 하는 업무. 계산도 0분이므로 화면도 0분으로 맞춘다.
        // 인원을 올렸을 때 쓸 기준은 실적 평균에서 가져오되, 연동 업무가 있으면 그 업무를 한 날만 본다
        // (전체 근무일로 나누면 실제 소요보다 훨씬 작게 나온다).
        const st = computeTimeTaskStats(historyData, t.key, 28,
            deps.length > 0 ? depDayFilter(historyData, deps, nextDay) : null);
        // {minutes>0, workers:0} 인 옛 저장값은 '여러 명이 합쳐 쓴 시간'일 수 있어 1인 기준으로 쓰면 인원배만큼 부푼다
        const unit = (st && st.avgMinutes > 0) ? st.avgMinutes : saved.minutes;
        return { minutes: 0, workers: 0, unitMinutes: unit, source: 'planned-time' };
    }

    // 다음날 물량은 화면에 입력칸이 없으므로, 그 경우엔 화면값 대신 항상 추정값을 본다
    // 🙋 기본 0명으로 두는 업무 — 저장해 둔 값이 없으면 자동 추정은 0명·0분이다.
    //    실적 평균을 깔아 두지 않는다(그만큼 계획 시간이 부푼다). 대신 '1인 기준 시간'은
    //    실적에서 가져와, 그날 인원을 올리면 바로 현실적인 시간이 잡히게 한다.
    if (simZeroTasks().has(t.key) && !nextDay) {
        const st = computeTimeTaskStats(historyData, t.key, 28,
            deps.length > 0 ? depDayFilter(historyData, deps, nextDay) : null);
        // 인원을 올린다 = '오늘 이 업무를 한다'는 뜻이므로, 기준은 '하는 날 1인 평균'이다
        const unit = (st && st.hitAvgMinutes > 0) ? st.hitAvgMinutes : 0;
        return { minutes: 0, workers: 0, unitMinutes: unit, source: 'zero-default',
                 detail: '기본 0명으로 두는 업무입니다 — 하는 날에 인원을 올리면 계획에 들어갑니다.'
                       + (unit > 0 ? ` (하는 날 1인 ${unit}분 기준)` : ' (최근 4주 기록이 없어 기준 시간 없음)')
                       + (st && st.hitDays > 0 ? ` · 최근 4주 실적은 ${st.sampleDays}일 중 ${st.hitDays}일 진행` : '') };
    }

    const lookup = (!nextDay && qtyLookup) ? qtyLookup : ((key) => {
        const task = SIM_TASKS.find(x => x.key === key);
        return task ? autoQtyFor(depDate, task, historyData) : 0;
    });

    let dayFilter = null;
    if (deps.length > 0) {
        const hasDep = deps.some(k => (Number(lookup(k)) || 0) > 0);
        if (!hasDep) {
            // 물량이 없는 날 → 인원 0명(그날은 안 함). 인원을 올리면 이 기준 시간으로 살아난다.
            const base = computeTimeTaskStats(historyData, t.key, 28, depDayFilter(historyData, deps, nextDay));
            const unit = base ? base.avgMinutes : 0;
            return { minutes: 0, workers: 0, unitMinutes: unit, source: 'record-avg',
                     detail: `${depWord}${deps.join(' · ')} 물량이 없는 날이라 인원 0명으로 둡니다.`
                           + (unit > 0 ? ` (인원을 올리면 1인 ${unit}분으로 잡힙니다)` : '') };
        }
        dayFilter = depDayFilter(historyData, deps, nextDay);
    }

    // 🗓️ 연동 물량이 없는 시간형 — 매일 하는 업무가 아니면 '하는 날'에만 하루치를 넣는다(2026-11-26 사용자 요청).
    //    예전에는 4주 평균(안 한 날의 0 포함)을 매일 넣어, 주 2회 업무가 매일 조금씩 잡혔다.
    if (deps.length === 0 && !nextDay) {
        const cad = timeCadenceFor(dateStr, t, historyData);
        if (cad) return cad;
    }

    const st = computeTimeTaskStats(historyData, t.key, 28, dayFilter);
    if (!st) return { minutes: 0, workers: 0, unitMinutes: 0, source: 'record-avg', detail: '최근 4주 기록 없음' };
    // 시간·인원 모두 1명 기준 — 여러 명이 붙는 업무는 화면에서 동시 인원을 올린다
    return {
        minutes: st.avgMinutes, workers: st.avgMinutes > 0 ? 1 : 0, unitMinutes: st.avgMinutes, source: 'record-avg',
        detail: (deps.length > 0 ? `${depWord}${deps.join(' · ')} 있는 날 기준 · ` : '')
              + `${st.sampleDays}일 중 ${st.hitDays}일 진행 · 1인 기준 평균 ${st.avgMinutes}분`
              + ` (가장 많은 날 ${Math.round(st.maxMinutes)}분)`
              + ` · 실적은 평균 ${st.workers}명이 하루 ${st.teamMinutes}분(팀 합계)`
              + ` — 인원을 올리면 1인 시간만큼 총 시간이 더해집니다`
    };
};

/** 🗓️ 시간형 빈도 판정 — 매일 하는 업무(진행률 TIME_DAILY_P 이상)·기록 없는 업무는 null(부르는 쪽이 예전 평균).
 *  하는 날 = 수량형과 같은 주간 배정(weekPlanFor) — 요일·마지막 진행 뒤 며칠째·주당 횟수.
 *  하는 날 값 = 최근 4주 '그 업무를 한 날'의 1인 평균(없으면 빈도 표본의 하는 날 시간). 1명 기준 — 인원은 화면에서 올린다. */
const timeCadenceFor = (dateStr, t, historyData) => {
    const ckey = TIME_CAD_PREFIX + t.key;
    const c = analyzeCadence(historyData, ckey);
    if (!c || !(c.sampleDays > 0)) return null;
    if (c.overallP >= TIME_DAILY_P) return null;            // 매일 하는 업무
    const st = computeTimeTaskStats(historyData, t.key, 28);
    // 1인 기준은 최근 4주 '한 날' 평균만 쓴다(빈도 표본의 하루 값은 여러 명의 합계라 1인 기준으로 쓰면 부푼다)
    const unit = (st && st.hitAvgMinutes > 0) ? st.hitAvgMinutes : 0;
    const why = `최근 근무일 ${c.sampleDays}일 중 ${c.hits}일 진행` + (c.weeklyCount > 0 ? ` (주 ${c.weeklyCount}회꼴)` : '')
              + (c.lastDate ? ` · 마지막 진행 ${c.lastDate}` : '')
              + (unit > 0 ? ` · 하는 날 1인 ${unit}분` : '');
    const off = (source, head) => ({ minutes: 0, workers: 0, unitMinutes: unit, source,
        detail: `${head}\n${why}` + (unit > 0 ? `\n하는 날이면 [진행] 을 누르거나 인원을 올리세요(1인 ${unit}분).` : '') });
    // 오늘·지난 날은 실제로 한 날이면 하는 날이다 — 주간 배정은 '정해진 날'(실적 있는 날)을 배정 후보에서 빼므로
    //  그대로 두면 기록이 들어오는 순간 오늘이 '안 하는 날 0분'으로 바뀐다(수량형은 autoValueFor 가 실측을 먼저 본다)
    if (dateStr <= getTodayDateString() && unit > 0) {
        const day = (historyData || []).find(x => x.id === dateStr);
        if (day && cadenceDayValueOf(ckey)(day) > 0) {
            return { minutes: unit, workers: 1, unitMinutes: unit, source: 'cadence-on', detail: `이 날 기록이 있어 하는 날로 봅니다.\n${why}` };
        }
    }
    if (c.hits < CADENCE_MIN_HITS || !(unit > 0)) return off('cadence-off', '가끔 하는 업무라 0 으로 둡니다.');
    const pr = cadenceProbFor(c, dateStr);
    const plan = weekPlanFor(historyData, ckey, dateStr);
    const picked = (plan && Object.prototype.hasOwnProperty.call(plan, dateStr)) ? plan[dateStr] > 0 : (pr.p >= CADENCE_ON_P);
    const planNote = plan ? `이번 주 ${plan.__quota}회 배정 기준 · ${picked ? '이 날 배정됨' : '이 날은 미배정'}` : '';
    const head = `${planNote}${planNote ? ' ' : ''}(이 날 진행 확률 ${Math.round(pr.p * 100)}%)`;
    if (picked) return { minutes: unit, workers: 1, unitMinutes: unit, source: 'cadence-on', detail: `${head}\n${why}` };
    // 시간형은 '진행 불확실' 을 따로 두지 않는다 — '진행 시' 계산·슬랙 목록이 수량형만 본다(배지만 불확실로 뜨면 숫자와 어긋난다)
    return off('cadence-off', head + (pr.p > CADENCE_OFF_P ? ' — 할 수도 있는 날이면 [진행] 을 누르세요' : ''));
};

/** 지난 7회 업무량 평균 — 그 업무가 실제로 발생한 최근 7일(물량 > 0)의 평균.
 *  달력 기준 7일이 아니라 '발생 횟수' 기준이라, 매일 잡히지 않는 업무
 *  (전량검수·국내제작·교환반품 등)도 항상 대표값을 얻을 수 있다.
 *  오늘 이후(미래) 날짜는 실적이 아니므로 제외한다. */
const computeLast7Avg = (historyData, taskKey, occurrences = 7) => {
    const today = getTodayDateString();
    const valued = (historyData || [])
        .filter(d => d && typeof d.id === 'string' && d.id <= today)
        .filter(d => Number(d.taskQuantities?.[taskKey]) > 0)
        .sort((a, b) => b.id.localeCompare(a.id))   // 최신순
        .slice(0, occurrences);

    if (valued.length === 0) return 0;
    const sum = valued.reduce((s, d) => s + (Number(d.taskQuantities[taskKey]) || 0), 0);
    return Math.round(sum / valued.length);
};


/** 🗓️ '언제 하는 업무인가' 분석 — 매일 하지 않는 업무의 예상치를 바로잡는다.
 *
 *  기존 방식(지난 7회 평균)은 '발생한 날'만 골라 평균을 낸 뒤 그 값을 매일 넣었다.
 *  3일에 한 번 하는 업무라면 예상 총량이 3배가 된다.
 *  그래서 얼마나 자주·어느 요일에 했는지를 같이 본다.
 *
 *  모집단은 '근무 기록이 있는 날'만 쓴다. 휴무일을 미발생으로 세면 빈도가 낮게 나온다.
 */
// 대상 날짜와 무관한 계산이라 업무별로 한 번만 하면 된다.
// (인원 전망은 10일치 × 업무 수만큼 부르므로, 캐시가 없으면 전체 이력을 수백 번 훑는다)
const cadenceCache = new Map();
let cadenceCacheSig = '';

// ⚠️ 캐시 키가 ensureSimTasks() 가 갱신하는 historySigValue 다 — 이 함수를 부르는 새 경로를 만들 때는
//    앞단에서 ensureSimTasks()(또는 ensureSimLists())를 먼저 태울 것. 안 그러면 캐시가 옛 값으로 굳는다.
const analyzeCadence = (historyData, taskKey, windowWorkDays = CADENCE_PATTERN_DAYS) => {
    const today = getTodayDateString();
    // 선행관계 설정도 키에 넣는다 — 설정만 바꿨을 때 옛 통계가 굳어 보정이 안 걸린다
    // simTimeTaskDeps 는 지금 이 계산에 쓰이지 않지만(precursorOutputs 로 분리),
    // 다시 엮일 때 캐시가 굳는 쪽이 더 위험하므로 방어적으로 남겨 둔다.
    const cfgSig = JSON.stringify([State.appConfig?.simPrecursorTasks || 0,
                                   State.appConfig?.simTimeTaskDeps || 0]);
    const sig = `${historySigValue}#${windowWorkDays}#${cfgSig}`;
    if (sig !== cadenceCacheSig) { cadenceCache.clear(); cadenceCacheSig = sig; }
    if (cadenceCache.has(taskKey)) return cadenceCache.get(taskKey);
    const result = analyzeCadenceUncached(historyData, taskKey, windowWorkDays, today);
    cadenceCache.set(taskKey, result);
    return result;
};

/** 그 날 그 업무의 값 — 수량형은 처리량, 시간형('t:' + 업무명)은 근무 기록 분 합(여러 명이면 합계) */
const cadenceDayValueOf = (taskKey) => {
    if (String(taskKey).startsWith(TIME_CAD_PREFIX)) {
        const name = String(taskKey).slice(TIME_CAD_PREFIX.length);
        return (d) => (d?.workRecords || []).reduce((a, r) => a + ((r && r.task === name) ? (Number(r.duration) || 0) : 0), 0);
    }
    return (d) => Number(d?.taskQuantities?.[taskKey]) || 0;
};

const analyzeCadenceUncached = (historyData, taskKey, windowWorkDays, today) => {
    const qOf = cadenceDayValueOf(taskKey);
    const days = (historyData || [])
        .filter(d => d && typeof d.id === 'string' && d.id <= today)
        .filter(d => (d.workRecords || []).length > 0)
        .sort((a, b) => b.id.localeCompare(a.id))
        .slice(0, windowWorkDays)
        .sort((a, b) => a.id.localeCompare(b.id));      // 오래된 → 최신

    const byWd = Array.from({ length: 7 }, () => ({ total: 0, hit: 0, sum: 0 }));
    const hitDates = [];
    let hits = 0, sum = 0;

    days.forEach(d => {
        const wd = new Date(d.id + 'T00:00:00').getDay();
        if (isNaN(wd)) return;
        byWd[wd].total++;
        const q = qOf(d);
        if (q > 0) {
            byWd[wd].hit++; byWd[wd].sum += q;
            hits++; sum += q;
            hitDates.push(d.id);
        }
    });

    if (hits === 0) return null;
    const avgQty = Math.round(sum / hits);
    const overallP = days.length > 0 ? hits / days.length : 0;

    // 발생 간격은 '근무일' 기준으로 센다.
    // 달력 날짜로 세면 주말이 낀 구간만 2일씩 길어져, 규칙적으로 하는 업무도
    // 불규칙해 보인다(3근무일 주기가 3·3·5일로 흩어진다).
    const hitIdx = [];
    days.forEach((d, i) => { if ((qOf(d)) > 0) hitIdx.push(i); });
    const gaps = [];
    for (let i = 1; i < hitIdx.length; i++) gaps.push(hitIdx[i] - hitIdx[i - 1]);
    const sorted = [...gaps].sort((x, y) => x - y);
    const medianGap = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    // 간격이 고른가 — 절반 이상이 가운데값 ±1 안에 들면 규칙적으로 본다
    const nearMedian = gaps.filter(g => Math.abs(g - medianGap) <= 1).length;
    const regular = gaps.length >= 3 && nearMedian / gaps.length >= 0.6 && medianGap >= 2;

    // 하는 날 기준 물량 — 평균은 한 번 크게 한 날에 끌려간다. 중앙값을 기준으로 쓴다.
    const med = (arr) => {
        const v = arr.filter(x => x > 0).sort((x, y) => x - y);
        return v.length ? Math.round(v[Math.floor(v.length / 2)]) : 0;
    };
    const hitQtys = days.map(d => qOf(d)).filter(q => q > 0);
    // 하는 날 물량 — '최근 5회 평균'. 한 번 크게 한 날은 그 5회 중앙값의 2배로 눌러서 넣는다.
    //   · 중앙값만 쓰면 물량이 오르는 추세를 못 따라가 계획이 꾸준히 12% 적게 잡혔다(실측).
    //   · 평균만 쓰면 하루 튄 날에 끌려간다 → 상한을 씌워 둘을 절충(검증: 편향 -12% → -5%).
    const 하는날물량 = (qtys) => {
        const last = qtys.slice(-CADENCE_QTY_HITS);
        const cap = med(last);
        return (last.length >= 3
            ? Math.round(last.reduce((a, q) => a + Math.min(q, cap > 0 ? cap * 2 : q), 0) / last.length)
            : 0) || med(qtys) || avgQty;
    };
    const dayQty = 하는날물량(hitQtys);

    // 🛌 연휴 직후 날을 뺀 '평소 하는 날 물량' — **밀림 보정의 기준값 전용**이다.
    //    dayQty 는 최근 5회 평균이라, 지난 연휴 직후 폭증한 날이 그 5회 안에 들면 이미 부풀어
    //    있다. 거기에 또 배수를 곱하면 같은 밀림을 두 번 센다
    //    (예: 평소 1,200 · 추석 직후 1,800 → dayQty 1,320 → ×1.6 = 2,112 로 +17% 과대).
    //    배우는 쪽(learnCarryPerOffDay)이 같은 이유로 연휴 날을 빼는 것과 짝을 맞춘다.
    //    ⚠️ dayQty 자체는 바꾸지 않는다 — weekPlanFor·picked 판정이 그 값을 쓰고 있다.
    const cleanQtys = days
        .filter(d => excessOffDays(d.id, isOffDay) === 0)
        .map(d => qOf(d))
        .filter(q => q > 0);
    // 표본이 모자라면 평소값을 못 낸다 → dayQty 를 쓴다(보정이 과해지는 쪽보다 낫다)
    const dayQtyClean = cleanQtys.length >= 3 ? 하는날물량(cleanQtys) : dayQty;

    // 연속성(해저드) — '마지막 진행 후 n 근무일째'에 다시 할 확률.
    // 실측: 채우기는 어제 했으면 75%, 이틀 쉬면 10%, 사흘 쉬면 86% — 며칠 몰아서 하고 쉬는 모양이라
    // 요일이나 고정 주기만으로는 잡히지 않는다.
    const hazard = {};
    let since = null;
    days.forEach(d => {
        const q = qOf(d);
        if (since != null) {
            const k = Math.min(since, HAZARD_MAX_GAP);
            if (!hazard[k]) hazard[k] = { hit: 0, total: 0 };
            hazard[k].total++;
            if (q > 0) hazard[k].hit++;
        }
        if (q > 0) since = 1;
        else if (since != null) since++;
    });

    // 🔁 선행 업무 신호 — 전 근무일의 사전작업 상태별 진행률.
    //    'ready' = 사전작업만 하고 그날 출고가 없던 날(준비해 둔 물건이 다음날 나간다)
    //    'with'  = 사전작업도 하고 출고도 있던 날 / 'none' = 사전작업이 없던 날
    const preKeys = precursorTasks(taskKey);
    const precursor = {};
    if (preKeys.length > 0) {
        const outKeys = precursorOutputs(preKeys);
        for (let i = 1; i < days.length; i++) {
            const st = precursorStateOfDay(days[i - 1], preKeys, outKeys);
            if (!precursor[st]) precursor[st] = { hit: 0, total: 0 };
            precursor[st].total++;
            if ((qOf(days[i])) > 0) precursor[st].hit++;
        }
    }
    // 🚫 '사전작업 없음 → 다음날 출고 없음' 판정용 — 최근 '사전작업 없는 다음날' 중 출고한 날(js/lib/cadence-gate.js).
    //    전 근무일이 '다 적힌 날'(dayLooksRecorded — 대상일 판정과 같은 기준)일 때만 센다.
    const noneNext = noneNextStats(preKeys.length > 0
        ? noneNextObs(days, { taskKey, preKeys, outKeys: precursorOutputs(preKeys), today }) : []);

    // 주당 진행 횟수 — 주간 총량(= 며칠에 몰아넣을지)의 기준
    const perWeek = {};
    days.forEach(d => {
        const wk = isoWeekKey(d.id);
        if (!wk) return;
        if (!perWeek[wk]) perWeek[wk] = 0;
        if ((qOf(d)) > 0) perWeek[wk]++;
    });
    const weekCounts = Object.values(perWeek).sort((x, y) => x - y);
    const weeklyCount = weekCounts.length ? weekCounts[Math.floor(weekCounts.length / 2)] : 0;

    return {
        taskKey, precursor, noneNext,
        days, hits, avgQty, dayQty, dayQtyClean, overallP, byWd, hitDates, hitIdx, hazard, weeklyCount,
        lastDate: hitDates[hitDates.length - 1] || null,
        medianGap, regular, sampleDays: days.length
    };
};

/** 하루의 선행 업무 상태 — 'ready' | 'with' | 'none' (소요시간을 안 적은 날도 '한 날' — 규칙은 js/lib/cadence-gate.js) */
const precursorStateOfDay = precursorStateOfDayLib;

/** 그 날 기록이 대개 다 적혔는가 — '오늘'은 아직 입력 중일 수 있어서,
 *  사전작업 기록이 없다는 것만으로 '안 했다'고 단정하기 전에 확인한다.
 *  최근 근무일 기록 건수 중앙값의 절반을 넘으면 다 적힌 날로 본다. */
const dayLooksRecorded = (day, c) => looksRecorded(day, c?.days);   // 규칙은 js/lib/cadence-gate.js

/** 대상일의 '전 근무일' 기록 — 창 안의 날짜는 학습과 같은 정의(이력상 직전 기록일)를 쓴다.
 *  두 정의가 갈리면(예: 토요일 근무 기록) 배운 것과 다른 날을 보고 조용히 틀린다. 기록이 없으면 undefined. */
const precursorPrevDay = (c, dateStr) => {
    const i = c.days.findIndex(d => d.id === dateStr);
    return (i > 0) ? c.days[i - 1] : c.days.find(d => d.id === prevWorkingDay(dateStr));
};

/** 🚫 '전 근무일 사전작업 없음 → 출고 없음' 판정(규칙은 js/lib/cadence-gate.js). { off, reason, prevId }.
 *  저장해 둔 예정 시간으로 낸 'none'(기록 없는 미래 날짜)에는 걸지 않는다 — '기록이 다 적힌 날'이 아니다. */
const precursorGateFor = (c, dateStr, pre = precursorStateFor(c, dateStr)) => {
    const prev = (pre === 'none') ? precursorPrevDay(c, dateStr) : null;
    let transmitted = false;
    if (prev && transmitByDate) {
        // 전 근무일 ~ 대상일 전날(사이 쉬는 날 포함)에 이 업무 전송이 하나라도 있으면 막지 않는다(ship-transmit.js 의 '판단 불가' 구간)
        const srcs = TRANSMIT_SOURCES[transmitTaskIdOf(c.taskKey, State.appConfig)] || [];
        transmitted = Object.keys(transmitByDate).some(d => d >= prev.id && d < dateStr
            && srcs.reduce((a, k) => a + (Number(transmitByDate[d]?.[k]) || 0), 0) > 0);
    }
    // 전 근무일이 '오늘'이면 아직 기록 중이다 — 하루 일이 거의 끝난 17:30 이후에만 판정한다(오후 중간에 내일 출고를 0 으로 단정하지 않게)
    const prevIsToday = !!prev && prev.id >= getTodayDateString();
    const lateEnough = (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes() >= 17 * 60 + 30; })();
    const g = precursorOffGate({ pre, prevRecorded: !!prev && (!prevIsToday || lateEnough) && dayLooksRecorded(prev, c),
                                 noneStats: c.noneNext, transmittedOnPrev: transmitted });
    return { ...g, prevId: prev?.id || null };
};

/** 대상일의 선행 업무 상태 — 전 근무일 기록(또는 저장해 둔 예정 시간)으로 판단.
 *  모르면 null 을 돌려 보정하지 않는다. 계산된 예상 사전작업 시간은 쓰지 않는다
 *  (사전작업 예상이 다음날 물량에서 나오므로, 그걸 되먹이면 자기 예상을 근거로 삼게 된다). */
const precursorStateFor = (c, dateStr) => {
    const preKeys = precursorTasks(c?.taskKey);
    if (preKeys.length === 0 || !Array.isArray(c?.days)) return null;
    const outKeys = precursorOutputs(preKeys);
    const today = getTodayDateString();

    const prev = precursorPrevDay(c, dateStr);
    if (prev) {
        const st = precursorStateOfDay(prev, preKeys, outKeys);
        // 오늘은 아직 안 끝난 날일 수 있다 — 기록이 덜 쌓였으면 '안 했다'로 단정하지 않는다.
        // (오전에 단정하면 내일 출고가 0이 되고, 그 0 때문에 오늘 사전작업도 0분이 된다)
        if (st === 'none' && prev.id >= today && !dayLooksRecorded(prev, c)) return null;
        // 'ready'(준비만 하고 출고 없음)는 '출고 물량이 0' 을 근거로 한다.
        // 오늘 물량이 아직 안 들어왔으면 'ready' 인지 'with' 인지 가를 수 없다 —
        // 여기서 'ready' 로 단정하면 내일이 '출고 확정'이 되어, 오늘과 내일에 이중으로 배정된다.
        if (st === 'ready' && prev.id >= today
            && !outKeys.every(k => qtyZeroConfirmed(prev, k))) return null;
        return st;
    }

    // 기록이 없는 미래 날짜 — 저장해 둔 예정 시간이 있으면 그것으로 판단한다
    const pw = prevWorkingDay(dateStr);
    let saved = null;
    preKeys.forEach(k => {
        const v = getPlannedTime(pw, k);
        // workers 0 으로 저장한 값은 '그날은 안 함'이다(같은 파일 autoTimeValueFor 의 정의)
        if (v) saved = (saved || 0) + (v.workers > 0 ? v.minutes : 0);
    });
    if (saved == null) return null;
    if (!(saved > 0)) return 'none';
    // 물량 예정값이 하나라도 비어 있으면 'ready'(= 출고 확정 신호)와 'with' 를 가를 수 없다.
    // 안 넣은 날을 'ready' 로 읽으면 '준비만 한 날'로 오해해 다음날을 강제 배정한다.
    let out = 0, known = true;
    outKeys.forEach(k => { const pl = getPlanned(pw, k); if (pl == null) known = false; else out += Number(pl) || 0; });
    if (!known) return null;
    return out > 0 ? 'with' : 'ready';
};

/** 'YYYY-Www' — 주당 진행 횟수를 세기 위한 주 구분(월요일 시작) */
const isoWeekKey = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    const day = (d.getDay() + 6) % 7;                 // 월=0
    d.setDate(d.getDate() - day);
    return ymd(d);
};

/** 마지막 진행일부터 대상일까지 '근무일'이 몇 번 지났는지.
 *  과거 구간은 실제 근무 기록으로 세고, 오늘 이후는 평일(월~금)로 어림한다.
 *  (앞으로의 휴무일은 알 수 없으므로) */
const workdaysBetween = (c, dateStr) => {
    const idx = c.days.findIndex(d => d.id === c.lastDate);
    if (idx < 0) return null;

    const inList = c.days.findIndex(d => d.id === dateStr);
    if (inList >= 0) return inList - idx;               // 대상일이 과거 근무일이면 그대로

    const lastKnown = c.days[c.days.length - 1];
    if (!lastKnown || dateStr <= lastKnown.id) return null;

    let n = (c.days.length - 1) - idx;                  // 마지막 진행일 → 마지막 기록일
    const cur = new Date(lastKnown.id + 'T00:00:00');
    const end = new Date(dateStr + 'T00:00:00');
    if (isNaN(cur.getTime()) || isNaN(end.getTime())) return null;
    while (cur < end) {
        cur.setDate(cur.getDate() + 1);
        if (!isOffDay(ymd(cur))) n++;                   // 주말·공휴일은 세지 않는다
    }
    return n;
};

/** 위 분석을 바탕으로 대상일의 예상 물량을 낸다.
 *  반환 { value, source, detail } — source 는 배지 문구에 그대로 쓰인다.
 */
/** 그날 이 업무를 진행할 확률 — 요일 성향 × 연속성(마지막 진행 후 며칠째).
 *  표본이 적은 쪽은 전체 빈도로 부드럽게 눌러(스무딩) 튀지 않게 한다. */
const cadenceProbFor = (c, dateStr) => {
    const base = c.overallP || 0;
    const wd = new Date(dateStr + 'T00:00:00').getDay();
    const w = (!isNaN(wd) && c.byWd[wd]) ? c.byWd[wd] : null;

    // 요일 성향 (표본 3일 이상일 때만, 전체 빈도 쪽으로 2일치 스무딩)
    let p = (w && w.total >= 3) ? (w.hit + base * 2) / (w.total + 2) : base;

    // 연속성 보정 — 같은 기간의 기본 빈도 대비 몇 배인지로 반영
    const elapsed = workdaysBetween(c, dateStr);
    if (elapsed != null && elapsed > 0 && base > 0) {
        const h = c.hazard[Math.min(elapsed, HAZARD_MAX_GAP)];
        // 표본 기준을 창 길이에 맞춘다(40근무일이면 10일) + 스무딩을 키워 1건 차이로 판정이 뒤집히지 않게
        if (h && h.total >= Math.max(8, Math.round(c.sampleDays / 4))) {
            const hp = (h.hit + base * 3) / (h.total + 3);
            p = p * (hp / base);
        }
    }

    // 🔁 선행 업무 보정 — 전 근무일에 사전작업을 했는지. 연속성과 같은 방식(기본 빈도 대비 배율).
    const pre = precursorStateFor(c, dateStr);
    let sure = false;
    if (pre && base > 0) {
        const ps = c.precursor?.[pre];
        if (ps && ps.total >= PRECURSOR_MIN_TOTAL) {
            const pp = (ps.hit + base * 3) / (ps.total + 3);
            p = p * (pp / base);
        }
        // 준비만 하고 출고가 없던 날 다음은 반례 없이 항상 나갔다 → 확정으로 본다
        if (pre === 'ready' && ps && ps.total >= PRECURSOR_SURE_MIN && ps.hit === ps.total) {
            sure = true;
            p = Math.max(p, 0.95);
        }
    }
    // 🚫 그 반대쪽 — 다 적힌 전 근무일에 사전작업이 없었으면 출고 없음(반례가 쌓이면 저절로 꺼진다)
    const gate = (pre === 'none') ? precursorGateFor(c, dateStr, pre) : null;
    const sureOff = !!gate?.off;
    if (sureOff) p = 0;
    return { p: Math.max(0, Math.min(1, p)), raw: p, pre, sure, sureOff };
};

/** 위 분석을 바탕으로 대상일의 예상 물량을 낸다.
 *  매일 조금씩 나눠 담지 않는다 — 하는 날엔 '하는 날 물량', 안 하는 날엔 0.
 *  애매한 날(확률 30~60%)은 0으로 두고, 결과 화면이 '진행 시' 값을 따로 보여준다.
 *  반환 { value, source, detail, dayValue, prob, uncertain }
 */
const cadenceValueFor = (historyData, taskKey, dateStr) => {
    const c = analyzeCadence(historyData, taskKey);
    // 가끔 하는 업무(최근 근무일 중 4번 미만) — 예전에는 '지난 7회 평균'을 매일 넣어 주간 총량이 몇 배로 부풀었다.
    // 0(안 하는 날)으로 두고, 하는 날 값은 '하는 날' 단추·[진행] 으로 넣게 한다(2026-11-26 사용자 요청).
    if (!c || c.hits < CADENCE_MIN_HITS) {
        const last7 = computeLast7Avg(historyData, taskKey);
        if (!(last7 > 0)) return { value: 0, source: 'last7' };   // 기록이 아예 없는 업무 — 예전과 같다
        return { value: 0, source: 'cadence-off', prob: c ? c.overallP : 0, dayValue: last7,
                 detail: (c ? `최근 근무일 ${c.sampleDays}일 중 ${c.hits}일만 진행` : '최근 근무일에 진행 기록 없음')
                       + ` — 가끔 하는 업무라 0 으로 둡니다.\n하는 날이면 [진행] 또는 옆의 하는 날 값(지난 7회 평균 ${last7.toLocaleString()}개)을 누르세요.` };
    }

    const WD_NAME = ['일', '월', '화', '수', '목', '금', '토'];
    const wd = new Date(dateStr + 'T00:00:00').getDay();
    const w = (!isNaN(wd) && c.byWd[wd]) ? c.byWd[wd] : null;
    // 🛌 연휴 밀림 — '그날 얼마나'만 올린다. '몇 번 하느냐'(weekPlanFor 의 배정 횟수)는
    //    휴일이 끼면 이미 줄어들어 있고, 여기서 또 건드리면 같은 밀림을 두 번 세게 된다.
    //    ⚠️ 과거 날짜는 소급해 바뀌면 안 되므로 오늘 이후에만.
    const 밀림 = (dateStr >= getTodayDateString() && backlogTaskSet().has(taskKey))
        ? backlogInfoFor(historyData, dateStr) : null;
    const 밀림배수 = (밀림 && 밀림.factor > 1) ? 밀림.factor : 1;
    // 밀림을 걸 때만 '연휴 직후를 뺀 평소값'을 기준으로 삼는다(이중계산 방지)
    const 기준물량 = 밀림배수 > 1 ? (c.dayQtyClean || c.dayQty) : c.dayQty;
    const dayQty = carriedQty(기준물량, 밀림배수);
    const pr = cadenceProbFor(c, dateStr);
    const p = pr.p;

    // 그 주에 '몇 번 하는 업무인지'를 지켜 고른 날인가 (설명 문구에도 쓴다)
    const plan = weekPlanFor(historyData, taskKey, dateStr);
    const picked = (plan && Object.prototype.hasOwnProperty.call(plan, dateStr))
        ? plan[dateStr] > 0 : (p >= CADENCE_ON_P);

    const elapsed = workdaysBetween(c, dateStr);
    // 확정(sure)이고 실제로 배정된 날만 '확정'이라고 쓴다.
    // 확정 신호라도 주간 배정 한도(+1회)에 걸려 잘릴 수 있어, 그 경우는 잘렸다고 밝힌다.
    const sureNote = !pr.sure ? ''
        : (picked ? ' → 이 날 출고 확정' : ' → 확정 신호이지만 주간 배정 한도로 이 날은 미배정');
    const PRE_NOTE = {
        ready: '전 근무일에 사전작업만 하고 출고가 없었음' + sureNote,
        with:  '전 근무일에 사전작업 있었음',
        none:  '전 근무일에 사전작업 없었음'
    };
    // 🚫 '사전작업 없음 → 출고 없음' — 맨 앞에 근거(최근 관찰 중 반례 수)를 쓴다
    const offNote = pr.sureOff
        ? `전 근무일 사전작업 없음 → 출고 없음 (최근 '사전작업 없는 다음날' ${c.noneNext.total}번 중 출고 ${c.noneNext.hit}번)`
          + '\n출고한다면 칸에 직접 물량을 넣으세요.\n'
        : '';
    const why = [
        `최근 근무일 ${c.sampleDays}일 중 ${c.hits}일 진행` + (c.weeklyCount > 0 ? ` (주 ${c.weeklyCount}회꼴)` : ''),
        (w && w.total >= 3) ? `${WD_NAME[wd]}요일은 ${w.hit}/${w.total}회` : null,
        (c.lastDate && elapsed != null) ? `마지막 진행 ${c.lastDate} (그 뒤 ${elapsed}근무일째)` : null,
        `하는 날은 ${기준물량.toLocaleString()}개`,   // 이력에서 배운 값 — 밀림 보정 전
        pr.pre ? PRE_NOTE[pr.pre] : null
    ].filter(Boolean).join(' · ');
    const planNote = plan
        ? `이번 주 ${plan.__quota}회 배정 기준 · ${picked ? '이 날 배정됨' : '이 날은 미배정'}`
        : `진행 확률 ${Math.round(p * 100)}%`;
    // 밀림이 걸렸으면 **맨 앞에** 쓴다 — 사람이 먼저 볼 것은 '왜 평소보다 큰가'다
    const 밀림글 = 밀림배수 > 1
        ? carryReason(밀림, { holidayName: precedingHolidayName(dateStr), dow: wd,
                             baseValue: 기준물량, finalValue: dayQty })
          // ⚠️ 비율은 국내배송 실적에서 구한 **팀 공통값**이다. 이 업무 자체로 재면
          //    '월·화·수 중심' 같은 요일 편성이 밀림으로 오인돼 과대 추정된다(표본도 모자라다).
          //    화면에 '이 업무를 비교해 구했다'로 읽히면 안 되므로 출처를 밝힌다.
          + `\n${carrySourceNote(밀림.learned, { fromTask: tName(TASK.domestic) })}\n`
        : '';
    const detail = `${밀림글}${planNote} (이 날 진행 확률 ${Math.round(p * 100)}%)
${why}`;

    if (pr.sureOff) {
        return { value: 0, source: 'cadence-off', prob: 0, dayValue: dayQty, detail: offNote + detail };
    }
    if (picked) {
        return { value: dayQty, source: 밀림배수 > 1 ? 'cadence-carry' : 'cadence-on',
                 prob: p, dayValue: dayQty, detail };
    }
    if (p <= CADENCE_OFF_P) {
        return { value: 0, source: 'cadence-off', prob: p, dayValue: dayQty, detail };
    }
    // 고르진 않았지만 가능성이 남은 날 — 0 으로 두되 '진행 시' 계산에 쓰도록 표시해 둔다
    return { value: 0, source: 'cadence-maybe', prob: p, dayValue: dayQty, uncertain: true, detail };
};

/** 달력 요일(0~6). 평소 주말보다 더 쉬고 나온 첫 근무일은 월요일(1)로 본다 */
const restAwareDow = (id) => excessOffDays(id, isOffDay) > 0 ? 1 : new Date(id + 'T00:00:00').getDay();

/** 📆 매일 하는 업무(교환반품, 2026-12-17 사용자 결정) — 근무일마다 그 요일의 하루치를 넣는다.
 *  진행 빈도·확률·주간 배정은 보지 않는다(출처 'daily' 는 보정의 진행 판정 PRESENCE_SOURCES 에도 없다).
 *  하루 값 = 최근 5회 수준 × 요일 비율(js/lib/weekday-qty.js — 월요일 많고 화요일 적음). 주말은 0(공휴일은 부르는 쪽이 먼저 0).
 *  연휴 뒤 첫 근무일은 월요일 비율로 본다(쉬는 동안 쌓인 몫 — 2026-10-06 화 138개). 그래서 연휴 밀림 배수(forecastBacklogTasks)는 걸지 않는다.
 *  usual = 그 요일의 평소 값 — 접기 판정이 요일 차이를 '평소와 다름' 으로 띄우지 않게 한다. */
const dailyValueFor = (historyData, taskKey, dateStr) => {
    const today = getTodayDateString();
    // 오늘은 물량이 들어오는 중일 수 있다 — 하루 일이 거의 끝난 17:30 이후에만 평균에 넣는다(precursorGateFor 와 같은 기준)
    const n = new Date(), lateEnough = n.getHours() * 60 + n.getMinutes() >= 17 * 60 + 30;
    const r = weekdayQty((historyData || [])
        .filter(d => d && typeof d.id === 'string' && (d.id < today || (d.id === today && lateEnough)) && (d.workRecords || []).length > 0)
        .map(d => ({ id: d.id, qty: Number(d.taskQuantities?.[taskKey]) || 0 })), dateStr, { kindOf: restAwareDow });
    const base = r ? r.value : computeLast7Avg(historyData, taskKey);
    if (isWeekendDate(dateStr)) {
        return { value: 0, source: 'weekend-off', dayValue: base, detail: '주말이라 0 으로 둡니다. 출근해서 작업한다면 직접 물량을 넣으세요.' };
    }
    const afterRest = excessOffDays(dateStr, isOffDay) > 0;
    const dowText = afterRest ? '연휴 뒤 첫 근무일이라 월요일처럼' : ['일', '월', '화', '수', '목', '금', '토'][restAwareDow(dateStr)] + '요일은';
    const why = '매일 하는 업무'
        + (r ? ` · 최근 하루 평균 ${r.level.toLocaleString()}개(요일 차이를 뺀 값)`
             + (r.factor !== 1 ? ` · ${dowText} 평균의 ${Math.round(r.factor * 100)}%(최근 ${r.n}번 기준)` : '') : '');
    return { value: base, source: 'daily', usual: base, detail: why };
};

/** 📅 그 주에 '몇 번 하는 업무인지'를 지켜, 유력한 날에만 물량을 넣는다.
 *  하루만 떼어 확률로 보면 빈도 70~85% 업무가 거의 매일 잡혀 주간 총량이 부풀려진다.
 *  이미 진행했거나(지난 날 실적) 예정 물량이 저장된 날은 그 횟수를 빼고 남은 만큼만 배치한다.
 *  반환: { 날짜: 물량 } — 후보가 아닌 날(주말·공휴일 등)도 0 으로 채워 키는 항상 있다. */
const cadenceWeekPlan = (historyData, taskKey, dates, fixedInfo = null) => {
    const c = analyzeCadence(historyData, taskKey);
    if (!c || c.hits < CADENCE_MIN_HITS) return null;

    // 후보 = 쉬는 날(주말·공휴일)이 아닌 날. 그 요일에 실제로 한 적이 있으면 주말도 후보.
    const isCand = (d) => {
        const wd = new Date(d + 'T00:00:00').getDay();
        return !isOffDay(d) || !!(c.byWd[wd] && c.byWd[wd].hit > 0);
    };
    const cand = dates.filter(isCand);
    if (cand.length === 0) return null;

    const fixed = fixedInfo || { dates: new Set(), done: 0 };
    // 이번 기간에 몇 번 할 업무인가 → 이미 확정된 횟수를 뺀 나머지만 배치
    const quota = Math.round(c.overallP * cand.length);
    const remain = Math.max(0, Math.min(cand.length, quota - fixed.done));

    const open = cand.filter(d => !fixed.dates.has(d))
        .map(d => ({ date: d, ...cadenceProbFor(c, d) }))
        .sort((a, b) => (b.raw - a.raw) || a.date.localeCompare(b.date));

    // 🔁 전 근무일에 사전작업만 하고 출고가 없던 날은 먼저 배정한다.
    //    다만 주간 총량이 무너지지 않게, 주 배정 횟수를 최대 1회까지만 넘긴다
    //    (이 함수가 있는 이유가 '확률로만 보면 주간 총량이 부푼다'는 것이므로).
    const sure = open.filter(x => x.sure);
    const sureLimit = Math.min(sure.length, remain + 1);
    const sureOn = sure.slice(0, sureLimit);
    const on = new Set(sureOn.map(x => x.date));
    const slots = Math.max(0, remain - sureOn.length);
    // 🚫 '사전작업 없음 → 출고 없음' 날은 배정하지 않는다. 배정 횟수(quota)는 원래 후보로 세므로 남은 날로 옮겨 간다.
    open.filter(x => !x.sure && !x.sureOff).slice(0, slots).forEach(x => on.add(x.date));

    const out = {};
    dates.forEach(d => { out[d] = on.has(d) ? c.dayQty : 0; });
    out.__quota = quota;          // 화면 설명용(배지 문구)
    out.__remain = remain;
    return out;
};

/** 대상일이 속한 주(월~일)의 배치표. 모든 화면이 이 한 곳을 거쳐 같은 답을 쓴다.
 *  같은 주는 한 번만 계산한다(이력·예정 물량이 바뀌면 자동으로 다시 계산). */
const weekPlanMemo = new Map();
const weekPlanFor = (historyData, taskKey, dateStr) => {
    const wk = isoWeekKey(dateStr);
    if (!wk) return null;

    // 그 주 7일을 통째로 본다(대상일이 주말이어도 키가 빠지지 않게)
    const dates = Array.from({ length: 7 }, (_, i) => addDays(wk, i));

    // 이미 값이 정해진 날 — 지난 날의 실적, 오늘 실측, 저장해 둔 예정 물량
    // ⚠️ '오늘'은 문서가 생겼다는 것만으로 정해진 날이 아니다. 근무 기록이 들어오면 문서가 만들어지는데,
    //    물량은 보통 한참 뒤에 넣는다. 그 사이 0 을 '정해진 값'으로 보면 오늘이 주 배정에서 아예
    //    빠져 아침 계획이 통째로 0 이 된다(실측: 빈도형 7개 합계 하루 약 1,600개가 사라졌다).
    //    그래서 오늘은 '물량이 들어왔거나 0 으로 확정된 경우'에만 정해진 날로 본다.
    const today = getTodayDateString();
    const fixedDates = new Set();
    let done = 0;
    const isTime = String(taskKey).startsWith(TIME_CAD_PREFIX);
    const timeName = isTime ? String(taskKey).slice(TIME_CAD_PREFIX.length) : '';
    const qOf = cadenceDayValueOf(taskKey);
    const fixedKey = dates.map(d => {
        let v = null;
        if (d <= today) {
            const day = (historyData || []).find(x => x.id === d);
            if (day) {
                const q = Math.round(qOf(day));
                // 시간형 오늘은 기록이 들어온 경우만(아직 안 했을 수 있다 — 0 을 정해진 값으로 보지 않는다)
                if (d < today || q > 0 || (!isTime && qtyZeroConfirmed(day, taskKey))) v = q;
            }
        }
        if (isTime) {
            // 저장해 둔 예정 시간 — 0명은 '그날 안 함'(autoTimeValueFor 와 같은 정의)
            if (v == null) { const pt = getPlannedTime(d, timeName); if (pt) v = pt.workers > 0 ? Math.round(Number(pt.minutes) || 0) : 0; }
            if (v != null) { fixedDates.add(d); if (v > 0) done++; }
            return v == null ? '' : String(v);
        }
        // 📤 전송값은 예정 물량보다 앞선다(autoValueFor 와 같은 순서) — 값이 fixedKey 에 들어가 캐시도 같이 바뀐다
        if (v == null) { const tr = transmitFor(d, taskKey, historyData) || transmitNoneForDate(d, taskKey, historyData); if (tr) v = tr.value; }
        if (v == null) { const pl = getPlanned(d, taskKey); if (pl != null) v = Math.round(pl); }
        if (v != null) { fixedDates.add(d); if (v > 0) done++; }
        return v == null ? '' : String(v);
    }).join(',');

    // 전 근무일의 사전작업 상태도 키에 넣는다 — 그 값이 바뀌면 배치가 달라진다
    const c0 = analyzeCadence(historyData, taskKey);
    // '출고 없음' 판정(전송값·기록 다 적힘 여부로 바뀐다)도 같이 넣는다
    const preKey = c0 ? dates.map(d => {
        const st = precursorStateFor(c0, d);
        return (st || '-')[0] + (st === 'none' && precursorGateFor(c0, d, st).off ? '!' : '');
    }).join('') : '';
    const memoKey = `${historySigValue}#${taskKey}#${wk}#${fixedKey}#${preKey}`;
    if (weekPlanMemo.has(memoKey)) return weekPlanMemo.get(memoKey);
    if (weekPlanMemo.size > 400) weekPlanMemo.clear();

    const plan = cadenceWeekPlan(historyData, taskKey, dates, { dates: fixedDates, done });
    weekPlanMemo.set(memoKey, plan);
    return plan;
};

// ───────────────────────────────────────────────────────────
// 🛌 휴일 다음 첫 근무일의 '밀린 물량'
// ───────────────────────────────────────────────────────────
//  국내배송 AI 예측은 요일평균(dowAvg)이 뼈대다. 요일평균은 '월요일은 원래 크다'는 형태로
//  **주말 밀림을 이미 품고 있지만 공휴일은 전혀 모른다** — 연휴 다음 화요일을 평범한 화요일로
//  예측한다. 그 차이만 메운다. 규칙 자체는 js/lib/backlog-carry.js 에 있고 테스트가 붙어 있다.
//
//  ⚠️ 보정은 **국내배송(ai 모드) 한 곳에만** 건다. 다른 업무는 이미 휴일을 알고 있다 —
//     cadence 는 간격을 근무일로 세고(workdaysBetween), 주 배정량도 그 주의 근무일 수로 줄인다.
//     중국제작은 입고일정 시트의 실제 도착일, 상.하차는 prevWorkingDay 의 출고량이다.
//     여기에 배수를 더 곱하면 같은 밀림을 두 번 센다.
const BACKLOG_SAMPLE_DAYS = 90;   // AI 예측(splitHistoryForPrediction)이 보는 창과 같게 맞춘다

/** 관리자 설정으로 바꿀 수 있는 기본 밀림 비율(쉬는 날 하루당). 0~1 밖의 값은 무시한다. */
const carryFallback = () => {
    const v = Number(State.appConfig?.forecastBacklogCarryPerOffDay);
    return (Number.isFinite(v) && v >= 0 && v <= 1) ? v : DEFAULT_CARRY;
};

/** 🎯 밀림 보정을 걸 업무. 설정값 forecastBacklogTasks(업무명 배열)로 바꾼다.
 *  ⚠️ EVIDENCE_MODES(입고일정 기반) 업무는 설정에 적혀 있어도 뺀다 —
 *     그 값은 시트의 실제 도착일이라 배수를 곱하면 없는 물건을 만든다. */
let warnedBacklogShape = false, warnedBacklogDrop = '';
const backlogTaskSet = () => {
    const set = resolveBacklogTasks(State.appConfig?.forecastBacklogTasks, {
        cfg: State.appConfig,   // 기본값(업무 id)을 지금 이름으로
        onBadConfig: (v) => {
            if (warnedBacklogShape) return;
            warnedBacklogShape = true;
            console.warn('forecastBacklogTasks 는 업무명 배열이어야 합니다. 기본값을 씁니다:', v);
        }
    });

    // 보정하면 안 되는 업무를 걷어낸다. 두 종류이고 이유가 다르다.
    const 뺀것 = [];
    SIM_TASKS.forEach(t => {
        if (!set.has(t.key)) return;
        if (!EVIDENCE_MODES.has(parseAutoMode(t.auto).mode)) return;
        set.delete(t.key);
        뺀것.push(`${t.key}(입고일정 기준 — 곱하면 실제로 오지 않는 물량이 생긴다)`);
    });
    // 출고 업무: 다음 근무일 '상.하차'가 전 근무일 출고량을 상차 재료로 쓴다.
    //   여기를 올리면 그 상차분도 같이 올라 **같은 밀림을 두 번 센다.**
    loadoutSourceTasks().forEach(k => {
        if (!set.has(k)) return;
        set.delete(k);
        뺀것.push(`${k}(다음날 상.하차 상차분이 같이 올라 두 번 셈)`);
    });

    const 키 = 뺀것.join('|');
    if (키 && 키 !== warnedBacklogDrop) {
        warnedBacklogDrop = 키;
        console.warn('[연휴 밀림] 다음 업무는 보정 대상에서 뺐습니다 — ' + 뺀것.join(' · '));
    }
    return set;
};

/** 결과를 바꾸는 설정값 — 캐시 키에 함께 넣는다(이력이 안 바뀌어도 설정은 바뀐다) */
// ⚠️ 업무 목록은 여기 넣지 않는다 — 이 캐시가 담는 값(factor·carry·learned)은 달력과
//    설정 두 개에만 좌우되고 목록과 무관하다. 넣으면 호출마다 SIM_TASKS 를 훑고,
//    ensureSimTasks() 가 목록을 갱신할 때마다 캐시가 통째로 버려진다.
//    목록은 쓰는 쪽(cadenceValueFor·estimatedValueFor)이 매번 직접 확인한다.
const backlogCfgSig = () => `${State.appConfig?.forecastBacklogEnabled === false ? 'off' : 'on'}`
    + `#${carryFallback()}`;

let backlogCarryCache = null, backlogCarrySig = '';
/** 하루당 밀림 비율 — 이력 전체를 훑으므로 이력 서명으로 캐시한다
 *  (10일 전망·주간 표가 날짜마다 부른다). */
const domesticCarry = (historyData) => {
    const sig = `${historySigValue}#${backlogCfgSig()}`;
    if (backlogCarrySig === sig && backlogCarryCache) return backlogCarryCache;
    const today = getTodayDateString();
    // 예측이 쓰는 지표와 같은 값으로 배워야 비율이 맞는다(카페24 = 국내배송 물량)
    const deliveryOf = channelScope('cafe24').deliveryOf;
    const samples = (historyData || [])
        .filter(d => d && typeof d.id === 'string' && d.id < today)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(-BACKLOG_SAMPLE_DAYS)
        .map(d => ({ date: d.id, value: Number(deliveryOf(d)) || 0 }));
    backlogCarryCache = learnCarryPerOffDay(samples, isOffDay, { fallback: carryFallback() });
    backlogCarrySig = sig;
    return backlogCarryCache;
};

let backlogInfoCache = new Map(), backlogInfoSig = '';
/** 대상일의 밀림 보정값. 평소와 같은 날이면 factor = 1 (아무것도 바꾸지 않는다). */
const backlogInfoFor = (historyData, dateStr) => {
    const sig = `${historySigValue}#${backlogCfgSig()}`;
    if (backlogInfoSig !== sig) { backlogInfoCache = new Map(); backlogInfoSig = sig; }
    if (backlogInfoCache.has(dateStr)) return backlogInfoCache.get(dateStr);
    let out;
    if (State.appConfig?.forecastBacklogEnabled === false) {
        out = { factor: 1, excess: 0, gap: 0, carry: 0, learned: null };
    } else {
        const learned = domesticCarry(historyData);
        out = { ...backlogFactor(dateStr, isOffDay, learned.carry), learned };
    }
    backlogInfoCache.set(dateStr, out);
    return out;
};

/** 미래 날짜의 국내배송 AI 예측값. 과거이면 실측치 사용.
 *  휴일 다음 첫 근무일이면 쉬는 동안 쌓인 몫을 더한다(실측에는 곱하지 않는다). */
const getAIPredictedDomestic = (historyData, dateStr) => {
    const today = getTodayDateString();
    const tD = new Date(today + 'T00:00:00');
    const xD = new Date(dateStr + 'T00:00:00');
    if (isNaN(xD.getTime()) || isNaN(tD.getTime())) return 0;
    const diff = Math.round((xD - tD) / 86400000);

    // 과거: 실측값 그대로
    const domesticKey = tName(TASK.domestic);
    if (diff < 0) {
        const day = (historyData || []).find(d => d.id === dateStr);
        return Number(tQty(day?.taskQuantities, TASK.domestic)) || 0;
    }
    if (diff > 30) return 0; // 너무 먼 미래는 신뢰도 낮음

    // 🛌 쉬는 동안 쌓인 몫. 추정값에만 곱한다 — 실측은 이미 일어난 일이라 손대지 않는다.
    const bump = (v) => {
        const q = Math.round(Number(v) || 0);
        if (q <= 0) return q;
        if (!backlogTaskSet().has(domesticKey)) return q;
        return carriedQty(q, backlogInfoFor(historyData, dateStr).factor);
    };

    // ⚠️ 반드시 일반배송(카페24) 스코프로 예측해야 delivery가 '국내배송' 물량이 된다.
    //    스코프를 생략하면 전 채널 물량 합계가 나와 시뮬레이션 값이 부풀려진다.
    const result = predictFutureTrends(historyData, Math.max(14, diff || 1), channelScope('cafe24'));

    if (diff === 0) {
        // 오늘: 이미 입력된 실측이 있으면 그 값, 없으면 실적 예측의 '오늘 예측값'.
        // (예전엔 실측만 봐서, 물량 입력 전인 오전에는 항상 0 → 칸이 비어 있었다)
        const day = (historyData || []).find(d => d.id === dateStr);
        const actual = Number(tQty(day?.taskQuantities, TASK.domestic)) || 0;
        if (actual > 0) return actual;
        const todayPred = result?.prediction?.today?.predictedDel;
        if (todayPred > 0) return bump(todayPred);
        return bump(computeLast7Avg(historyData, domesticKey));
    }

    const predicted = result?.prediction?.delivery?.[diff - 1];
    if (predicted > 0) return bump(predicted);

    // 예측 불가(이력 7일 미만 등) → 최근 실적 평균으로라도 채운다
    return bump(computeLast7Avg(historyData, domesticKey));
};

/** 가용 인원 = 전체 정직원 − 해당일 휴무자(persistentLeave + 그날 onLeaveMembers) − 관리자 인원
 *  - 중복 멤버 제거(Set)
 *  - 프로그램 전용 ID 등 인원 산정 제외 명단(headcountExcludedMembers) 빼고 계산
 *  - 관리자 인원: opts.adminWorkers → 그날 저장값 → 기본 1명 (제외 업무에 '관리자 개별업무'가 없으면 0)
 */
const computeAvailableStaff = (dateStr, appConfig, persistentLeave, historyData, { adminWorkers } = {}) => {
    // 대상일 기준 재직 인원만 (그 날짜 이전에 퇴사 예정인 사람은 총원에서 제외)
    const regular = getRegularMembersForCount(appConfig, dateStr); // Set
    const onLeave = new Map();

    (persistentLeave?.onLeaveMembers || []).forEach(e => {
        if (!e || !e.member || !e.startDate || !LEAVE_OFF_TYPES.has(e.type)) return;
        const end = e.endDate || e.startDate;
        if (dateStr >= e.startDate && dateStr <= end) onLeave.set(e.member, e.type);
    });

    const dayData = (historyData || []).find(d => d.id === dateStr);
    if (dayData && Array.isArray(dayData.onLeaveMembers)) {
        dayData.onLeaveMembers.forEach(e => {
            if (e && e.member && LEAVE_OFF_TYPES.has(e.type) && !onLeave.has(e.member)) {
                onLeave.set(e.member, e.type);
            }
        });
    }

    // 휴무 명단 중 정직원 카운트 대상에 들어있는 사람만 유효
    const onLeaveList = Array.from(onLeave.entries())
        .filter(([m]) => regular.has(m))
        .map(([m, t]) => ({ member: m, type: t }));
    let present = 0;
    regular.forEach(m => { if (!onLeave.has(m)) present++; });

    // 관리자 개별업무 인원 — 누구인지는 정하지 않고 숫자만 출근 인원에서 뺀다.
    // excludedCount 는 실제로 뺀 인원(출근 인원보다 많이 적으면 출근 인원까지만).
    const n = !adminTaskOn() ? 0
        : (normalizeAdminWorkers(adminWorkers) ?? getPlannedAdminWorkersForDate(dateStr) ?? DEFAULT_ADMIN_WORKERS);
    const { available, excludedCount } = applyAdminWorkers(present, n);
    return { available, total: regular.size, onLeaveList, excludedCount, adminWorkers: n };
};

// ───────────────────────────────────────────────────────────
// 시뮬레이션 UI 헬퍼
// ───────────────────────────────────────────────────────────
const setQty = (id, val) => {
    const el = document.getElementById(`sim-qty-${id}`);
    if (!el) return;
    el.value = (val == null || val === 0 || val === '') ? '' : val;
    paintOnToggle('qty', id);
};

/** [진행]/[안함] 단추(2026-11-26 사용자 요청) — 칸 값으로만 정한다(따로 상태를 두지 않는다).
 *  수량형은 수량 > 0, 시간형은 분 > 0 이고 인원 > 0 이면 '진행'. */
const isRowOn = (kind, id) => {
    if (kind === 'time') {
        const m = Number(document.getElementById(`sim-time-${id}`)?.value) || 0;
        const w = Number(document.getElementById(`sim-workers-${id}`)?.value) || 0;
        return m > 0 && w > 0;
    }
    return (Number(document.getElementById(`sim-qty-${id}`)?.value) || 0) > 0;
};
const paintOnToggle = (kind, id) => {
    const btn = document.getElementById(kind === 'time' ? `sim-on-t-${id}` : `sim-on-${id}`);
    if (!btn) return;
    const on = isRowOn(kind, id);
    btn.dataset.on = on ? '1' : '0';
    // 작은 켜기/끄기 스위치(2026-11-27 사용자 요청 — O/X 대신 색 있는 토글). 켜짐 = 초록 + 동그라미 오른쪽, 꺼짐 = 회색 + 왼쪽
    btn.innerHTML = '<span class="pred-on-knob" aria-hidden="true" style="display:block;width:10px;height:10px;border-radius:9999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s;transform:translateX(' + (on ? '10px' : '0') + ');"></span>';
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? '진행' : '안함');
    btn.title = on ? '누르면 이 날은 안 하는 업무로 바꿉니다(0)' : '누르면 이 날 하는 업무로 바꿉니다(안함 직전 값 › 하는 날 값 › 자동값 › 평균)';
    btn.title = (on ? '진행 — ' : '안함 — ') + btn.title;
    btn.className = `pred-on-toggle shrink-0 inline-flex items-center p-[2px] rounded-full transition-colors ${on
        ? 'bg-emerald-500 hover:bg-emerald-600 dark:bg-emerald-600'
        : 'bg-gray-300 hover:bg-gray-400 dark:bg-gray-600'}`;
    btn.style.width = '24px';
    btn.style.height = '14px';
};
/** [안함] 직전 값 기억을 버린다 — 화면을 자동값으로 다시 채울 때(날짜 변경·초기화·저장·자동값) 옛 날짜 값이 되살아나지 않게 */
const forgetOnTogglePrev = () => {
    document.querySelectorAll('#sim-task-list .pred-on-toggle').forEach(b => {
        delete b.dataset.prev; delete b.dataset.prevMin; delete b.dataset.prevWorkers;
    });
};
const paintAllOnToggles = () => {
    SIM_TASKS.forEach(t => paintOnToggle('qty', t.id));
    SIM_TIME_TASKS.forEach(t => paintOnToggle('time', t.id));
};

/** 대상일이 오늘일 때, '오늘 처리량 입력'에 이미 들어간 실측값. 없으면 null.
 *  오늘 데이터는 daily_data가 allHistoryData의 오늘 항목으로 합쳐져 있다. */
const todayActualQty = (historyData, dateStr, taskKey) => {
    if (dateStr !== getTodayDateString()) return null;
    const day = (historyData || []).find(d => d.id === dateStr);
    const v = Number(day?.taskQuantities?.[taskKey]) || 0;
    return v > 0 ? Math.round(v) : null;
};

/** 한 업무의 대상일 값과 그 출처.
 *  ⭐ 우선순위
 *    1. 오늘 처리량 입력(실측)     — 대상일이 오늘일 때만. 실제로 처리한 값이므로 예정보다 우선.
 *    2. 전송값(직진·에이블리)      — 전 근무일 사전작업 + 출고자동화가 로케이션으로 보낸 수량
 *       그 전송일에 '전날 피킹까지 함' 표시가 있으면 0('transmit-picked', 2026-11-25) — 아래 단계로 넘어가지 않는다
 *    2-1. 전송 없음 → 0(직진·에이블리) — 대상일이 오늘이고, 오늘 읽은 출고 자료로 전 근무일(실제 근무 기록 기준)
 *         전송이 없었다는 것이 확실할 때. 그날 처음 내린 판정은 그날 안에서 유지한다(transmitNoneForDate)
 *    2-2. 채우기 지시서(채우기)    — 그날 지시서 줄 수
 *    3. 예정 물량(수기 입력)      — 업무 기록 및 관리 > 예정 물량 / 이 화면의 '작업량 저장'
 *    4. 업무별 자동 추정값         — AI 예측 / 입고일정 / 중국제작 연동 / 지난 7회 평균
 *  반환: { value, source }  (source는 배지 표시에 그대로 쓴다)
 *
 *  ⚠️ '오늘 실측을 계획으로 쓰지 않아야 하는' 자동 계획 스냅샷은 이 함수에 플래그를 주지 않는다.
 *     대신 computeAutoInputsForDate 가 **오늘 실적을 비운 기록**을 건넨다(아래 그 함수의 주석).
 *     그래야 cadence·AI·시간형 통계까지 한 번에 막힌다.
 */
const autoValueFor = (dateStr, task, historyData) => {
    // 실측이 잡히면 예정 물량을 저장해 뒀더라도 실측이 이긴다
    const actual = todayActualQty(historyData, dateStr, task.key);
    if (actual != null) {
        // 샘플검수 실측은 검수를 저장할수록 늘어나는 '지금까지'다 — 리스트가 더 많으면 오늘 할 전체 장수는 리스트(2026-11-09)
        const list = isT(task.key, TASK.sample) ? sampleListFor(dateStr, historyData) : null;
        if (list && list.value > actual) return list;
        return { value: actual, source: 'actual' };
    }

    // 전송값은 실제로 보낸 숫자라 수기 예정 물량보다 앞선다(사용자 결정 2026-10-12)
    const transmit = transmitFor(dateStr, task.key, historyData);
    if (transmit) return transmit;
    // 대상일이 오늘이고 전 근무일 전송이 없다는 것이 확실하면 0 — 빈도 추정으로 넘어가지 않는다(2026-10-23 사용자 결정)
    const transmitNone = transmitNoneForDate(dateStr, task.key, historyData);
    if (transmitNone) return transmitNone;

    // 채우기 지시서도 실제로 채울 목록이라 예정 물량보다 앞선다 — 예정 물량 창이 자동값을 통째로 저장해 두어
    // 그 저장값(전날의 빈도 추정)이 지시서를 가리는 일이 잦다(2026-10-21 리뷰). 창에서는 전송값처럼 읽기 전용.
    const refill = refillValueFor(dateStr, task.key);
    if (refill) return refill;

    const planned = getPlanned(dateStr, task.key);
    if (planned != null) return { value: planned, source: 'planned' };

    return estimatedValueFor(dateStr, task, historyData);
};

/** 📦 상.하차 비율 학습 — 상.하차는 두 가지 일이 겹친다.
 *    ① 하차: 중국제작 입고가 예정된 날, 그 날 도착하는 박스를 내린다
 *    ② 상차: 전 근무일에 직진배송·에이블리배송을 한 만큼 다음날 실어 보낸다
 *  실측(최근 60근무일): 전날 출고가 있으면 상.하차 진행률 97%(38/39일), 없으면 20%(1/5일).
 *  전날 출고량과 상.하차 물량의 상관계수 0.89 — 고정 평균보다 훨씬 잘 맞는다.
 *  (검증 40근무일: 고정 기준선 방식 오차 19.4개 → 이 방식 6.5개, 전날 출고 없는 날은 0으로 정확)
 *
 *  ① 먼저 '순수 상차일'(입고 없고 전날 출고 있는 날)로 상차 단위를 배운다 — 표본이 많다.
 *  ② 그 상차분을 뺀 나머지로 '박스당 개수'를 배운다 — 순수 하차일만 쓰면 표본이 2~3일뿐이다.
 */
let loadUnloadCache = new Map(), loadUnloadSig = '';
const loadUnloadRatios = (historyData, taskKey, incomingKey, shipKeys, windowWorkDays = 40) => {
    const today = getTodayDateString();
    // 10일 전망·키 입력마다 불리므로 캐시한다(이력 전체를 filter+sort 하는 비용이 반복된다)
    const sig = `${historySigValue}#${today}#${windowWorkDays}`;
    if (sig !== loadUnloadSig) { loadUnloadCache = new Map(); loadUnloadSig = sig; }
    const ck = `${taskKey}#${incomingKey}#${shipKeys.join(',')}`;
    if (loadUnloadCache.has(ck)) return loadUnloadCache.get(ck);

    const days = (historyData || [])
        .filter(d => d && typeof d.id === 'string' && d.id < today)
        .filter(d => (d.workRecords || []).length > 0)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(-windowWorkDays);
    const byId = new Map(days.map(d => [d.id, d]));
    const num = (d, k) => Number(d?.taskQuantities?.[k]) || 0;
    const shipOf = (d) => shipKeys.reduce((a, k) => a + num(d, k), 0);
    // ⚠️ 추론은 prevWorkingDay(달력 기준)를 쓴다 — 학습도 같은 정의를 써야 한다.
    //    '이력상 직전 기록일'로 배우면 연휴·기록 누락이 끼었을 때 관계가 없는 쌍이 표본에 섞인다.
    const prevOf = (d) => byId.get(prevWorkingDay(d.id)) || null;
    const med = (arr) => {
        if (arr.length === 0) return 0;
        const v = [...arr].sort((x, y) => x - y);
        const m = Math.floor(v.length / 2);
        // 짝수 표본에서 위쪽 값만 고르면 비율이 한 방향으로 치우친다
        return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    };

    // ① 상차 단위 — '전날 출고 몇 개당 상.하차 1개'
    const a = [];
    days.forEach(cur => {
        const prev = prevOf(cur);
        if (!prev) return;
        const t = num(cur, taskKey), sp = shipOf(prev);
        if (num(cur, incomingKey) === 0 && sp > 0 && t > 0) a.push(sp / t);
    });
    const perShip = a.length >= 3 ? med(a) : 0;

    // ② 박스당 개수 — 입고일에서 상차분을 뺀 나머지 기준
    const b = [];
    days.forEach(cur => {
        const inq = num(cur, incomingKey), t = num(cur, taskKey);
        if (inq <= 0 || t <= 0) return;
        const prev = prevOf(cur);
        const sp = prev ? shipOf(prev) : 0;
        const boxPart = t - (perShip > 0 ? sp / perShip : 0);
        if (boxPart > 0) b.push(inq / boxPart);
    });
    let perBox = b.length >= 3 ? med(b) : 0;
    if (perBox <= 0) {
        // 표본이 모자라면 상차분을 빼지 않은 전체 비율로 어림한다
        const c = [];
        days.forEach(d => {
            const inq = num(d, incomingKey), t = num(d, taskKey);
            if (inq > 0 && t > 0) c.push(inq / t);
        });
        perBox = c.length >= 3 ? med(c) : 0;
    }
    const out = { perShip, perBox, sampleShip: a.length, sampleBox: b.length };
    loadUnloadCache.set(ck, out);
    return out;
};

/** 그 날 그 업무의 '0' 이 진짜 0 인가 — 아직 입력 안 된 0 과 구분한다.
 *  ① 그 업무를 지금 하고 있으면 0 은 아직 확정이 아니다(끝나고 물량이 들어온다).
 *  ② '0으로 확정' 목록에 있거나 물량 검수가 끝났으면 확실히 0.
 *  ③ 처리량 입력 모달은 저장할 때 <b>모든 업무를 0 까지 함께</b> 쓴다
 *     (listeners-form-quantity.js: newQuantities[taskName] = Number(input.value) || 0).
 *     그래서 그 업무의 '키가 있는지' 가 곧 '입력을 거쳤는지' 다.
 *     ⚠️ '0 아닌 값이 몇 개인가'로 세면 입력 순서에 좌우된다 — 직진·에이블리를 마지막에 넣는
 *        습관이면 중간에 그 업무들이 '0 확정'으로 오판된다. 그래서 키 유무로 판단한다. */
const qtyZeroConfirmed = (dayRec, taskKey) => {
    if (!dayRec) return false;
    const working = (dayRec.workRecords || [])
        .some(r => r && r.task === taskKey && (Number(r.duration) || 0) > 0);
    if (working) return false;
    const list = dayRec.confirmedZeroTasks;
    if (Array.isArray(list) && list.includes(taskKey)) return true;
    if (dayRec.isQuantityVerified) return true;
    return Object.prototype.hasOwnProperty.call(dayRec.taskQuantities || {}, taskKey);
};

/** 📦 상.하차 예상 = 하차분(입고 박스) + 상차분(전 근무일 출고량).
 *  inQtyOverride: 화면에서 입고 수량을 직접 고친 경우 그 값(선적 지연으로 0 으로 고치는 등).
 */
const incomingBoxesValueFor = (dateStr, task, historyData, incomingKey = null, inQtyOverride = null) => {
    const inKey = incomingKey || tName(TASK.china);
    const shipKeys = loadoutSourceTasks();
    const { perShip, perBox } = loadUnloadRatios(historyData, task.key, inKey, shipKeys);

    // ── 하차분: 그날 도착 예정 박스 수
    const savedIn = getPlanned(dateStr, inKey);
    const byHand = (inQtyOverride != null) || (savedIn != null);
    const inQty = (inQtyOverride != null)
        ? Math.max(0, Math.round(Number(inQtyOverride) || 0))
        : (savedIn ?? getIncomingChinaForDate(dateStr));
    // '입고가 있나'는 박스가 아니라 입고 수량으로 판단한다 — 시트에 박스 열이 비고 수량만
    // 있는 행도 있어서, 박스 0 을 '입고 없음'으로 읽으면 값도 틀리고 근거 문구도 거짓이 된다.
    const sheetBoxes = inQty > 0 ? getIncomingBoxesForDate(dateStr) : 0;
    let unload = sheetBoxes, unloadNote = '';
    if (inQty > 0 && sheetBoxes <= 0) {
        unload = perBox > 0 ? Math.round(inQty / perBox) : 0;
        unloadNote = perBox > 0
            ? `${inKey} 입고 ${inQty.toLocaleString()}개 (박스 수를 못 읽어 박스당 ${Math.round(perBox)}개로 나눈 ${unload.toLocaleString()}박스)`
            : `${inKey} 입고 ${inQty.toLocaleString()}개 (박스 수도 박스당 개수도 알 수 없어 하차분을 못 냈습니다)`;
    } else if (sheetBoxes > 0) {
        unloadNote = `입고 ${sheetBoxes.toLocaleString()}박스 하차`;
    }

    // ── 상차분: 전 근무일에 직진배송·에이블리배송을 한 만큼 다음날 실어 보낸다
    //    ⚠️ 지난 날은 실적을 '직접' 읽어야 한다. autoQtyFor 는 지난 날에 0 을 돌려준다
    //       (todayActualQty 는 오늘만 보고, plannedData 는 오늘 이후만 읽고,
    //        cadenceWeekPlan 은 이미 지난 날을 '확정된 날'로 보고 0 을 넣는다).
    //       이걸 놓치면 '오늘·내일' 계획에서 상차분이 통째로 0 이 된다 — 가장 흔한 경우다.
    const prev = prevWorkingDay(dateStr);
    const prevRec = (historyData || []).find(d => d && d.id === prev);
    const prevClosed = prev < getTodayDateString();
    let shipQty = 0, shipFromRecord = false, shipGuessed = false, shipMissing = [];
    shipKeys.forEach(k => {
        const act = prevRec ? (Number(prevRec.taskQuantities?.[k]) || 0) : 0;
        if (act > 0) { shipQty += act; shipFromRecord = true; return; }
        // 마감된 날에 기록이 없으면 진짜로 안 한 것이다
        if (prevClosed) return;
        const t = SIM_TASKS.find(x => x.key === k);
        if (!t) { shipMissing.push(k); return; }
        // 스스로를 다시 부르는 경로는 막는다(설정으로 출고 업무에 이 모드를 걸어 둔 경우)
        if (parseAutoMode(t.auto).mode === 'incoming-boxes') return;
        const info = autoValueFor(prev, t, historyData) || {};
        let v = Math.max(0, Number(info.value) || 0);
        // ⚠️ '오늘'은 이력 문서가 이미 있어 빈도형 판정이 '확정된 날'로 보고 0 을 돌려준다.
        //    오전에 오늘 출고량을 아직 안 넣었으면 그 0 때문에 내일 상차분이 통째로 사라진다.
        //    단 '0으로 확정'했거나 물량 검수가 끝난 날이면 그 0 은 진짜다 — 그때는 그대로 둔다.
        if (v === 0 && Number(info.dayValue) > 0 && !qtyZeroConfirmed(prevRec, k)) {
            v = Math.round(Number(info.dayValue));
            shipGuessed = true;
        }
        shipQty += v;
    });
    const loadOut = (shipQty > 0 && perShip > 0) ? Math.round(shipQty / perShip) : 0;
    const src = shipFromRecord ? '실적' : (shipGuessed ? '하는 날 기준' : '예상');
    const loadNote = shipQty > 0
        ? (perShip > 0
            ? `전 근무일(${prev}) 출고 ${shipQty.toLocaleString()}개(${src}) 상차 (${Math.round(perShip)}개당 1)`
            : `전 근무일 출고 ${shipQty.toLocaleString()}개가 있지만 상차 비율을 배울 표본이 모자랍니다`)
        : `전 근무일(${prev})에 ${shipKeys.join(' · ')} 출고가 없어 상차분은 없습니다`;
    // 설정에 적은 출고 업무를 목록에서 못 찾으면 그 몫이 조용히 빠진다 — 알려 준다
    const missNote = shipMissing.length > 0
        ? ` 출고 업무 ${shipMissing.join(' · ')} 를 목록에서 찾지 못해 그 몫은 빠졌습니다`
        : '';

    const parts = [unloadNote, loadNote].filter(Boolean);
    const zeroNote = (unload <= 0 && loadOut <= 0 && byHand)
        ? `${inKey} 물량을 0 으로 정해 두셨고 전날 출고도 없어 0 으로 둡니다`
        : '';
    return {
        value: Math.max(0, unload + loadOut),
        source: 'incoming-boxes',
        detail: (zeroNote || parts.join(' + ')) + missNote
              + `\n= 하차 ${unload.toLocaleString()} + 상차 ${loadOut.toLocaleString()}`
    };
};

// ───────────────────────────────────────────────────────────
// 📦 미발 → 도착일 국내배송 가산 (2026-10-07)
//   중국 입고분이 도착하는 날은 미발 상품을 바로 내보내 국내배송이 미발수량만큼 튄다
//   (실측 9/17 +743·9/29 +1,016 …). AI 요일 평균은 이걸 모르므로 그날 국내배송에 더한다.
//   계산 규칙은 js/lib/mibal-forecast.js(미발계산기와 같은 규칙). 원본: ChinaStockGoods/MIBAL_HISTORY.
//
//   ⚠️ 로딩은 비동기, 값 계산(estimatedValueFor)은 동기다. 그래서 값을 쓰는 경로마다 먼저
//      ensureMibalHistory() 를 기다린다 — 업무 예상 탭, 인력 전망, 자동 계획 스냅샷, 슬랙 훅.
//      하나라도 빠지면 화면·저장값·슬랙이 서로 다른 숫자를 낸다.
//      localStorage 캐시는 두지 않는다 — 문서 하나라 읽기가 싸고, 묵은 값이 계획 스냅샷을 오염시킨다.
// ───────────────────────────────────────────────────────────
const MIBAL_RELOAD_MS = 10 * 60 * 1000;
let mibalHistory = null;          // null = 아직 못 읽음 / {} = 읽었는데 비어 있음
// 입고일정 원본 행(최근 7일 지난 도착 포함) — 나눠 오는 패킹의 첫 분량이 이미 왔는지 보려고 같이 읽는다.
// 못 읽으면 대시보드 캐시(오늘 이후만)로 물러난다.
let incomingAllByArrival = null;
let mibalLoadedDay = '';
let mibalLoadedAt = 0;
let mibalLoading = null;
// 🔍 샘플검수 패킹 목록(integrations/inspPacks — 미발계산기2 수집기가 씀). 미발과 같이 읽는다(2026-10-21).
//    샘플검수 자동값 = 그날 도착 패킹의 '패킹에서 만들기' 장수. 못 읽거나 그날 패킹이 없으면 예전 비율 계산으로 물러난다.
let inspPacksList = null;         // null = 아직 못 읽음·오래됨 / [] = 읽었는데 비어 있음
const INSP_PACKS_STALE_MS = 36 * 60 * 60 * 1000;   // 수집은 매일 07:30 무렵 — 하루 반 넘게 안 바뀌면 멈춘 것으로 본다
// 🧺 채우기 지시서(integrations/refillLatest — 채우기자동화가 매일 08:20 무렵 씀). 미발과 같이 읽는다(2026-10-21).
//    지시서가 있는 날의 채우기 자동값 = 지시서 행 수(상품옵션 줄 수 — 낱개 수량 아님). 없는 날(내일 등)은 예전 빈도 계산.
let refillDays = null;            // null = 아직 못 읽음 / { YYYYMMDD: {status, rows, fillQty, …} }
let refillSchedule = null;        // refillLatest.schedule — 지시서를 만드는 날인지(runDay) 판정용
// 🧭 로케이션 변경 추천(integrations/locRecLatest·locRec_YYYYMMDD + locRecWork/marks — 로케이션추천이 매일 06:40 씀).
//    미발과 같이 읽는다(2026-10-26). '로케이션 동선관리'를 하는 날(빈도 추정이 0보다 큼)의 수량 = 그날 추천 건수
//    (로케이션관리 카드 'N건'과 같은 기준 — 안 함 제외). 하는 날·안 하는 날 판정은 예전 그대로.
//    읽기에 실패하면 직전 값을 그대로 두고(처음이면 null), 읽었는데 쓸 추천이 없으면 null → 예전 추정값 그대로.
let locRecInfo = null;            // null = 아직 못 읽음·추천 없음 / { days, latestDay, day: 'YYYYMMDD', n }
// 📤 직진·에이블리 전송값(ZikjinData) — 미발과 같이 읽는다(규칙: js/lib/ship-transmit.js).
//    읽기만 한다. 못 읽으면 직전 값을 그대로 둔다.
//    ⚠️ ZikjinData 에는 마지막 전송일 하루치만 남는다(다음 전송이 지난 날짜 행을 지운다).
//       그래서 읽은 요약을 localStorage 에 날짜별로 쌓아 둔다(최근 14일). 집계 숫자뿐이라 개인정보는 없다.
//       저장값은 시작할 때 먼저 채우지만 '오늘 읽음'(isTransmitFresh)으로는 치지 않는다.
const TRANSMIT_STORE_KEY = 'transmitByDate_v1';
const TRANSMIT_KEEP_DAYS = 14;
const loadStoredTransmit = () => {
    try {
        const raw = localStorage.getItem(TRANSMIT_STORE_KEY);
        if (!raw) return null;
        const v = mergeTransmitByDate(JSON.parse(raw), null, getTodayDateString(), TRANSMIT_KEEP_DAYS);
        return Object.keys(v).length ? v : null;
    } catch (e) { return null; }
};
const saveStoredTransmit = (v) => {
    try { localStorage.setItem(TRANSMIT_STORE_KEY, JSON.stringify(v || {})); } catch (e) { /* 저장 실패 — 이번 세션 값만 쓴다 */ }
};
let transmitByDate = loadStoredTransmit();   // null = 아직 아무것도 없음 / {} = 읽었는데 비어 있음
let transmitLoadedDay = '';       // 마지막으로 읽기에 성공한 날
// 이번 읽기(라이브) 결과 그대로 — '전 근무일 전송 없음' 판정(transmitNoneFor)은 합본이 아니라 이것만 본다.
// 읽기에 성공했을 때만 바꾼다. { day: 'YYYY-MM-DD', byDate }
let transmitLive = null;
// 🖐 '전날 피킹까지 함' 표시(persistent_data/shipPickMarks, 2026-11-25) — 전송값과 같이 읽는다(규칙: js/lib/ship-transmit.js).
//    표시가 있으면 다음 근무일 그 업무 = 0('transmit-picked'). 못 읽으면 직전 값을 그대로 둔다.
//    by(표시한 사람 이메일)는 [표시 취소] 버튼을 보일지만 정한다 — 화면·로그에 내지 않는다.
let pickMarks = null;             // null = 아직 못 읽음 / { D: { 업무id: {at, by} } }
let pickMarksDays = [];           // 문서에 있는 marks 날짜 키 그대로(옛 날짜 정리용 — js/pick-mark-store.js)
let pickMarksLoadedDay = '';      // 마지막으로 읽기에 성공한 날
/** 오늘 전송 자료를 읽었는가 — 자동 계획 스냅샷 가드·슬랙 훅(flags.transmitLoaded)·'전송 없음' 판정이 본다 */
const isTransmitFresh = () => transmitByDate !== null && transmitLoadedDay === getTodayDateString();
/** 오늘 전날 피킹 표시를 읽었는가(문서가 없으면 '읽음 — 표시 없음') — 자동 계획 스냅샷 가드·슬랙 훅(flags.pickMarksLoaded)이 본다.
 *  표시를 못 읽은 채로 얼리면 피킹까지 끝난 물량이 다음 근무일 계획에 그대로 들어간다. */
const isPickMarksFresh = () => pickMarks !== null && pickMarksLoadedDay === getTodayDateString();

/** ZikjinData 스냅샷 → { byDate } 또는 { error }. 판정 규칙은 summarizeTransmitChunks(js/lib/ship-transmit.js) */
const parseTransmitSnapshot = (snap) => {
    const chunks = [];
    snap.forEach(docSnap => {
        const data = docSnap.data() || {};
        const u = data.updatedAt;
        const t = u ? (u.toMillis ? u.toMillis() : new Date(u).getTime()) : 0;
        chunks.push({ dataStr: data.dataStr, at: Number.isFinite(t) ? t : 0 });
    });
    return summarizeTransmitChunks(chunks);
};

/** 그 날짜에 그 업무의 사전작업 기록이 있나 — 소요시간을 안 적은 기록도 '한 날'이다(precursorStateOfDay 와 같은 기준) */
const hasPrecursorRecordOn = (historyData, dateStr, taskKey) => {
    const preKeys = precursorTasks(taskKey);
    if (preKeys.length === 0) return false;
    const day = (historyData || []).find(d => d && d.id === dateStr);
    return (day?.workRecords || []).some(r => r && preKeys.includes(r.task));
};

/** 대상일·업무의 전송값 { value, source:'transmit', detail, transmitDay } · 전날 피킹 표시면 { value:0, source:'transmit-picked', detail, pickedDay } · 또는 null.
 *  historyData 는 부른 쪽이 넘긴 것을 쓴다 — 자동 계획 스냅샷의 '오늘 실적 비운 기록'과 맞춘다. */
const transmitFor = (dateStr, taskKey, historyData) => {
    if (!transmitByDate && !pickMarks) return null;
    const marks = pickMarks;
    return transmitValueFor({
        targetDate: dateStr, taskId: transmitTaskIdOf(taskKey, State.appConfig), taskKey, byDate: transmitByDate, nextWorkingDay,
        hasPrecursorOn: (d, k) => hasPrecursorRecordOn(historyData, d, k),
        pickedOn: marks ? (d, t) => (marks[d] && marks[d][t]) || null : undefined
    });
};

// 같은 날 판정 고정 — 그날 처음 내린 '전송 없음' 판정을 그날 안에서 유지한다(저녁에 오늘 전송이 들어와도).
// 키에 날짜를 넣어 두고, 다른 날 것은 읽을 때 버린다(lockedTransmitNone). 집계 판정뿐이라 개인정보는 없다.
const TRANSMIT_NONE_LOCK_KEY = 'transmitNoneLock_v1';
let transmitNoneLock;   // undefined = 아직 localStorage 를 안 읽음
const readTransmitNoneLock = () => {
    if (transmitNoneLock !== undefined) return transmitNoneLock;
    try { transmitNoneLock = JSON.parse(localStorage.getItem(TRANSMIT_NONE_LOCK_KEY) || 'null'); } catch (e) { transmitNoneLock = null; }
    return transmitNoneLock;
};
const saveTransmitNoneLock = (v) => {
    transmitNoneLock = v;
    try { localStorage.setItem(TRANSMIT_NONE_LOCK_KEY, JSON.stringify(v)); } catch (e) { /* 저장 실패 — 이번 세션 메모리로만 고정 */ }
};

/** 대상일이 오늘이고 전 근무일 전송이 없다는 것이 확실하면 { value:0, source:'transmit-none', detail }, 아니면 null.
 *  - 새 판정은 오늘 정상적으로 읽은 라이브 결과로만 낸다 — 읽기 실패·어제 읽은 자료면 null(다음 단계로).
 *  - 전 근무일은 달력이 아니라 실제 근무 기록으로 정한다 — 기록을 못 찾으면(이력 미로드 등) null.
 *  - 전 근무일에 그 업무의 사전작업 기록이 있으면 null(전송이 빠진 신호).
 *  - 그날 한 번 내린 판정은 그날 안에서 유지한다(오늘 실측이 이기는 순서는 autoValueFor 가 지킨다). */
/** 이 업무(직진·에이블리)의 사전작업이 다른 전송 업무의 사전작업과 겹치나 — 기본 설정은 둘 다 '직진배송 사전작업'(2026-12-02) */
const precursorSharedWithOther = (taskKey) => {
    const other = isT(taskKey, TASK.direct) ? tName(TASK.ably) : (isT(taskKey, TASK.ably) ? tName(TASK.direct) : null);
    if (!other) return false;
    const mine = precursorTasks(taskKey), theirs = precursorTasks(other);
    return mine.some(k => theirs.includes(k));
};
const transmitNoneForDate = (dateStr, taskKey, historyData) => {
    const today = getTodayDateString();
    if (dateStr !== today) return null;
    const r = lockedTransmitNone(readTransmitNoneLock(), today, taskKey, () => {
        if (!isTransmitFresh() || !transmitLive || transmitLive.day !== today) return null;
        return transmitNoneFor({
            targetDate: dateStr, today, taskId: transmitTaskIdOf(taskKey, State.appConfig), taskKey, liveByDate: transmitLive.byDate,
            prevDate: lastWorkedDayBefore(dateStr, historyData),
            hasPrecursorOn: (d, k) => hasPrecursorRecordOn(historyData, d, k),
            precursorShared: precursorSharedWithOther(taskKey)
        });
    });
    if (r.changed) saveTransmitNoneLock(r.lock);
    return r.result;
};

/** 로케이션 변경 추천 건수 읽기 — locRecLatest·locRecWork/marks 를 읽고, 쓸 날(오늘 ok 면 오늘, 아니면 최신)의 locRec_YYYYMMDD 하나를 더 읽는다.
 *  @returns {Promise<{days, latestDay, day, n}|null>} 쓸 추천이 없으면 null. 읽기 실패는 throw(부르는 쪽이 직전 값 유지) */
const loadLocRecInfo = async () => {
    const base = ['artifacts', 'team-work-logger-v2'];
    const [ls, ms] = await Promise.all([
        getDoc(doc(State.db, ...base, 'integrations', 'locRecLatest')),
        getDoc(doc(State.db, ...base, 'locRecWork', 'marks'))
    ]);
    if (!ls.exists()) return null;
    const latest = ls.data() || {};
    const today = recDayKey(Date.now());
    const day = pickRecDay(latest, today, today);
    if (!day) return null;
    const ds = await getDoc(doc(State.db, ...base, 'integrations', `locRec_${day}`));
    if (!ds.exists()) return null;
    const md = ms.exists() ? (ms.data() || {}) : {};
    const n = recCount({ latest, key: day, todayKey: today, parsed: parseRecDay(ds.data()),
                         marks: (md.marks && typeof md.marks === 'object') ? md.marks : {}, nowMs: Date.now() });
    if (n == null) return null;
    return { days: latest.days || {}, latestDay: latest.latestDay || '', day, n };
};

/** 오늘 MIBAL_HISTORY 를 읽었는지(10분마다 다시 읽는다). 읽기 실패해도 throw 하지 않는다.
 *  직진·에이블리 전송값(ZikjinData)도 여기서 같이 읽는다 — 그쪽 성공 여부는 반환값이 아니라 isTransmitFresh() 로 본다.
 *  @returns {Promise<boolean>} 오늘 읽은 값이 있으면 true */
export async function ensureMibalHistory() {
    const today = getTodayDateString();
    const 오늘읽음 = () => mibalHistory !== null && mibalLoadedDay === today;
    if (오늘읽음() && Date.now() - mibalLoadedAt < MIBAL_RELOAD_MS) return true;
    if (!State.db || !State.auth?.currentUser) return 오늘읽음();
    if (mibalLoading) return mibalLoading;
    mibalLoading = (async () => {
        try {
            // 세 읽기는 서로 독립이다 — 하나가 실패해도 나머지는 반영한다
            const [s, inc, zk, ip, rf, lr, pm] = await Promise.all([
                getDoc(doc(State.db, 'ChinaStockGoods', 'MIBAL_HISTORY')).catch(e => { console.warn('[업무 예상] 미발 이력 읽기 실패:', e); return 'ERR'; }),
                getDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'integrations', 'incomingSchedule')).catch(() => 'ERR'),
                getDocs(collection(State.db, 'ZikjinData')).catch(() => 'ERR'),
                getDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'integrations', 'inspPacks')).catch(() => 'ERR'),
                getDoc(doc(State.db, 'artifacts', 'team-work-logger-v2', 'integrations', 'refillLatest')).catch(() => 'ERR'),
                loadLocRecInfo().catch(e => { console.warn('[업무 예상] 로케이션 변경 추천 읽기 실패 — 직전 값을 씁니다:', e); return 'ERR'; }),
                getDoc(doc(State.db, ...PICK_MARKS_PATH)).catch(() => 'ERR')
            ]);
            // 전날 피킹 표시 — 읽기·해석에 실패하면 직전 값을 그대로 둔다(isPickMarksFresh 가 false 로 남는다). 문서 없음 = 읽음(표시 없음)
            if (pm !== 'ERR') {
                try {
                    const raw = pm && pm.exists() ? (pm.data() || {}) : {};
                    pickMarks = parsePickMarks(raw, today);
                    pickMarksDays = (raw.marks && typeof raw.marks === 'object' && !Array.isArray(raw.marks)) ? Object.keys(raw.marks) : [];
                    pickMarksLoadedDay = today;
                } catch (e) { console.warn('[업무 예상] 전날 피킹 표시 처리 실패 — 직전 값을 씁니다:', e && e.code); }
            } else {
                console.warn('[업무 예상] 전날 피킹 표시를 읽지 못했습니다 — 직전 값을 씁니다.');
            }
            // 로케이션 변경 추천 건수 — 읽기 실패면 직전 값을 그대로 둔다(채우기·전송과 같은 규칙).
            // 정상으로 읽었는데 쓸 추천이 없으면 null(예전 추정값 그대로)
            if (lr !== 'ERR') locRecInfo = lr;
            // 채우기 지시서 요약 — 못 읽으면 직전 값을 그대로 둔다(처음이면 null → 빈도 계산)
            if (rf !== 'ERR') {
                const days = rf && rf.exists() ? (rf.data() || {}).days : null;
                refillDays = (days && typeof days === 'object') ? days : {};
                refillSchedule = rf && rf.exists() ? ((rf.data() || {}).schedule || null) : null;
            }
            // 샘플검수 패킹 목록 — 읽기·해석에 실패하면 직전 값을 그대로 둔다(처음이면 null → 비율 계산)
            if (ip !== 'ERR') {
                try {
                    const parsed = parseInspPacks(ip && ip.exists() ? ip.data() : null);
                    // 수집기가 멈춰 오래된 목록이면(새 패킹이 빠져 있다) 쓰지 않고 비율 계산으로 물러난다
                    const stale = !parsed.updatedAtMs || Date.now() - parsed.updatedAtMs > INSP_PACKS_STALE_MS;
                    if (parsed.ok && !parsed.error && !stale) inspPacksList = parsed.packs;
                    else if (parsed.ok && !parsed.error && stale) {
                        inspPacksList = null;
                        console.warn('[업무 예상] 샘플검수 패킹 목록이 오래돼(36시간 넘음) 비율 계산을 씁니다.');
                    }
                    else if (ip && ip.exists()) console.warn('[업무 예상] 샘플검수 패킹 목록:', parsed.error, '— 직전 값을 씁니다.');
                } catch (e) { console.warn('[업무 예상] 샘플검수 패킹 목록 처리 실패 — 직전 값을 씁니다:', e); }
            }
            // 전송값 — 읽기·해석에 실패하면 직전 값을 그대로 둔다(isTransmitFresh 가 false 로 남는다)
            if (zk !== 'ERR') {
                try {
                    const p = parseTransmitSnapshot(zk);
                    if (p.byDate) {
                        transmitByDate = mergeTransmitByDate(transmitByDate, p.byDate, today, TRANSMIT_KEEP_DAYS);
                        transmitLoadedDay = today;
                        transmitLive = { day: today, byDate: p.byDate };
                        saveStoredTransmit(transmitByDate);
                    } else {
                        console.warn(`[업무 예상] 직진·에이블리 전송값(ZikjinData) ${p.error} — 직전 값을 씁니다.`);
                    }
                } catch (e) { console.warn('[업무 예상] 직진·에이블리 전송값 처리 실패 — 직전 값을 씁니다:', e); }
            } else {
                console.warn('[업무 예상] 직진·에이블리 전송값(ZikjinData)을 읽지 못했습니다 — 직전 값을 씁니다.');
            }
            // 미발 이력을 못 읽었으면 입고일정도 건드리지 않는다(예전과 같은 동작) — '오늘 읽음' 여부만 돌려준다
            if (s === 'ERR') {
                console.warn('[업무 예상] 미발 이력을 읽지 못했습니다 — 국내배송에 미발을 더하지 않습니다.');
                return 오늘읽음();
            }
            mibalHistory = (s.exists() && s.data() && s.data().map) ? s.data().map : {};
            // 입고일정 읽기만 잠깐 실패했으면 직전 값을 그대로 둔다(폴백 캐시는 지난 도착을 몰라 이중 가산이 난다)
            if (inc !== 'ERR') {
                try {
                    const rows = inc && inc.exists() ? JSON.parse(inc.data().rowsJson || 'null') : null;
                    incomingAllByArrival = Array.isArray(rows) ? groupIncomingRowsByArrival(rows) : null;
                } catch (e) { /* 해석 실패 — 직전 값 유지 */ }
            }
            mibalLoadedDay = today;
            mibalLoadedAt = Date.now();
            mibalMapCache = null;
            return true;
        } catch (e) {
            console.warn('[업무 예상] 미발 이력을 읽지 못했습니다 — 국내배송에 미발을 더하지 않습니다:', e);
            return 오늘읽음();
        } finally {
            mibalLoading = null;
        }
    })();
    return mibalLoading;
}

// 날짜·업무마다 불리므로 도착일별 결과를 잠깐 들고 있는다(입고일정 캐시가 바뀌면 30초 안에 반영)
let mibalMapCache = null;
const mibalForDate = (dateStr) => {
    if (!mibalHistory) return null;
    const today = getTodayDateString();
    if (!mibalMapCache || mibalMapCache.today !== today || mibalMapCache.loadedAt !== mibalLoadedAt
        || Date.now() - mibalMapCache.at > 30 * 1000) {
        let map = {};
        try {
            map = mibalByArrival(mibalHistory, {
                arrivalOf: makeArrivalLookup(incomingAllByArrival || getIncomingDetailsByDateFromCache()),
                today, isOffDay
            });
        } catch (e) { console.warn('[업무 예상] 미발 계산 실패:', e); }
        mibalMapCache = { map, today, loadedAt: mibalLoadedAt, at: Date.now() };
    }
    return mibalMapCache.map[dateStr] || null;
};

// 도착일별 샘플검수 장수 — mibalForDate 와 같은 30초 캐시
let sampleMapCache = null;
const samplePacksForDate = (dateStr) => {
    if (!inspPacksList) return null;
    if (!sampleMapCache || sampleMapCache.loadedAt !== mibalLoadedAt || Date.now() - sampleMapCache.at > 30 * 1000) {
        let map = {};
        try {
            map = sampleCardsByArrival(inspPacksList, makeArrivalsLookup(incomingAllByArrival || getIncomingDetailsByDateFromCache()));
        } catch (e) { console.warn('[업무 예상] 샘플검수 장수 계산 실패:', e); }
        sampleMapCache = { map, loadedAt: mibalLoadedAt, at: Date.now() };
    }
    return sampleMapCache.map[dateStr] || null;
};
const samplePacksNote = (sp) => `그날 도착 패킹 ${sp.packs.length}개(${sp.packs.join(', ')})의 샘플검수 ${sp.count}장`
    + `\n(샘플검수 '패킹에서 만들기'와 같은 기준 — 상품·색상마다 1장)`;

/** 오늘 검수 매니저 리스트 장수 → 자동값, 없으면 null. 내일 이후는 리스트가 없어 null. 자동 계획(오늘실적_없이) 안에서는 쓰지 않는다 */
const sampleListFor = (dateStr, historyData) => {
    if (실적없는계산중) return null;
    const today = getTodayDateString();
    const count = inspListCountFor(dateStr, today, State.appState, (historyData || []).find(d => d.id === dateStr), getSubscribedDate() === today);
    return count > 0 ? { value: count, source: 'insp-list', detail: `오늘 검수 매니저 리스트 ${count}장` } : null;
};

/** 샘플검수 자동값 — 오늘 검수 리스트(실제값) → 패킹 장수 → 중국제작 × 최근 4주 검수비율. 리스트 없이 중국제작이 0 이면 0(입고 없음·밀림). */
const sampleAutoFor = (dateStr, china, historyData) => {
    const list = sampleListFor(dateStr, historyData);
    if (list) return list;
    if (!(china > 0)) return { value: 0, source: 'china-linked' };
    const sp = dateStr >= getTodayDateString() ? samplePacksForDate(dateStr) : null;
    if (sp && sp.count > 0) return { value: sp.count, source: 'insp-packs', detail: samplePacksNote(sp) };
    return { value: Math.round(computeSampleRatio(historyData) * china), source: 'china-linked' };
};

/** 채우기 지시서 행 수 { value, source:'refill', detail } 또는 null(지시서 없음·못 읽음·다른 업무) */
const refillValueFor = (dateStr, taskKey) => {
    if (!isT(taskKey, TASK.fill) || !refillDays || !dateStr) return null;
    const e = refillDays[String(dateStr).replace(/-/g, '')];
    if (!e || e.status !== 'ok') return null;
    const rows = Number(e.rows);
    if (!Number.isFinite(rows) || rows < 0) return null;
    const qty = Number(e.fillQty) || 0;
    return { value: Math.round(rows), source: 'refill',
             detail: `그날 채우기 지시서 ${Math.round(rows).toLocaleString()}줄(상품옵션별)` + (qty ? ` · 낱개 ${qty.toLocaleString()}개` : '')
                   + `\n(로케이션관리 '오늘 채우기 지시서' 기준 — 지시서가 바뀌면 10분 안에 따라갑니다)` };
};

const mibalNote = (m) => `중국 입고 미발수량 +${m.qty.toLocaleString()} 포함 — ${m.lines.join(' · ')}`
    + (m.rate ? `\n(상승률은 지난 입고 ${m.rate.n}건 기준 — 중국제작 부족수량 관리의 '미발전송' 기록)`
              : `\n(상승률 기록이 없어 기본 40% 로 계산 — 중국제작 부족수량 관리에서 입고일에도 '미발전송' 을 누르면 정확해집니다)`);

/** 📅 '그날의 실제 근거'에서 오는 추정 — 공휴일이어도 값을 지우지 않는다.
 *  입고일정 시트가 "그날 300박스 도착"이라고 말하면, 그날은 사람이 나온다는 뜻이다.
 *  나머지(ai·cadence·last7)는 **과거 패턴의 관성**이라 쉬는 날에 깔아 둘 이유가 없다. */
const EVIDENCE_MODES = new Set(['incoming', 'china-linked', 'incoming-boxes']);

/** 🧭 '로케이션 동선관리' — 하는 날·안 하는 날은 기존 추정(base)대로 두고, 수량만 로케이션 변경 추천 건수로 바꾼다.
 *  판정 규칙은 js/lib/locrec-view.js applyLocRecCount(테스트 있음). 추천을 못 읽었거나 쓸 날 추천이 없으면 null(base 그대로).
 *  ⚠️ 추천은 밀린 목록이라 오늘 이후 하는 날마다 같은 건수가 깔린다 — 주간 합계는 실제보다 클 수 있다(사용자 요구대로 둠). */
const locRecValueFor = (dateStr, task, base) => {
    if (!task || !isT(task.key, LOCREC_TASK)) return null;
    return applyLocRecCount(base, locRecInfo, dateStr, recDayKey(Date.now()));
};

/** 수기값(실측·예정)을 뺀 순수 자동 추정값만. 예정 물량 입력 화면의 프리필이 쓴다.
 *  로케이션 동선관리는 아래 estimatedBaseFor 결과에 변경 추천 건수를 입힌다(locRecValueFor). */
const estimatedValueFor = (dateStr, task, historyData) => {
    const base = estimatedBaseFor(dateStr, task, historyData);
    return locRecValueFor(dateStr, task, base) || base;
};

const estimatedBaseFor = (dateStr, task, historyData) => {
    const { mode, arg } = parseAutoMode(task.auto);

    // 🧺 채우기 지시서가 나온 날은 그 행 수(상품옵션 줄 수)를 쓴다 — 실제로 채울 목록이라 빈도 추정보다 정확하다
    const refill = refillValueFor(dateStr, task.key);
    if (refill) return refill;

    // 🏖 공휴일에는 과거 패턴으로 물량을 깔지 않는다 — 아무도 안 나오는 날에 '필요 5명'이 뜬다.
    //    과거 날짜는 실측을 보여줘야 하므로 오늘 이후에만 적용한다.
    //    (그날 출근한다면 '예정 물량'을 넣으면 된다 — 수기값이 항상 이긴다)
    if (!EVIDENCE_MODES.has(mode) && dateStr >= getTodayDateString() && isHolidayDate(dateStr)) {
        const nm = holidayNameOf(dateStr);
        return { value: 0, source: 'holiday-off',
                 detail: `${nm || '공휴일'} 입니다. 출근해서 작업한다면 직접 물량을 넣으세요.` };
    }

    // 📤 직진·에이블리 전송값 — 자동 추정보다 앞선다. 여기 두면 프리필·스냅샷·슬랙 훅·인력 전망이 같은 값을 쓴다
    const transmit = transmitFor(dateStr, task.key, historyData);
    if (transmit) return transmit;
    const transmitNone = transmitNoneForDate(dateStr, task.key, historyData);
    if (transmitNone) return transmitNone;

    switch (mode) {
        case 'ai': {
            const aiValue = getAIPredictedDomestic(historyData, dateStr);
            const info = backlogInfoFor(historyData, dateStr);
            // 배지는 **실제로 보정이 걸린 경우에만** 붙인다.
            // getAIPredictedDomestic 은 과거(실측)와 오늘 실측에는 배수를 곱하지 않는다 —
            // 같은 조건을 여기서도 똑같이 따져야 '연휴 밀림'이라 써 놓고 값은 그대로인 일이 없다.
            const 오늘실측 = dateStr === getTodayDateString()
                ? (Number(tQty((historyData || []).find(d => d.id === dateStr)?.taskQuantities, TASK.domestic)) || 0)
                : 0;
            const 보정됨 = dateStr >= getTodayDateString() && 오늘실측 <= 0 && info.factor > 1
                        && aiValue > 0 && backlogTaskSet().has(tName(TASK.domestic));
            // 📦 그날 중국 입고분이 도착하면 미발수량을 더한다 — 연휴 배수는 AI 몫에만(이미 곱해져 있다),
            //    미발은 그 뒤에 더하기만 한다. 과거·오늘 실측이 있는 날은 더하지 않는다(실측이 이미 담고 있다).
            const 미발 = (dateStr >= getTodayDateString() && 오늘실측 <= 0) ? mibalForDate(dateStr) : null;
            const 미발수 = 미발 && 미발.qty > 0 ? 미발.qty : 0;
            const value = aiValue + 미발수;
            // parts — AI 몫·미발 몫(값·source 는 그대로). 아침 스냅샷의 domesticParts 로 얼려
            // 주말 주문 배율 보정 비교 기록(앱\주말보정기록, js/lib/weekend-order-adj.js)이 AI 몫에만 배율을 곱한다(2026-12-07).
            //    source·carryFactor(연휴 밀림 배수 — AI 몫에 이미 곱해져 있다, 안 걸렸으면 1)도 같이 — 비교 때 배수가 겹친 날을 가리려고.
            const partsOf = (source) => ({ ai: aiValue, mibal: 미발수, source, carryFactor: 보정됨 ? info.factor : 1 });
            if (!보정됨) {
                if (미발수) return { value, source: 'ai-mibal', parts: partsOf('ai-mibal'),
                                    detail: `AI 예측 ${aiValue.toLocaleString()} + 미발수량 ${미발수.toLocaleString()}\n${mibalNote(미발)}` };
                return { value, source: 'ai', parts: partsOf('ai') };
            }
            const reason = carryReason(info, {
                holidayName: precedingHolidayName(dateStr),
                dow: new Date(dateStr + 'T00:00:00').getDay(),
                baseValue: aiValue / info.factor, finalValue: aiValue
            });
            // 둘 다 걸리면 배지는 '연휴 밀림' 을 유지한다(슬랙 훅의 보정 판정이 이 source 를 본다). 설명에 미발 줄만 덧붙인다.
            return { value, source: 'ai-carry', parts: partsOf('ai-carry'),
                     detail: `${reason}\n${carrySourceNote(info.learned)}` + (미발수 ? `\n${mibalNote(미발)}` : '') };
        }
        case 'incoming': return { value: getIncomingChinaForDate(dateStr), source: 'incoming' };
        case 'china-linked': {
            // 샘플검수는 중국제작 입고가 있는 날에만 발생한다.
            // 그 날의 중국제작 수량(예정 물량 > 입고일정)에 최근 검수비율을 곱해 산출.
            // 2026-10-21: 그날 도착 패킹의 샘플검수 장수(패킹에서 만들기 기준)를 먼저 쓴다 — sampleAutoFor
            const china = getPlanned(dateStr, tName(TASK.china)) ?? getIncomingChinaForDate(dateStr);
            return sampleAutoFor(dateStr, china, historyData);   // 입고 없는 날은 0(빈칸)
        }
        case 'incoming-boxes':
            return incomingBoxesValueFor(dateStr, task, historyData, arg);
        case 'cadence':  return cadenceValueFor(historyData, task.key, dateStr);
        case 'daily':    return dailyValueFor(historyData, task.key, dateStr);
        default:         return { value: computeLast7Avg(historyData, task.key), source: 'last7' };
    }
};

/** 값만 필요한 곳에서 쓰는 짧은 형태 */
const autoQtyFor = (dateStr, task, historyData) => autoValueFor(dateStr, task, historyData).value;

// 사람이 직접 넣은 값(예정물량·오늘 실측)만 색 배지로 눈에 띄게 하고,
// 자동으로 채워진 값은 조용한 회색 글씨로 둔다 — 10칸이 배지로 뒤덮이지 않도록.
const SOURCE_BADGE = {
    planned:  { text: '예정물량', muted: false, cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
                tip: '예정 물량(또는 이 화면의 작업량 저장)에 직접 넣은 값입니다. 오늘 실측이 없을 때 적용됩니다.' },
    actual:   { text: '오늘 실측', muted: false, cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
                tip: '오늘 처리량 입력에 들어간 실제 값입니다. 저장해 둔 예정 물량이 있어도 이 값이 먼저 적용됩니다.' },
    transmit: { text: '전송값', muted: false, cls: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
                tip: '전 근무일에 직진배송 사전작업 기록이 있고, 출고자동화가 그날 로케이션으로 보낸 수량입니다(즉시출고 포함).'
                   + ' 저장해 둔 예정 물량보다 먼저 적용되고, 오늘 실측이 들어오면 실측이 이깁니다.' },
    'transmit-none': { text: '전송 없음', muted: false, cls: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
                tip: '오늘 읽은 출고자동화 전송 자료(로케이션 전송)를 보면 전 근무일에 이 업무 전송이 없었습니다.'
                   + ' 전 근무일에 전송한 값이 오늘 업무량이므로 0 으로 둡니다.'
                   + ' 저장해 둔 예정 물량보다 먼저 적용되고, 오늘 실측이 들어오면 실측이 이깁니다.' },
    'transmit-picked': { text: '전날 피킹', muted: false, cls: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
                tip: '전 근무일에 로케이션으로 보낸 물량을 그날 피킹까지 했다고 표시되어 있습니다.'
                   + ' 그 물량은 이미 나갔으므로 이 날은 0 으로 둡니다(다른 추정으로 넘어가지 않습니다).'
                   + ' 저장해 둔 예정 물량보다 먼저 적용되고, 오늘 실측이 들어오면 실측이 이깁니다.' },
    ai:      { text: 'AI 예측',    muted: true, tip: '국내배송 AI 추세 예측값' },
    'ai-carry': { text: '연휴 밀림', muted: true,
                tip: '국내배송 AI 예측값에, 쉬는 동안 쌓인 몫을 더한 값입니다.'
                   + ' 보통 주말만큼(월요일)은 이미 요일 평균에 들어 있어서,'
                   + ' 그보다 더 쉰 날수만큼만 올립니다.'
                   + ' 너무 많다 싶으면 칸에 직접 숫자를 넣으세요 — 수기 입력이 항상 우선합니다.' },
    'ai-mibal': { text: '미발수량 포함', muted: true,
                tip: '국내배송 AI 예측값에, 이날 도착하는 중국 입고분의 미발수량을 더한 값입니다.'
                   + ' 입고일엔 미발 상품을 바로 내보내 국내배송이 그만큼 늘어납니다.'
                   + ' 미발수량은 중국제작 부족수량 관리의 미발전송 기록(출고 때 미발수량 × 평균상승률)으로 잡습니다.' },
    'holiday-off': { text: '공휴일', muted: true,
                tip: '이 날은 공휴일이라 0 으로 둡니다.'
                   + ' 출근해서 작업한다면 칸에 직접 물량을 넣으세요.' },
    incoming: { text: '입고일정',    muted: true, tip: '대시보드 입고일정에서 도착일 기준 자동 반영' },
    daily:    { text: '매일', muted: true,
                tip: '매일 하는 업무라 근무일마다 최근 5회 수준에 요일 차이를 곱한 물량을 넣습니다(진행 빈도·확률은 보지 않음).' },
    'weekend-off': { text: '주말', muted: true, tip: '매일 하는 업무지만 주말이라 0 으로 둡니다.' },
    last7:    { text: '지난 7회 평균', muted: true, tip: '이 업무가 발생한 최근 7일의 업무량 평균' },
    'cadence-on':    { text: '하는 날', muted: true,
                tip: '매일 하는 업무가 아니어서, 최근 기록 기준 이번 주에 몇 번 하는지를 세고'
                   + ' 요일 성향·마지막 진행일로 가장 유력한 날에 배정했습니다. 실제로 안 한다면 0으로 고치세요.' },
    'cadence-off':   { text: '안 하는 날', muted: true,
                tip: '이번 주 배정에서 빠졌고 진행 가능성도 낮은 날입니다.'
                   + ' 전 근무일에 사전작업을 안 한 날의 직진배송·에이블리배송도 여기에 들어갑니다'
                   + '(그날 전송값이 있었거나, 사전작업 없이 출고한 날이 최근에 2번 이상이면 적용하지 않음).'
                   + ' 진행한다면 옆의 [하는 날] 값을 눌러 넣으세요.' },
    'cadence-carry': { text: '연휴 밀림', muted: true,
                tip: '쉬는 동안 밀린 몫을 더해 "하는 날" 물량을 올렸습니다.'
                   + ' 보통 주말만큼(월요일)은 평소 값에 이미 들어 있어서, 그보다 더 쉰 날수만큼만 올립니다.'
                   + ' 하는 횟수는 늘리지 않습니다 — 그 날 양만 올립니다.'
                   + ' 너무 많다 싶으면 칸에 직접 숫자를 넣으세요 — 수기 입력이 항상 우선합니다.' },
    'cadence-maybe': { text: '진행 불확실', muted: true,
                tip: '이번 주 배정에서는 빠졌지만 진행할 수도 있는 날입니다. 기본은 0으로 두고,'
                   + ' 결과 화면에 이 업무를 진행할 때의 시간·인원을 함께 보여줍니다.' },
    'incoming-boxes': { text: '입고·상차', muted: true,
                tip: '하차분 + 상차분입니다. 하차분은 그날 도착 예정 박스 수,'
                   + ' 상차분은 전 근무일에 직진배송·에이블리배송을 한 물량을 상차 단위로 나눈 값입니다.'
                   + ' 둘 다 없는 날은 0 입니다.' },
    refill:   { text: '지시서', muted: true,
                tip: '그날 채우기 지시서의 줄 수(상품옵션별 개수 — 낱개 수량이 아님)입니다. 지시서는 매일 08:25 무렵 만들어지므로 내일 이후는 예전처럼 빈도로 추정합니다.' },
    locrec:   { text: '변경 추천', muted: true,
                tip: '로케이션관리 「로케이션 변경 추천」의 그날 건수입니다(단독·맞바꾸기·페어 합, 「안 함」 제외 — 카드의 N건과 같은 기준).'
                   + ' 하는 날인지는 예전처럼 지난 기록 빈도로 정하고, 하는 날이면 수량만 이 건수로 둡니다.'
                   + ' 추천은 매일 06:40 무렵 만들어지므로 그 전·내일 이후는 가장 최근 추천을 씁니다.' },
    'insp-list': { text: '검수 리스트', muted: true,
                tip: '오늘 검수 매니저에 만들어 둔 리스트의 장수(대기 + 완료)입니다. 리스트는 그날 것만 있으므로 내일 이후는 패킹 기준으로 셉니다.' },
    'insp-packs': { text: '패킹 기준', muted: true,
                tip: '그날 도착하는 패킹의 품목으로 샘플검수 장수를 셌습니다(샘플검수 「패킹에서 만들기」와 같은 기준 — 상품·색상마다 1장).' },
    'china-linked': { text: '중국제작 연동', muted: true,
                tip: '중국제작 입고가 있는 날만 자동 입력됩니다. (그 날 입고량 × 최근 4주 검수비율)' }
};

/** '하는 날 기준값' 버튼 — 0으로 둔 칸 옆에 실제 진행일 기준 물량을 띄운다.
 *  자동값은 기간 총량이 맞는 값이라 하루치로는 작게 나온다. 그 날 이 업무를 한다는 걸
 *  아는 사람이 눌러서 제 값으로 바꿔 넣을 수 있게 한다. (누를 값이 없으면 자리만 비워 둔다) */
const paintDayApply = (task, dayValue) => {
    const b = document.getElementById(`sim-day-${task.id}`);
    if (!b) return;
    const v = Number(dayValue);
    const cur = Number(document.getElementById(`sim-qty-${task.id}`)?.value) || 0;
    // 이미 그 값이 들어 있으면 누를 이유가 없다
    if (!v || v <= 0 || v === cur) {
        // invisible 이 아니라 hidden — invisible 은 58px 을 계속 먹어 업무명이 잘린다
        b.className = 'pred-day-apply shrink-0 text-center text-[11px] leading-tight tabular-nums hidden';
        b.textContent = '';
        b.dataset.value = '';
        return;
    }
    b.className = `pred-day-apply w-[58px] shrink-0 text-center text-[11px] leading-tight tabular-nums
                   rounded border border-dashed border-indigo-300 dark:border-indigo-700 px-1 py-0.5
                   font-bold text-indigo-500 dark:text-indigo-300
                   hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition`;
    b.textContent = v.toLocaleString();
    b.dataset.value = String(v);
    b.title = `하는 날 기준 ${v.toLocaleString()}개\n\n`
            + '이 날은 진행하지 않는 것으로 봐서 0으로 두었습니다.\n'
            + '실제로 이 업무를 한다면 눌러서 이 값을 넣으세요.';
};

/** 🖐 '전날 피킹까지 함' 버튼(2026-11-25) — 직진배송·에이블리배송 줄의 출처 배지 옆.
 *  출처 'transmit' → [전날 피킹까지 함](그 전송일 D 를 표시), 'transmit-picked' → [표시 취소](표시한 사람·관리자만).
 *  쓰기 권한(업무 예상 또는 플랫폼 출고)이 없거나 다른 출처면 숨긴다. 되돌리기 제한은 화면에서만 한다(사용자 결정). */
const PICK_MARK_TIP_TAIL = '\n\n· 그날 아침에 이미 얼린 계획(자동 계획 스냅샷)은 바뀌지 않습니다.'
    + '\n· 17:40 이후에 표시했다면 그날 이 업무 처리량 칸에 그날 전송분이 들어갔는지 확인하세요.';
const myEmail = () => String(State.auth?.currentUser?.email || '').trim().toLowerCase();
const canWritePickMark = () => can(State.appState?.perm, 'data.forecast') || can(State.appState?.perm, 'ship.edit');   // 플랫폼 출고는 편집 권한(2026-11-30)
const paintPickMark = (task, source, res) => {
    const b = document.getElementById(`sim-pick-${task.id}`);
    if (!b) return;
    const hide = () => {
        b.className = 'pred-pick-mark shrink-0 hidden';
        b.textContent = '';
        b.dataset.day = ''; b.dataset.pickTask = ''; b.dataset.on = ''; b.dataset.off = '';
        b.removeAttribute('aria-disabled');
        b.title = '';
    };
    const taskId = transmitTaskIdOf(task.key, State.appConfig);
    if (!PICK_MARK_TASKS.includes(taskId) || !res || !canWritePickMark()) return hide();
    const today = getTodayDateString();
    let day = '', on = false, text = '', tip = '', off = false;
    // 켜기는 '오늘 전송분'일 때만(buildPickMarkPatch 와 같은 조건) — 처리량자동입력은 오늘 T 일 때만 D 전송분을 그날 처리량에 합친다.
    // 지난 날 전송분(예: 대상일이 오늘이고 전송일이 어제인 아침)은 비활성 + 안내만.
    if (source === 'transmit' && typeof res.transmitDay === 'string' && res.transmitDay < today && res.transmitDay >= minusDaysLocal(today, PICK_MARK_KEEP_DAYS)) {
        day = res.transmitDay; on = true; off = true; text = '전날 피킹까지 함';
        tip = '표시는 피킹한 그날에만 할 수 있습니다.'
            + ` (${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 전송분 — 지난 날은 그날 처리량에 더할 수 없어 표시하지 않습니다)`;
    } else if (source === 'transmit' && res.transmitDay === today) {
        day = res.transmitDay; on = true; text = '전날 피킹까지 함';
        tip = `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 에 로케이션으로 보낸 물량을 그날 피킹까지 했다면 누르세요.`
            + ' 이 날 예상은 0 이 되고, 처리량 자동입력은 그 물량을 그날 처리량에 더합니다.' + PICK_MARK_TIP_TAIL;
    } else if (source === 'transmit-picked' && typeof res.pickedDay === 'string') {
        const m = pickMarks && pickMarks[res.pickedDay] && pickMarks[res.pickedDay][taskId];
        const mine = !!m && !!m.by && m.by === myEmail();
        if (!mine && State.appState?.currentUserRole !== 'admin') return hide();
        day = res.pickedDay; on = false; text = '표시 취소';
        tip = '전날 피킹 표시를 지웁니다 — 이 날 예상이 다시 전송값이 됩니다(표시한 사람·관리자만).' + PICK_MARK_TIP_TAIL;
    } else {
        return hide();
    }
    b.className = `pred-pick-mark shrink-0 text-center text-[11px] leading-tight whitespace-nowrap
                   rounded border border-sky-300 dark:border-sky-700 px-1 py-0.5
                   font-bold text-sky-700 dark:text-sky-300
                   hover:bg-sky-50 dark:hover:bg-sky-900/30 transition disabled:opacity-50`;
    b.textContent = text;
    b.dataset.day = day;
    b.dataset.pickTask = taskId;
    b.dataset.on = on ? '1' : '0';
    b.title = tip;
    b.disabled = false;
    // 못 누르는 상태는 disabled 대신 aria-disabled — 브라우저에 따라 disabled 버튼은 안내(title)가 안 뜬다. 누름은 클릭 처리에서 막는다
    b.dataset.off = off ? '1' : '';
    if (off) { b.setAttribute('aria-disabled', 'true'); b.classList.add('cursor-not-allowed', 'opacity-50'); }
    else b.removeAttribute('aria-disabled');
};
/** 'YYYY-MM-DD' 에서 n 일 전(로컬 달력) */
const minusDaysLocal = (ymd, n) => {
    const c = new Date(ymd + 'T00:00:00'); c.setDate(c.getDate() - n);
    return `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, '0')}-${String(c.getDate()).padStart(2, '0')}`;
};

/** 접기 사유에 덮이면 안 되는 출처 — 그 자체가 '왜 이 값인지'의 답이다 */
const KEEP_SOURCE_BADGE = new Set(['ai-carry', 'cadence-carry', 'holiday-off', 'weekend-off', 'ai-mibal', 'transmit', 'transmit-none', 'transmit-picked', 'refill', 'locrec', 'insp-list']);

/** 값의 출처를 항목 아래에 표시. res = autoValueFor 결과 그대로(전날 피킹 버튼이 전송일을 본다 — 없으면 버튼 숨김) */
const markSourceBadge = (task, source, detail = '', dayValue = null, res = null) => {
    paintDayApply(task, dayValue);
    paintPickMark(task, source, res);
    const el = document.getElementById(`sim-src-${task.id}`);
    if (!el) return;
    const b = SOURCE_BADGE[source] || SOURCE_BADGE.last7;
    const base = 'w-[64px] sm:w-[84px] shrink-0 text-center text-[11px] truncate';   // 줄 레이아웃 유지
    el.className = b.muted
        ? `${base} font-medium text-gray-400 dark:text-gray-500`
        : `${base} font-bold rounded-md ${b.cls}`;
    el.textContent = b.text;
    // 접기 판정이 이 자리에 '펼친 사유' 를 쓸 때 원래 글씨를 보관해 둔다.
    // 새로 쓸 때 보관값을 버리지 않으면, 사유가 사라질 때 **옛 출처**가 되살아난다.
    delete el.dataset.srcText;
    delete el.dataset.warn;
    // 🛡 출처 자체가 '왜 평소와 다른지'를 설명하는 배지는 접기 사유에 덮이면 안 된다.
    //    연휴 밀림은 값이 크게 튀는 것이 **정상**이라, 덮이면 화면에는 '평소와 다름'(outlier)만
    //    남아 경고처럼 읽히고, 정작 이유인 '연휴 밀림'은 끝내 보이지 않는다.
    if (KEEP_SOURCE_BADGE.has(source)) el.dataset.keepSrc = '1';
    else delete el.dataset.keepSrc;
    // 왜 그 값이 나왔는지(예: '월요일엔 7/8회 진행')를 함께 보여준다.
    // 0 이 들어간 칸을 보고 고장으로 오해하지 않도록 근거가 필요하다.
    el.title = detail ? `${b.tip}

${detail}` : b.tip;
};

/** 작업량 입력 칸을 SIM_TASKS로부터 만든다.
 *  성격별(출고 / 입고·제작 / 그 외)로 구획을 나눠 한눈에 구분되게 한다. */
/** 작업량 입력 목록 — 카드 대신 '한 줄에 한 업무'인 표 형태로 촘촘하게 세운다.
 *  (카드 10여 개가 격자로 흩어져 있으면 어느 업무가 얼마인지 훑기 어렵다)
 *  줄 구성:  업무명 ........ [입력] 개 · 값 출처
 */
/** @returns {boolean} 실제로 입력칸을 다시 그렸는가(= DOM 의 값이 날아갔는가) */
const renderSimTaskInputs = () => {
    const host = document.getElementById('sim-task-list');
    if (!host) return false;
    const sig = timeTaskSig(SIM_TIME_TASKS);
    const qtySig = SIM_TASKS.map(t => `${t.id}:${t.key}`).join('|');   // key 포함 — 기존 10개는 id 가 고정이라 이름만 바뀌면 다시 그리지 않았다
    const refKeys = [...forecastExcludedTasks()];
    const adminKey = adminTaskOn() ? adminTaskKey() : '';
    const refSig = refKeys.join('|') + '#' + adminKey;
    // 이미 지금 목록대로 그려져 있으면 옛 세대가 아니다
    if (host.dataset.built === 'true' && host.dataset.timeSig === sig && host.dataset.qtySig === qtySig
        && host.dataset.refSig === refSig) {
        simInputsStale = false;
        return false;
    }
    host.dataset.built = 'true';
    host.dataset.timeSig = sig;
    host.dataset.qtySig = qtySig;
    host.dataset.refSig = refSig;
    simInputsStale = false;

    const ROW = `flex items-center gap-2.5 px-3 py-2 border-b border-gray-100 dark:border-gray-700/60 last:border-b-0
                 transition hover:bg-gray-50 dark:hover:bg-gray-900/30
                 focus-within:bg-indigo-50/50 dark:focus-within:bg-indigo-900/20`;
    // w-20 → sm 부터 w-24. 모바일에서 입력칸이 96px 를 고정으로 먹으면 행이 넘친다.
    const NUM = `w-20 sm:w-24 bg-transparent border-0 border-b border-transparent p-0 text-right text-[17px] leading-tight font-extrabold tabular-nums
                 text-gray-900 dark:text-white placeholder:text-gray-300 dark:placeholder:text-gray-600
                 focus:outline-none focus:ring-0 focus:border-indigo-400`;

    // 업무명은 관리자 설정에서 오는 임의 문자열이다 — 따옴표 하나에 줄 전체가 깨진다
    const row = (t) => `
        <div id="sim-row-${escapeHtml(t.id)}" data-row-id="${escapeHtml(t.id)}" class="pred-sim-row ${escapeHtml(ROW)}">
            <button type="button" id="sim-on-${escapeHtml(t.id)}" data-on-kind="qty" data-task-id="${escapeHtml(t.id)}" tabindex="-1" class="pred-on-toggle shrink-0 inline-flex items-center p-[2px] rounded-full bg-emerald-500" style="width:24px;height:14px;"></button>
            <span class="flex-1 min-w-0 sm:min-w-[5.5rem] truncate text-sm font-bold text-gray-700 dark:text-gray-200" title="${escapeHtml(t.label)}">${escapeHtml(t.label)}</span>
            <input id="sim-qty-${escapeHtml(t.id)}" type="number" min="0" placeholder="0" inputmode="numeric" class="${escapeHtml(NUM)}">
            <span class="w-4 text-[11px] text-gray-400 dark:text-gray-500">개</span>
            <span id="sim-src-${escapeHtml(t.id)}" class="w-[64px] sm:w-[84px] shrink-0 text-center text-[11px] font-semibold text-gray-400 dark:text-gray-500 truncate">지난 7회 평균</span>
            <button type="button" id="sim-pick-${escapeHtml(t.id)}" data-task-id="${escapeHtml(t.id)}" tabindex="-1"
                    class="pred-pick-mark shrink-0 hidden"></button>
            <button type="button" id="sim-day-${escapeHtml(t.id)}" data-task-id="${escapeHtml(t.id)}" tabindex="-1"
                    class="pred-day-apply shrink-0 text-center text-[11px] leading-tight tabular-nums hidden"></button>
        </div>`;

    const timeRow = (t) => `
        <div id="sim-row-t-${escapeHtml(t.id)}" data-row-id="t-${escapeHtml(t.id)}" class="pred-sim-row ${escapeHtml(ROW)}">
            <button type="button" id="sim-on-t-${escapeHtml(t.id)}" data-on-kind="time" data-task-id="${escapeHtml(t.id)}" tabindex="-1" class="pred-on-toggle shrink-0 inline-flex items-center p-[2px] rounded-full bg-emerald-500" style="width:24px;height:14px;"></button>
            <span class="flex-1 min-w-0 sm:min-w-[5.5rem] truncate text-sm font-bold text-gray-700 dark:text-gray-200" title="${escapeHtml(t.label)} — 인원이 늘면 그만큼 시간이 더해집니다">${escapeHtml(t.label)}</span>
            <label class="shrink-0 text-[11px] text-gray-400 dark:text-gray-500 whitespace-nowrap"
                   title="이 업무를 하는 인원. 인원을 올리면 1인 시간만큼 총 시간이 자동으로 더해집니다(1명 340분 → 2명 680분). 0명으로 두면 그날은 하지 않는 업무로 보고 시간도 0이 됩니다.">동시
                <input id="sim-workers-${escapeHtml(t.id)}" type="number" min="0" step="1" value="1"
                       class="w-8 bg-transparent border-0 border-b border-gray-200 dark:border-gray-600 p-0 text-center tabular-nums
                              text-[12px] font-bold text-gray-600 dark:text-gray-200 focus:outline-none focus:ring-0">명</label>
            <input id="sim-time-${escapeHtml(t.id)}" type="number" min="0" step="10" placeholder="0" inputmode="numeric" class="${escapeHtml(NUM)}">
            <span class="w-4 text-[11px] text-gray-400 dark:text-gray-500">분</span>
            <span id="sim-src-t-${escapeHtml(t.id)}" class="w-[64px] sm:w-[84px] shrink-0 text-center text-[11px] font-semibold text-gray-400 dark:text-gray-500 truncate">지난 4주 평균</span>
        </div>`;

    const block = (title, sub, rowsHtml, tone = '') => `
        <div class="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-800/40">
            <div class="flex items-baseline gap-2 px-3 py-2 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700">
                <span class="text-[11px] font-extrabold tracking-wider ${tone || 'text-gray-500 dark:text-gray-400'}">${title}</span>
                ${sub ? `<span class="text-[11px] text-gray-400 dark:text-gray-500 truncate">${sub}</span>` : ''}
            </div>
            ${rowsHtml}
        </div>`;

    // 🧺 기본업무(2026-12-18 사용자 요청) — 매일 보는 업무 8개를 정한 순서로 맨 위 한 묶음에. 물량 줄·시간 줄이 섞인다.
    //    줄(id·칸)은 그대로라 읽기·저장·접기는 묶음과 상관없다. 목록에 없는 업무(기록이 없어 안 뽑힌 시간 업무 등)는 건너뛴다.
    //    여기 넣은 업무는 아래 다른 묶음에서 뺀다(한 업무가 두 번 나오면 칸 id 가 겹친다).
    const shown = activeTimeTasks();
    const basicNames = namesOf(BASIC_SIM_TASKS, State.appConfig);
    const basicSet = new Set(basicNames);
    const basicRows = basicNames.map(n => {
        const q = SIM_TASKS.find(t => t.key === n);
        if (q) return row(q);
        const tt = shown.find(t => t.key === n);
        return tt ? timeRow(tt) : '';
    }).join('');
    const basicBlock = basicRows ? block('기본업무', '매일 보는 업무', basicRows, 'text-emerald-600 dark:text-emerald-300') : '';

    const qtyBlocks = basicBlock + SIM_GROUPS.map(g => {
        const rows = g.ids.map(id => SIM_TASKS.find(t => t.id === id)).filter(t => t && !basicSet.has(t.key));
        return rows.length > 0 ? block(escapeHtml(g.label), '', rows.map(row).join('')) : '';
    }).join('');

    // 자주 하는 업무와 가끔 하는 업무를 나눈다 — 목록이 길어져도 위쪽은 평소 모습 그대로 남는다
    const freqTime = shown.filter(t => !t.rare && !basicSet.has(t.key));
    const rareTime = shown.filter(t => t.rare && !basicSet.has(t.key));
    const timeBlock =
        (freqTime.length > 0
            ? block('담당 · 시간 업무', '처리량이 없는 업무 — 총 투입시간(분)', freqTime.map(timeRow).join(''),
                    'text-indigo-500 dark:text-indigo-300')
            : '')
        + (rareTime.length > 0
            ? block('가끔 하는 시간 업무', '진행 빈도가 낮은 업무', rareTime.map(timeRow).join(''),
                    'text-indigo-400 dark:text-indigo-300/80')
            : '');

    // 예전에는 '항목이 많아 한 줄씩이면 화면을 넘친다' 는 이유로 lg 부터 2열이었다.
    // 지금은 자동값 그대로인 업무가 접혀 평소 3~6줄이라 그 이유가 없어졌고, 2열에서는
    // 한 칸이 ~320px 라 고정폭(입력·단위·출처배지·'하는 날' 버튼)에 밀려 업무명이
    // 0px 까지 눌려 잘렸다(실측: 직진배송·관리자 개별업무 등 6개). 아주 넓을 때만 2열로 둔다.
    // 2열은 **아주 넓을 때만**. 1536px(2xl)에서 켜면 바깥 레이아웃(1.35fr) 때문에
    // 한 칸이 ~394px 뿐이라, 1열에서 없앤 잘림이 그 구간으로 그대로 옮겨간다.
    // 🚫 계산 제외 업무 — 줄은 남기되 입력칸 없이 최근 4주 실적만 참고로 보여 준다.
    //    pred-sim-row·sim-row-* 를 쓰지 않는다 — 접기·읽기(readSimInputs)·저장·스냅샷에 끼지 않게.
    //    관리자 개별업무 줄만 인원 칸(sim-admin-workers)이 있다 — 시간은 계산에서 빼고 인원만 정직원 가용에서 뺀다.
    //    sim-workers-* id 를 쓰지 않는다(시간형 인원 칸 정규식·readSimInputs 와 겹치지 않게).
    const adminInput = `
            <label class="shrink-0 text-[11px] text-gray-500 dark:text-gray-400 whitespace-nowrap"
                   title="관리자 개별업무를 하는 인원 — 이 인원만큼 정직원 가용에서 뺍니다. 관리자 인원을 바꾸면 정직원 가용 칸이 다시 계산됩니다">관리자
                <input id="sim-admin-workers" type="number" min="0" max="20" step="1" value="${escapeHtml(DEFAULT_ADMIN_WORKERS)}" inputmode="numeric"
                       class="w-8 bg-transparent border-0 border-b border-gray-200 dark:border-gray-600 p-0 text-center tabular-nums
                              text-[12px] font-bold text-gray-600 dark:text-gray-200 focus:outline-none focus:ring-0">명</label>`;
    const refRow = (key) => `
        <div data-ref-key="${escapeHtml(key)}" class="flex items-center gap-2.5 px-3 py-2 border-b border-gray-100 dark:border-gray-700/60 last:border-b-0${key === adminKey ? '' : ' opacity-60'}"
             title="${key === adminKey ? '시간은 업무 예상 계산에서 빼고, 인원만 정직원 가용에서 뺍니다' : '업무 예상 계산 제외 — 입력·합계·필요 인원·확정 계획에 넣지 않습니다'}">
            <span class="flex-1 min-w-0 sm:min-w-[5.5rem] truncate text-sm font-bold text-gray-500 dark:text-gray-400">${escapeHtml(key)}</span>${key === adminKey ? adminInput : ''}
            <span data-ref-text class="shrink-0 text-right text-[11px] text-gray-400 dark:text-gray-500 truncate">—</span>
            <span class="w-[64px] sm:w-[84px] shrink-0 text-center text-[11px] font-semibold rounded-md bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400">계산 제외</span>
        </div>`;
    const refBlock = refKeys.length > 0
        ? block('참고 · 계산 제외', '업무 예상에 넣지 않는 업무 — 최근 4주 실적', refKeys.map(refRow).join(''))
        : '';

    host.className = 'grid grid-cols-1 min-[1800px]:grid-cols-2 gap-3 items-start';
    host.innerHTML = qtyBlocks + timeBlock + refBlock;
    paintSimRefRows();
    paintAllOnToggles();
    return true;
};

/** 계산 제외 참고 줄의 숫자 — 최근 4주 실적(시간형 통계와 같은 함수). 이력이 바뀌면 autoFillSimInputs 가 다시 칠한다. */
const paintSimRefRows = () => {
    const host = document.getElementById('sim-task-list');
    if (!host) return;
    const data = 이력();
    host.querySelectorAll('[data-ref-key]').forEach(el => {
        const key = el.getAttribute('data-ref-key');
        const out = el.querySelector('[data-ref-text]');
        if (!out) return;
        const st = computeTimeTaskStats(data, key, 28);
        out.textContent = (!st || !(st.hitDays > 0))
            ? '최근 4주 기록 없음'
            : `${st.sampleDays}일 중 ${st.hitDays}일 · 하루 평균 팀 합계 ${st.teamMinutes}분 · 평균 ${st.workers}명`;
    });
};

// 🧮 담당 업무의 '1인 기준 시간(분)'. 인원을 바꾸면 이 값 × 인원으로 총 투입시간을 다시 잡는다.
const timeTaskUnit = new Map();   // 업무명 → 1인 시간(분). id 는 목록 재구성 때 바뀌므로 키로 쓰지 않는다

const setTimeUnit = (t, minutes, workers) => {
    const w = Math.max(0, Math.round(Number(workers) || 0));
    if (w <= 0) return;              // 0명일 때는 1인 기준을 덮지 않는다(그대로 보존)
    // 분을 비웠을 때도 기준을 덮지 않는다. 덮으면 기준이 0 이 되어, 그 뒤 인원을 올려도
    // 분이 0 으로 남고 '기준 없음' 안내까지 떠서 사용자가 영문을 모른 채 막힌다.
    if (!(Number(minutes) > 0)) return;
    timeTaskUnit.set(t.key, Math.max(0, Math.round((Number(minutes) || 0) / w)));
};

/** 시간형 업무 입력칸 채우기 */
const setTimeInputs = (t, { minutes, workers }) => {
    const mEl = document.getElementById(`sim-time-${t.id}`);
    if (mEl) mEl.value = (minutes == null || minutes === 0) ? '' : Math.round(minutes);
    const wEl = document.getElementById(`sim-workers-${t.id}`);
    if (wEl) wEl.value = Math.max(0, Math.round(Number(workers) || 0));
    paintOnToggle('time', t.id);
};

const markTimeSourceBadge = (t, source, detail = '') => {
    const el = document.getElementById(`sim-src-t-${t.id}`);
    if (!el) return;
    const saved = source === 'planned-time';
    const zero = source === 'zero-default';
    const base = 'w-[64px] sm:w-[84px] shrink-0 text-center text-[11px] truncate';
    el.className = saved
        ? `${base} font-bold rounded-md bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300`
        : `${base} font-medium text-gray-400 dark:text-gray-500`;
    const CAD_TEXT = { 'cadence-on': '하는 날', 'cadence-off': '안 하는 날' };
    el.textContent = saved ? '저장값' : (zero ? '기본 0명' : (CAD_TEXT[source] || '지난 4주 평균'));
    delete el.dataset.srcText;   // 보관해 둔 옛 글씨를 버린다(markSourceBadge 와 같은 이유)
    delete el.dataset.warn;
    const tip = saved
        ? '이 날짜에 직접 저장해 둔 투입시간입니다. 실적 평균보다 먼저 적용됩니다.'
        : (zero
            ? '기본 0명으로 두는 업무입니다. 평균을 미리 깔지 않으니 계획 시간이 부풀지 않고, 하는 날에 인원만 올리면 계획에 들어갑니다.'
            : (CAD_TEXT[source]
                ? '매일 하지 않는 업무라 진행 빈도(요일·마지막 진행 뒤 며칠째·주당 횟수)로 하는 날만 하루치를 넣습니다.'
                : '최근 4주 업무 기록의 실제 투입시간을 근무일 1일 평균으로 낸 값입니다.'));
    el.title = detail ? `${tip}

${detail}` : tip;
};

/** 📉 오늘 값이 없는 업무는 접어 둔다.
 *  업무가 열댓 개인데 대부분 0인 날이 많아, 0인 줄이 화면 절반을 먹는다.
 *  숨긴 개수를 버튼으로 보여 주고, 누르면 모두 펼친다(값을 넣으려면 펼쳐야 하므로). */
let showEmptySimRows = false;

const isEmptyRowValue = (el) => {
    if (!el) return true;
    const v = String(el.value ?? '').trim();
    return v === '' || Number(v) === 0;
};

// ───────────────────────────────────────────────────────────
// 작업량 입력의 상태 — 접기 판정과 저장 범위를 가른다
// ───────────────────────────────────────────────────────────
/** 행별 접기 판정 재료. 키는 수량형=업무명, 시간형='t:'+업무명.
 *  autoFillSimInputs 가 화면을 채울 때 같이 채운다 — 그래야 화면에 실제로 들어간 값과 같다. */
const simRowMeta = new Map();

/** ✍️ 사람이 직접 고친 물량 칸(업무명).
 *
 *  저장이 '손댄 칸만' 으로 바뀐 뒤로 이 집합이 **유일한 판단축**이다. 오염되면
 *  사용자가 넣지 않은 값이 수기값으로 굳고, 비면 사용자 입력이 저장되지 않는다.
 *  채우는 곳은 입력 이벤트 2곳뿐이고, 비우는 곳은 autoFillSimInputs(화면을 덮는 모든 경로)·
 *  저장 완료·자동값·날짜 변경·전체 초기화다.
 *
 *  원래 목적은 '사람이 일부러 넣은 0' 과 '자동 추정이 넣은 0' 의 구분이었다 —
 *  자동으로 들어간 0 을 저장하면 그 0 이 다음부터 자동 추정을 이겨 그 날은 영구히 0 이 된다
 *  (실제로 교환반품이 9/15·16·17·22·28 에 0 으로 굳어 있었다). */
let simDirtyQty = new Set();
/** 시간형(분·인원)도 따로 센다 — 예전에는 수량형만 추적했다. */
let simDirtyTime = new Set();
/** 관리자 개별업무 인원 칸(sim-admin-workers)을 손댔는가 — 손댔을 때만 저장한다 */
let simDirtyAdmin = false;
/** 계획 작업량에 저장 안 한 손댄 칸이 있는지 — 날짜 변경·화면 떠나기 확인용 */
export const isSimDirty = () => simDirtyQty.size > 0 || simDirtyTime.size > 0 || simDirtyAdmin;

/** 코드가 값을 다시 계산해 넣었을 때 접기 판정 재료도 같이 고친다.
 *  안 고치면 접힘 버튼 title 이 화면에 없는 옛 숫자를 보여 주고, outlier 판정도 옛 값으로 내려진다. */
const 덮어쓴meta = (metaKey, value, source) => {
    const m = simRowMeta.get(metaKey);
    if (!m) return;
    simRowMeta.set(metaKey, { ...m, value: Number(value) || 0, source: source ?? m.source });
};

const applyEmptyRowFolding = () => {
    const host = document.getElementById('sim-task-list');
    const wrap = document.getElementById('sim-empty-wrap');
    if (!host) return;

    // ⚠️ 숨기는 방법은 절대 바꾸지 않는다 — class 토글이라 DOM 에 그대로 남는다.
    //    행을 지우면 readSimInputs 가 '입력칸이 없는 업무는 건너뛴다' 로 되어 있어
    //    📌 계획 확정이 빈 계획을 찍고, 그 업무가 전부 '계획 외' 로 집계돼 정확도가 망가진다.
    let hidden = 0;
    const 접힌것 = [];
    const markRow = (rowId, fold, label, value) => {
        const row = document.getElementById(`sim-row-${rowId}`);
        if (!row) return;
        const hide = fold && !showEmptySimRows;
        row.classList.toggle('hidden', hide);
        if (hide) {
            hidden++;
            // 시간형은 분이다 — 단위 없이 수량과 나란히 쓰면 개수로 읽힌다
            const 단위 = String(rowId).startsWith('t-') ? '분' : '';
            접힌것.push(`${label} ${value > 0 ? value.toLocaleString() : 0}${단위}`);
        }
    };

    // 왜 펼쳐져 있는지를 **출처 배지 자리에** 쓴다(칸을 더 만들지 않는다 — 업무명이 잘린다).
    // 출처는 title 에 남으므로 마우스를 올리면 확인할 수 있다.
    const 사유표시 = (id, reason) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (el.dataset.warn === '1') return;   // 방금 띄운 경고를 덮지 않는다
        // '연휴 밀림' 등 출처가 곧 설명인 배지는 **그 배지가 더 정확한 사유일 때만** 지킨다.
        // ⚠️ 전부 막으면 안 된다 — 사용자가 직접 고친 칸('고친 칸')이 '연휴 밀림'으로 남고,
        //    기준 속도가 없어 계획에서 통째로 빠지는 'no-uph' 경고까지 가려진다.
        if (el.dataset.keepSrc === '1' && (reason === 'outlier' || reason === 'core')) return;
        const 글 = (reason && reason !== 'saved') ? (FOLD_REASON_TEXT[reason] || '') : '';
        if (!글) {
            // 사유가 없거나 '내가 넣은 값' 이면 출처 배지를 그대로 둔다(이미 색으로 구분된다)
            if (el.dataset.srcText) { el.textContent = el.dataset.srcText; delete el.dataset.srcText; }
            return;
        }
        if (!el.dataset.srcText) el.dataset.srcText = el.textContent;
        el.textContent = 글;
    };

    const alwaysKeys = simAlwaysTasks();
    SIM_TASKS.forEach(t => {
        const meta = simRowMeta.get(t.key);
        const el = document.getElementById(`sim-qty-${t.id}`);
        // meta 가 아직 없으면(첫 렌더 등) 예전 기준으로 폴백한다
        // 폴백에서도 '손댄 칸은 접지 않는다' 는 규칙이 먼저다.
        // (preserveDirty 로 meta 를 못 채운 칸이 여기로 온다 — 방금 넣은 0 이 사라지면 안 된다)
        const always = alwaysKeys.has(t.key);
        const reason = simDirtyQty.has(t.key) ? 'edited'
            : (meta ? foldReasonFor({ ...meta, dirty: false, always })
                    : (always ? 'core' : (isEmptyRowValue(el) ? null : 'edited')));
        사유표시(`sim-src-${t.id}`, reason);
        markRow(t.id, reason === null, t.label, meta ? meta.value : (Number(el?.value) || 0));
    });
    SIM_TIME_TASKS.forEach(t => {
        const meta = simRowMeta.get('t:' + t.key);
        const noTime = isEmptyRowValue(document.getElementById(`sim-time-${t.id}`));
        const noOne  = (Number(document.getElementById(`sim-workers-${t.id}`)?.value) || 0) <= 0;
        const always = alwaysKeys.has(t.key);
        const reason = simDirtyTime.has(t.key) ? 'edited'
            : (meta ? foldReasonFor({ ...meta, dirty: false, always })
                    : (simZeroTasks().has(t.key) ? 'zero-default'
                       : (always ? 'core' : (!(noTime || noOne) ? 'edited' : null))));
        사유표시(`sim-src-t-${t.id}`, reason);
        markRow(`t-${t.id}`, reason === null, t.label, meta ? meta.value : 0);
    });

    // 구획 안이 전부 숨겨졌으면 구획째로 숨긴다(빈 제목만 남지 않도록)
    host.querySelectorAll(':scope > div').forEach(block => {
        const rows = block.querySelectorAll('.pred-sim-row');
        if (rows.length === 0) return;
        const allHidden = [...rows].every(r => r.classList.contains('hidden'));
        block.classList.toggle('hidden', allHidden);
    });

    if (!wrap) return;
    if (hidden === 0 && !showEmptySimRows) { wrap.innerHTML = ''; return; }
    // 접힌 업무의 이름·값을 title 에 전부 담는다 — 숫자가 사라진 게 아님을 확인할 수 있게.
    const 목록 = 접힌것.join(' · ');
    wrap.innerHTML = `
        <button type="button" id="sim-empty-toggle"
                title="${escapeHtml(목록 || '')}"
                class="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg
                       text-gray-500 dark:text-gray-400 bg-gray-100/70 dark:bg-gray-700/50
                       hover:bg-gray-200 dark:hover:bg-gray-600 transition">
            ${escapeHtml(showEmptySimRows ? '▴ 자동값 그대로인 업무 접기' : `▾ 자동값 그대로 ${hidden}개 보기`)}
        </button>`;
};

// ───────────────────────────────────────────────────────────
// 시뮬레이션 UI 핸들러
// ───────────────────────────────────────────────────────────
/** 화면을 자동값·저장값으로 채운다.
 *  @param {boolean} opts.preserveDirty 사람이 고친 칸은 건드리지 않는다(늦게 도착한 데이터용). */
const autoFillSimInputs = (dateStr, opts = {}) => {
    if (!dateStr) return;
    let preserveDirty = !!opts.preserveDirty;
    // 펼침은 '보기 상태' 라 함부로 되돌리지 않는다 — 새로고침·탭 전환마다 접히면
    // 사용자가 방금 펼친 것이 사라진다. 다른 날짜로 넘어갈 때와 자동값으로 되돌릴 때만 끈다
    // (전체 초기화가 켜 둔 펼침이 세션 내내 남는 것도 그 두 경로에서 정리된다).
    if (opts.resetFoldView) showEmptySimRows = false;
    const data = 이력();
    const config = State.appConfig;

    // 업무 이력·설정이 늦게 도착하면 업무 목록도 그때 정해진다 — 바뀌었으면 입력칸을 다시 그린다
    // (시간형은 수량형 키를 빼고 뽑으므로 항상 수량형이 먼저다)
    // ⚠️ 다시 그리면 innerHTML 교체로 **타이핑한 값이 이미 사라진다.** 그 상태에서
    //    preserveDirty 로 그 칸을 건너뛰면 빈 칸 + dirty 가 남아 저장 때 0 으로 굳는다.
    //    지킬 값이 없으므로 그때는 전체를 다시 채운다.
    // ⚠️ '목록이 바뀌었다' 가 아니라 '실제로 다시 그렸다' 로 판정한다.
    //    업무 id 는 그대로인데 auto 모드만 바뀌면 ensureSimLists 는 true 지만 DOM 은 그대로다.
    //    그때까지 preserveDirty 를 끄면, 멀쩡히 살아 있는 사용자의 입력을 자동값으로 덮는다.
    if (ensureSimLists(true) && renderSimTaskInputs()) preserveDirty = false;
    paintSimRefRows();   // 계산 제외 참고 줄 — 입력칸이 아니라 다시 그려도 지킬 값이 없다

    // 접기 판정에 쓸 재료를 같이 모은다. 여기서 모아야 화면에 실제로 들어간 값과 같다
    //  — 나중에 따로 계산하면 화면 숫자와 판정이 어긋난다.
    simRowMeta.clear();
    const uphMap = computeTaskUPHs(data);      // 루프 밖에서 1회

    // 모든 업무가 기본 등록 — 예정 물량이 있으면 그 값, 없으면 업무별 자동값
    SIM_TASKS.forEach(t => {
        if (preserveDirty && simDirtyQty.has(t.key)) return;   // 사람이 고친 칸은 그대로 둔다
        const res = autoValueFor(dateStr, t, data);
        const { value, source, detail, dayValue } = res;
        setQty(t.id, value);
        markSourceBadge(t, source, detail, dayValue, res);
        simRowMeta.set(t.key, {
            kind: 'qty',
            value: Number(value) || 0,
            source,
            uph: uphMap[t.key] || 0,
            // '평소' 는 배지 '지난 7회 평균' 과 같은 숫자를 쓴다(화면과 어긋나지 않게)
            // (매일 하는 업무는 그 요일의 평소 값 — 월요일이 많은 것은 '평소와 다름' 이 아니다)
            base: res.usual ?? computeLast7Avg(data, t.key),
            sample: analyzeCadence(data, t.key)?.hits || 0
        });
    });

    // 시간으로 잡는 업무(개인담당업무 등) — 저장값 › 실적 평균
    const zeroKeysForFold = simZeroTasks();
    SIM_TIME_TASKS.forEach(t => {
        if (preserveDirty && simDirtyTime.has(t.key)) return;
        const v = autoTimeValueFor(dateStr, t, data);
        setTimeInputs(t, v);
        timeTaskUnit.set(t.key, Math.max(0, Math.round(Number(v.unitMinutes ?? v.minutes) || 0)));
        markTimeSourceBadge(t, v.source, v.detail);
        simRowMeta.set('t:' + t.key, {
            kind: 'time',
            value: Number(v.minutes) || 0,
            source: v.source,
            zeroDefault: zeroKeysForFold.has(t.key)
        });
    });

    // 가용 인원 — 관리자 인원 칸은 손댄 값(preserveDirty) › 그날 저장값 › 기본 1명
    const adminEl = document.getElementById('sim-admin-workers');
    const keepAdmin = !!(preserveDirty && simDirtyAdmin && adminEl);
    const staffInfo = computeAvailableStaff(dateStr, config, State.persistentLeaveSchedule, data,
        keepAdmin ? { adminWorkers: adminEl.value } : {});
    if (adminEl && !keepAdmin) adminEl.value = staffInfo.adminWorkers;
    if (adminEl) adminEl.dataset.applied = String(staffInfo.excludedCount);   // 정직원 칸에서 지금 빼 둔 인원(바뀐 만큼만 반영하는 기준)
    const elStaff = document.getElementById('sim-staff-fulltime');
    if (elStaff) elStaff.value = staffInfo.available;
    // 이 날짜에 저장해 둔 업무 제외시간이 있으면 그 값으로 (없으면 비운다)
    const exEl = document.getElementById('sim-exclude-min');
    if (exEl) {
        const savedEx = getPlannedExcludeMinutesForDate(dateStr);
        exEl.value = (savedEx != null && savedEx > 0) ? savedEx : '';
    }
    paintExcludeHint();

    renderLeaveInfo(staffInfo);
    paintStaffTotal();
    // 🔑 이 함수는 '화면을 자동값·저장값으로 덮는다' 는 뜻이다. 그러니 여기서 '손댐' 기록을
    //    비운다. 안 비우면 가장 위험한 경로가 열린다 — fetchPlannedData().then 이 사용자가
    //    타이핑한 직후 늦게 도착해 화면을 덮는데 dirty 는 남아, 저장을 누르면 **사용자가
    //    넣지 않은 값이 '수기값' 으로 저장된다.** 새로고침 버튼·탭 진입·설정 저장 후
    //    재채움까지 네 경로가 여기서 한 번에 막힌다.
    //    ⚠️ 그래서 이 함수 안에서는 setQty/setTimeInputs 같은 '코드가 값을 넣는' 경로만
    //       써야 한다(그 함수들은 input 이벤트를 발생시키지 않아 dirty 를 오염시키지 않는다).
    if (!preserveDirty) { simDirtyQty = new Set(); simDirtyTime = new Set(); simDirtyAdmin = false; forgetOnTogglePrev(); }
    applyEmptyRowFolding();
};

/** 제외시간 옆 안내 문구 ('1시간 20분 차감') */
const paintExcludeHint = () => {
    const hint = document.getElementById('sim-exclude-hint');
    if (!hint) return;
    const m = readExcludeMinutes();
    const saved = getPlannedExcludeMinutesForDate(document.getElementById('sim-target-date')?.value);
    hint.textContent = m > 0 ? `${fmtMin(m)} 차감${saved != null && saved === m ? ' · 저장됨' : ''}` : '10분 단위';
    paintStaffChip();
};

/** 휴무자 명단 — 이름과 종류를 한 덩어리(칩)로 묶어 줄바꿈이 이름 사이를 끊지 않게 한다.
 *  (예전에는 "홍길동(휴직)"이 "홍 / 길동 / (휴직)"처럼 글자 단위로 쪼개져 읽을 수 없었다) */
const renderLeaveInfo = (staffInfo) => {
    const el = document.getElementById('sim-on-leave-info');
    if (!el) return;
    // 업무 예상 인원에서 뺀 관리자 인원(관리자 개별업무 줄의 인원 칸) — 실제로 뺀 수만 보인다
    const excl = staffInfo.excludedCount > 0
        ? ` <span class="text-gray-400 dark:text-gray-500">· 관리자 ${escapeHtml(staffInfo.excludedCount)}명 제외</span>` : '';
    const tail = `<span class="whitespace-nowrap">총 ${escapeHtml(staffInfo.total)}명 중 <strong class="text-gray-700 dark:text-gray-200">${escapeHtml(staffInfo.available)}명 가용</strong>${excl}</span>`;

    if (!staffInfo.onLeaveList || staffInfo.onLeaveList.length === 0) {
        el.innerHTML = `<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="whitespace-nowrap text-[11px] font-bold text-gray-600 dark:text-gray-300">등록된 휴무 없음</span>
            ${tail}
        </div>`;
        return;
    }

    const chips = staffInfo.onLeaveList.map(e => `
        <span class="inline-flex items-center gap-1 whitespace-nowrap px-1.5 py-0.5 rounded-md
                     bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
            <span class="font-bold text-gray-600 dark:text-gray-300">${escapeHtml(e.member)}</span>
            <span class="text-gray-400 dark:text-gray-500">${escapeHtml(e.type)}</span>
        </span>`).join('');

    el.innerHTML = `<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="whitespace-nowrap text-[11px] font-bold text-gray-600 dark:text-gray-300">휴무 ${staffInfo.onLeaveList.length}명</span>
        ${chips}
        ${tail}
    </div>`;
};

/** 정직원 + 알바 합계 표시 */
const paintStaffTotal = () => {
    const f = Number(document.getElementById('sim-staff-fulltime')?.value) || 0;
    const p = Number(document.getElementById('sim-staff-parttimer')?.value) || 0;
    const el = document.getElementById('sim-staff-total');
    if (el) el.textContent = Math.round(f + p).toLocaleString();
    paintStaffChip();
};

/** 접어 둔 '인원' 칸의 요약 칩 — 열지 않아도 현재 값이 보이도록 한다. */
const paintStaffChip = () => {
    const chip = document.getElementById('sim-staff-chip');
    if (!chip) return;
    const f = Number(document.getElementById('sim-staff-fulltime')?.value) || 0;
    const p = Number(document.getElementById('sim-staff-parttimer')?.value) || 0;
    const ex = readExcludeMinutes();
    const parts = [`가용 ${Math.round(f + p)}명`];
    if (p > 0) parts.push(`알바 ${p}명 포함`);
    if (ex > 0) parts.push(`제외 ${fmtMin(ex)}`);
    chip.textContent = parts.join(' · ');
};

const readSimInputs = () => {
    // ⚠️ 입력칸이 없는 업무는 건너뛴다. 0 으로 읽으면, 목록이 늘어난 직후처럼 아직 칸이
    //    안 그려진 업무를 '작업량 저장'이 0 으로 덮어써 예정 물량이 조용히 사라진다.
    const tasks = {};
    SIM_TASKS.forEach(t => {
        const el = document.getElementById(`sim-qty-${t.id}`);
        if (!el) return;
        tasks[t.key] = Number(el.value) || 0;
    });
    const timeTasks = {};
    activeTimeTasks().forEach(t => {
        const mEl = document.getElementById(`sim-time-${t.id}`);
        const wEl = document.getElementById(`sim-workers-${t.id}`);
        if (!mEl && !wEl) return;
        timeTasks[t.key] = {
            minutes: Math.max(0, Math.round(Number(mEl?.value) || 0)),
            workers: Math.max(0, Math.round(Number(wEl?.value) || 0))
        };
    });
    const staffFulltime = Number(document.getElementById('sim-staff-fulltime')?.value) || 0;
    const staffPart = Number(document.getElementById('sim-staff-parttimer')?.value) || 0;
    // 관리자 개별업무 인원 — 칸이 없거나(제외 업무에 없음) 잘못된 값이면 null(= 저장값·기본값)
    const adminWorkers = normalizeAdminWorkers(document.getElementById('sim-admin-workers')?.value);
    return { tasks, timeTasks, staffFulltime, staffPart, excludeMinutes: readExcludeMinutes(), adminWorkers };
};

/** ⏱ 업무 제외시간 — 그날 업무 외의 일(회의·행사·정리 등)로 빠지는 시간(1인 기준, 10분 단위) */
const readExcludeMinutes = () => {
    const raw = Number(document.getElementById('sim-exclude-min')?.value) || 0;
    if (raw <= 0) return 0;
    return Math.round(raw / EXCLUDE_STEP_MIN) * EXCLUDE_STEP_MIN;   // 10분 단위로 맞춤
};

/** 쉬는 날 칩 — 주말/공휴일을 같은 자리에 세운다.
 *  simulateOneDay 결과(r)를 그대로 받는다. 평일이면 빈 문자열. */
const offDayChip = (r, { pad = 'px-1.5 py-0.5', lead = '' } = {}) => {
    const cls = `text-[11px] font-bold ${pad} rounded ${lead}`;
    if (r?.holiday) {
        const nm = r.holidayName || '공휴일';
        return ` <span class="${cls} bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300"`
             + ` title="${escapeHtml(nm)}">공휴일</span>`;
    }
    if (r?.weekend) {
        return ` <span class="${cls} bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">주말</span>`;
    }
    return '';
};

const simulateOneDay = (dateStr, inputs, taskUPH, config) => {
    const stdHours = config?.standardDailyWorkHours || { weekday: 8, weekend: 4 };
    const weekend = isWeekendDate(dateStr);
    const holiday = !weekend && isHolidayDate(dateStr);
    const holidayName = holiday ? holidayNameOf(dateStr) : '';
    // ⚠️ 주중 공휴일에 dailyHours 를 주말값(4h)으로 줄이지 않는다.
    //    자동값 0 처리는 국내배송 한 업무에만 걸리는데 분모만 반으로 줄이면,
    //    입고가 잡힌 공휴일에 '필요 인원'이 오히려 2배로 뜬다(실제로 출근하는 날이 그렇다).
    //    공휴일은 **표시(배지)로만** 알리고 계산 기준은 평일 그대로 둔다.
    const dailyHours = weekend ? (Number(stdHours.weekend) || 4) : (Number(stdHours.weekday) || 8);

    // 업무 제외시간을 빼고 남는 '실제 업무에 쓸 수 있는 시간'(1인 기준)
    // 제외시간이 하루 업무시간을 다 먹으면 필요 인원이 0으로 나와 오히려 오해를 부른다.
    // 최소 30분은 남겨 두고 계산한다(그만큼 인원이 폭증하는 결과로 보이도록).
    const excludeMinutes = Math.min(
        Math.max(0, Math.round(Number(inputs.excludeMinutes) || 0)),
        Math.max(0, Math.round((dailyHours - 0.5) * 60))
    );
    const excludeHours = excludeMinutes / 60;
    const netDailyHours = Math.max(0.5, dailyHours - excludeHours);

    const availableTotal = Math.round(inputs.staffFulltime + inputs.staffPart);

    // ① 수량으로 잡는 업무 — 물량 ÷ UPH = 인시
    const taskTimes = {};
    let qtyHours = 0;
    SIM_TASKS.forEach(t => {
        const qty = inputs.tasks[t.key] || 0;
        const uph = taskUPH[t.key] || 0;
        const hours = (qty > 0 && uph > 0) ? qty / uph : 0;
        taskTimes[t.key] = { qty, uph, hours, elapsed: 0 };
        qtyHours += hours;
    });

    // ② 시간으로 잡는 업무 — 실적에서 온 '실제로 붙어 있던 시간'이라 가동률로 다시 깎지 않는다
    const timeTaskTimes = {};
    let timeElapsedFloor = 0, timeHours = 0;
    activeTimeTasks().forEach(t => {
        const e = (inputs.timeTasks || {})[t.key] || {};
        const workers = Math.max(0, Math.round(Number(e.workers) || 0));
        // 인원 0명 = 그날은 하지 않는 업무 → 시간도 0으로 본다
        const minutes = workers > 0 ? Math.max(0, Math.round(Number(e.minutes) || 0)) : 0;
        // 입력칸은 '총 투입시간(인분)'. 인원이 늘면 그만큼 총시간이 커지고(각자 자기 몫),
        // 각자 붙어 있는 시간은 총시간을 인원으로 나눈 값이다.
        const hours = minutes / 60;               // 인시(사람×시간)
        const elapsed = workers > 0 ? hours / workers : 0;   // 담당자 한 사람이 붙어 있는 시간
        timeTaskTimes[t.key] = { minutes, workers, hours, elapsed };
        timeHours += hours;
        timeElapsedFloor = Math.max(timeElapsedFloor, elapsed);
    });

    // ②-b 보정 계획의 추가 시간(계획 밖 반복 업무·돌발 여유, js/lib/forecast-correct-apply.js) — 담당 업무처럼 인원이 묶이는
    //     시간으로 보고 timeHours 에만 더한다. 누가 언제 할지 모르는 시간이라 실 소요시간 하한(timeElapsedFloor)에는 넣지 않는다.
    //     inputs.extraHours 가 없으면 아무것도 바뀌지 않는다(결과 칸도 추가하지 않는다).
    const extraTimes = {};
    let extraHours = 0;
    if (inputs.extraHours) {
        Object.entries(inputs.extraHours).forEach(([k, h]) => {
            const v = Number(h);
            if (Number.isFinite(v) && v > 0) { extraTimes[k] = v; extraHours += v; }
        });
        timeHours += extraHours;
    }

    const totalHours = qtyHours + timeHours;

    // ③ 담당 업무에 묶이는 인력 — 그 시간 동안 이 사람들은 다른 업무를 할 수 없다.
    //    묶이는 양을 인원(FTE)으로 환산해 가용 인원에서 뺀 뒤, 나머지로 물량 업무를 계산한다.
    //    (예전에는 담당 업무 시간에도 전체 인원이 물량 업무를 하는 것으로 계산돼 시간이 짧게 나왔다)
    const tiedFTE = netDailyHours > 0 ? timeHours / netDailyHours : 0;
    const qtyStaff = Math.max(0, availableTotal - tiedFTE);
    const qtyRate = qtyStaff * UTILIZATION_OF();                 // 물량 업무에 붙는 팀의 시간당 처리 인시
    const staffShortForQty = qtyHours > 0 && qtyRate <= 0;  // 담당 업무가 인원을 다 먹은 경우
    const qtyElapsed = qtyRate > 0 ? qtyHours / qtyRate : 0;
    Object.keys(taskTimes).forEach(k => {
        taskTimes[k].elapsed = qtyRate > 0 ? taskTimes[k].hours / qtyRate : 0;
    });

    // ④ 필요 인원 — 물량 업무는 가동률을 감안하고, 담당 업무는 실제 시간 그대로 더한다
    const rawRequiredFTE = netDailyHours > 0
        ? (qtyHours / UTILIZATION_OF() + timeHours) / netDailyHours
        : 0;
    const requiredFTE = Math.round(rawRequiredFTE);
    const gap = availableTotal - requiredFTE;

    // ⑤ 시간 관점
    //  - totalHours   : 총 소요시간 = 모든 업무의 인시 합계
    //  - elapsedHours : 실 소요시간 = 물량 업무를 남은 인원으로 끝내는 시간과,
    //                   담당자가 담당 업무에 붙어 있는 시간 중 더 긴 쪽
    //  - slackHours   : 다 끝내고 남는 시간(+) / 정규 시간을 넘기는 시간(-)
    const elapsedHours = Math.max(qtyElapsed, timeElapsedFloor);
    const elapsedCappedByTimeTask = timeElapsedFloor > qtyElapsed && timeElapsedFloor > 0;
    const capacityHours = availableTotal * netDailyHours * UTILIZATION_OF();   // 그날 처리 가능한 인시
    const slackHours = netDailyHours - elapsedHours;

    return {
        date: dateStr, weekend, holiday, holidayName, dailyHours, netDailyHours, excludeMinutes,
        taskTimes, timeTaskTimes, qtyHours, timeHours, totalHours,
        tiedFTE, qtyStaff, staffShortForQty, qtyElapsed,
        elapsedHours, elapsedCappedByTimeTask, capacityHours, slackHours,
        rawRequiredFTE, requiredFTE, availableTotal, gap,
        ...(inputs.extraHours ? { extraTimes, extraHours } : {})
    };
};

// ───────────────────────────────────────────────────────────
// 📐 보정 계획 켜기(2026-11-05) — 화면 계획·필요 인원·운영 계획·슬랙 훅은 simulateDayPlan 을 쓴다.
//    보정은 지난 실적으로 업무별 편향·계획 밖 반복 업무·돌발 여유를 더한다(js/lib/forecast-correct.js).
//    ⚠️ 스냅샷 얼리기(buildAutoForecastSnapshot·buildForecastSnapshot)는 보정 전(simulateOneDay) 그대로 —
//       얼린 기본 계획이 보정과 비교하는 기준이라, 여기에 보정을 섞으면 비교가 영구히 망가진다.
//    스위치: mainConfig.forecastCorrection.on(관리자 > 기타 기본 설정). 칸이 없으면 켬. 끄면 결과가 예전과 완전히 같다
//    (correction 칸만 붙는다).
// ───────────────────────────────────────────────────────────
const CORRECT_CTX_LOOKBACK_DAYS = 80;           // 오늘 − 80일 ~ 어제 — 계산 창(40근무일)·앞으로 10근무일 대상일을 덮는다
const CORRECT_CTX_RETRY_MS = 10 * 60 * 1000;    // 못 읽었으면 10분 뒤 다시
let liveCorrectCtx = null;          // { day, snapshots, failed, at }
let liveCorrectCtxLoading = null;
// 세대 번호 — 읽는 동안 스냅샷이 저장·삭제되면 올라간다. 읽기를 시작할 때와 다르면 그 결과는 버리고 다시 읽는다.
let correctCtxGen = 0;
// 같은 탭에서 대시보드를 다시 열 때(다른 화면에 갔다 오면 모듈이 새로 뜬다) 지난 스냅샷 80일을 다시 읽지 않게 sessionStorage 에 30분 둔다
//   (js/lib/session-cache.js — 날짜·계정이 같을 때만). 스냅샷 저장·삭제(세대가 바뀜)·읽기 실패면 지운다. 로그아웃 때 js/lib/local-caches.js 가 지운다.
const CORRECT_CTX_SESSION_KEY = 'forecastCorrectCtxCache';
const CORRECT_CTX_SESSION_TTL_MS = 30 * 60 * 1000;
const bumpCorrectGen = () => { correctCtxGen++; removeCache(sessionStore(), CORRECT_CTX_SESSION_KEY); };

export const isForecastCorrectionOn = () => State.appConfig?.forecastCorrection?.on !== false;
// 진행 여부 3단계 표시(2026-11-09) — 끄면 표시와 correction.presence 만 비고 숫자는 그대로다. 얼리기는 스위치와 무관(attachCorrected). 칸이 없으면 켬
const isForecastPresenceOn = () => State.appConfig?.forecastCorrection?.presence !== false;

/** 보정에 쓸 지난 스냅샷을 하루 한 번 읽어 둔다. 던지지 않는다. @returns {Promise<boolean>} 쓸 수 있으면 true */
export async function ensureCorrectCtx() {
    const today = getTodayDateString();
    const fresh = () => liveCorrectCtx && liveCorrectCtx.day === today
        && (!liveCorrectCtx.failed || Date.now() - liveCorrectCtx.at < CORRECT_CTX_RETRY_MS);
    if (fresh()) return !liveCorrectCtx.failed;
    if (!State.db || !State.auth?.currentUser) return false;
    if (liveCorrectCtxLoading) return liveCorrectCtxLoading;
    const owner = State.auth.currentUser.uid || '';
    {
        const cached = readCache(sessionStore(), CORRECT_CTX_SESSION_KEY, { ttlMs: CORRECT_CTX_SESSION_TTL_MS, day: today, owner });
        if (cached && typeof cached === 'object' && !Array.isArray(cached)) {
            liveCorrectCtx = { day: today, snapshots: cached, failed: false, at: Date.now() };
            forgetTodayStatus();
            return true;
        }
    }
    liveCorrectCtxLoading = (async () => {
        try {
            // 읽는 사이 세대가 바뀌면(스냅샷 저장·삭제) 그 결과는 버리고 다시 읽는다 — 최대 3번
            for (let attempt = 0; attempt < 3; attempt++) {
                const gen = correctCtxGen;
                let next;
                try {
                    const snapshots = await fetchForecastSnapshots(addDays(today, -CORRECT_CTX_LOOKBACK_DAYS), addDays(today, -1), { strict: true });
                    next = { day: today, snapshots: snapshots || {}, failed: false, at: Date.now() };
                } catch (e) {
                    console.warn('[보정 계획] 지난 스냅샷을 못 읽어 보정 전 계획을 씁니다:', e);
                    next = { day: today, snapshots: null, failed: true, at: Date.now() };
                }
                if (gen === correctCtxGen) {
                    liveCorrectCtx = next;
                    if (next.failed) removeCache(sessionStore(), CORRECT_CTX_SESSION_KEY);
                    else writeCache(sessionStore(), CORRECT_CTX_SESSION_KEY, next.snapshots, { day: today, owner });
                    break;
                }
                liveCorrectCtx = null;
            }
        } finally {
            liveCorrectCtxLoading = null;
        }
        forgetTodayStatus();
        return !!liveCorrectCtx && !liveCorrectCtx.failed;
    })();
    return liveCorrectCtxLoading;
}

/** 보정 사본이 새로 실린 뒤 — 오늘 현황 기억을 지우고 열려 있는 화면을 다시 그린다.
 *  메인 띠(js/widget-today-progress.js)는 이 파일을 거꾸로 import 할 수 없어 이벤트로 알린다. */
const redrawAfterCorrectCtx = () => {
    forgetTodayStatus();
    try {
        if (document.getElementById('sim-result-container')) {
            renderForecastSummary();
            runSimulation({ silent: true });
        }
        if (forecastView === 'today' && document.getElementById('today-progress-body')) renderTodayProgress();
    } catch (e) { /* 화면이 없으면 무시 */ }
    try { window.dispatchEvent(new CustomEvent('forecast-correction-ready')); } catch (e) {}
};
/** 지난 스냅샷을 지우거나 다시 읽은 뒤 — 보정에 쓰는 사본도 다시 읽고 업무 예상 화면을 다시 그린다.
 *  (오늘·앞날 스냅샷은 읽는 범위(어제까지) 밖이라 확정·자동 저장 뒤에는 부르지 않는다) */
const refreshCorrectCtx = () => {
    bumpCorrectGen();
    liveCorrectCtx = null;
    void reloadCorrectCtxAndRedraw();
};
/** 다시 읽고, 오늘 것이 실렸을 때만 다시 그린다(로그인 전·실패 때 그리기 ↔ 다시 읽기가 맴돌지 않게). 겹쳐 불러도 한 번만. */
let correctReloadPending = null;
const reloadCorrectCtxAndRedraw = () => {
    if (correctReloadPending) return correctReloadPending;
    correctReloadPending = ensureCorrectCtx()
        .then(() => {
            correctReloadPending = null;
            if (liveCorrectCtx && liveCorrectCtx.day === getTodayDateString()) redrawAfterCorrectCtx();
        })
        .catch(() => { correctReloadPending = null; });
    return correctReloadPending;
};

/** 사람이 정한 업무(배율 1, 추가 시간 없음) — 예정 물량·저장한 시간·오늘 실적 + 부르는 쪽이 준 칸(화면에서 고친 칸·'진행 시' 물량) */
const manualKeysOf = (dateStr, sources, extra) => {
    const out = new Set(extra || []);
    Object.entries(sources || {}).forEach(([k, s]) => { if (s === 'planned' || s === 'planned-time' || s === 'actual') out.add(k); });
    const data = 이력();
    activeTimeTasks().forEach(t => {
        try { if (autoTimeValueFor(dateStr, t, data)?.source === 'planned-time') out.add(t.key); } catch (e) {}
    });
    return out;
};

/** 보정 계획이 걸린 하루 계획. opts.manualKeys = 사람이 정한 업무(더 넣을 것). 던지지 않는다(실패면 보정 전).
 *  돌려주는 값 = simulateOneDay 결과 + correction{applied, reason?, reserveHours, extra{업무:시간}, factors, zeroed, notes, presence} (+ raw = 보정 전 결과)
 *  presence{업무:{state,p,dayH,kind}} 는 표시 전용 — 숫자에 쓰지 않고, 구하다 실패해도 보정은 그대로 건다. */
const simulateDayPlan = (dateStr, inputs, taskUPH, config, opts = {}) => {
    const r0 = simulateOneDay(dateStr, inputs, taskUPH, config);
    const off = (reason) => ({ ...r0, correction: { applied: false, reason } });
    if (!isForecastCorrectionOn()) return off('off');
    const today = getTodayDateString();
    if (liveCorrectCtx && liveCorrectCtx.day !== today) {
        // 날짜가 바뀌었다(창을 켜 둔 채 자정을 넘김) — 다시 읽기를 걸고, 실리면 다시 그린다. 그동안은 보정 전
        void reloadCorrectCtxAndRedraw();
        return off('loading');
    }
    if (!liveCorrectCtx) return off('loading');
    if (liveCorrectCtx.failed) return off(NOTE_SNAP_FETCH_FAILED);
    try {
        const sources = sourcesOf(dateStr, 이력());
        const base = planBaseOf(inputs, taskUPH, r0, SIM_TASKS.map(t => t.key));
        let sureKeys = [];
        let presenceOk = isForecastPresenceOn();
        if (presenceOk) {
            try {
                sureKeys = sureKeysOf(dateStr, 이력());
                // 오늘 이미 시작한 업무는 표시만 뺀다(숫자는 그대로) — 스냅샷은 오늘 실적을 쓰지 않는 계획이라 여기서만 뺀다
                if (dateStr === today) sureKeys = [...sureKeys, ...presenceDoneKeys(이력().find(d => d.id === dateStr))];
            }
            catch (e) { presenceOk = false; console.warn('[진행 여부] 판정 제외 업무를 못 구해 표시를 뺍니다:', e); }
        }
        const c = correctPlan(correctInputOf(base, {
            target: dateStr, today, history: 이력(), snapshots: liveCorrectCtx.snapshots,
            cfg: State.appConfig, excluded: forecastExcludedTasks(), sources, sureKeys
        }));
        const noExtraKeys = [...noExtraKeysOf(sources, inputs.tasks), ...timeNoExtraKeysOf(dateStr, inputs)];
        const ap = correctedInputs(inputs, taskUPH, c, manualKeysOf(dateStr, sources, opts.manualKeys), { noExtraKeys, fullKeys: opts.fullKeys });
        const r1 = simulateOneDay(dateStr, ap.inputs, ap.taskUPH, config);
        if (![r1.rawRequiredFTE, r1.totalHours, r1.elapsedHours].every(Number.isFinite)) return off(NOTE_CALC_FAILED);
        return { ...r1, raw: r0, correction: { applied: true, reserveHours: ap.reserveHours, extra: ap.extra,
                                               factors: ap.factors, extraP: ap.extraP, zeroed: ap.zeroed, notes: c.notes || [],
                                               presence: presenceOk ? ap.presence : {} } };
    } catch (e) {
        console.warn('[보정 계획] 계산 실패 — 보정 전 계획을 씁니다:', e);
        return off(NOTE_CALC_FAILED);
    }
};

const CORRECTION_REASON_TEXT = {
    off: '보정 꺼짐(관리자 설정)', loading: '보정 준비 중', [NOTE_SNAP_FETCH_FAILED]: '지난 계획을 못 읽어 보정 못 함',
    [NOTE_CALC_FAILED]: '보정 계산 실패'
};
/** '보정 적용' / '보정 전 계획' 배지. withRaw 면 '보정 전 n명 · x.x시간' 을 덧붙인다. */
const correctionBadge = (r, { withRaw = true } = {}) => {
    const c = r?.correction;
    if (!c) return '';
    if (!c.applied) {
        return `<span class="text-[11px] font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400"
                      title="${escapeHtml(CORRECTION_REASON_TEXT[c.reason] || c.reason || '')}">보정 전 계획</span>`;
    }
    const raw = r.raw;
    const tip = `지난 실적으로 업무별 편향·계획 밖 반복 업무·돌발 여유를 보정한 계획입니다.`
        + (raw ? ` 보정 전: 필요 ${raw.requiredFTE}명 · 총 ${(raw.totalHours || 0).toFixed(1)}시간` : '');
    return `<span class="text-[11px] font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300"
                  title="${escapeHtml(tip)}">보정 적용</span>`
        + (withRaw && raw ? `<span class="text-[11px] text-gray-400 dark:text-gray-500 ml-1">보정 전 ${escapeHtml(raw.requiredFTE)}명 · ${(raw.totalHours || 0).toFixed(1)}시간</span>` : '');
};
/** 업무 줄 툴팁에 붙일 보정 배율 문구 — 없으면 '' */
const factorNote = (r, key) => {
    const f = r?.correction?.applied ? r.correction.factors?.[key] : null;
    if (!f) return '';
    return f.fromPlan
        ? ` · 보정: 가끔 하는 업무(확률 ${Math.round((f.p || 0) * 100)}%) ×${f.m}`
        : ` · 보정 ×${f.m}`;
};
/** 계획 밖 반복 업무 시간 합(여유 제외) */
const extraTaskHoursOf = (r) => Object.values(r?.correction?.applied ? (r.correction.extra || {}) : {})
    .reduce((a, h) => a + (Number(h) || 0), 0);
/** 보정 추가 시간 합(계획 밖 반복 업무 + 돌발 여유) — timeHours 에 들어 있다 */
const correctionExtraOf = (r) => Number(r?.extraHours) || 0;

// 📐 진행 여부 3단계(2026-11-09) — 표시만 한다. 시간·인원은 이 값 때문에 바뀌지 않는다(js/lib/forecast-correct.js ⑤).
const PRESENCE_VIEW = {
    off: { text: '안 할 가능성', cls: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
           tip: '최근 기록으로는 안 할 가능성이 큰 날입니다.' },
    maybe: { text: '불확실', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
             tip: '할지 말지 반반인 날입니다.' },
    on: { text: '하는 날', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
          tip: '최근 기록으로는 하는 날입니다.' }
};
/** 그 업무 시간이 계획에 어떻게 들어 있는지 — kind 'plan' 은 지난 실적 배율, 그 밖(가끔 하는 업무)은 진행 확률 */
const PRESENCE_KIND_TIP = {
    plan: '시간은 하는 것으로 보고 지난 실적 배율을 반영한 값입니다(확률로 줄이지 않았습니다).',
    prob: '시간은 0 으로 빼지 않고 진행 확률을 반영한 값으로 계산에 들어 있습니다.'
};
const presenceKindTip = (kind) => PRESENCE_KIND_TIP[kind === 'plan' ? 'plan' : 'prob'];
const MAYBE_BASIS_TEXT = {
    none: '위 숫자에 안 넣음(안 할 때 기준)',
    prob: '위 숫자에 진행 확률만큼 넣음',
    plan: '위 숫자에 이미 넣음(지난 실적 배율 반영)'
};
const simTaskLabelOf = (key) => {
    const t = SIM_TASKS.find(x => x.key === key) || activeTimeTasks().find(x => x.key === key);
    return (t && t.label) || key;
};
/** 업무 줄에 붙일 진행 여부 배지 — 판정 대상이 아니면 '' */
const presenceChip = (r, key) => {
    const v = r?.correction?.presence?.[key];
    const view = v && PRESENCE_VIEW[v.state];
    if (!view) return '';
    const tip = `${view.tip} ${presenceKindTip(v.kind)} (최근 진행 확률 ${Math.round((Number(v.p) || 0) * 100)}%${Number(v.dayH) > 0 ? ` · 하는 날 평균 ${fmtH(v.dayH)}` : ''})`;
    return `<span class="ml-1 text-[11px] font-bold px-1.5 py-0.5 rounded ${view.cls}" title="${escapeHtml(tip)}">${escapeHtml(view.text)}</span>`;
};
/** 오늘·내일 카드의 한 줄 — '불확실'·'안 할 가능성' 건수. 없으면 '' */
const presenceCardLine = (r) => {
    const list = Object.entries(r?.correction?.presence || {});
    const names = (state) => list.filter(([, v]) => v?.state === state).map(([k]) => simTaskLabelOf(k)).sort();
    const maybe = names('maybe'), off = names('off');
    if (maybe.length === 0 && off.length === 0) return '';
    const parts = [maybe.length ? `불확실 ${maybe.length}건` : '', off.length ? `안 할 가능성 ${off.length}건` : ''].filter(Boolean);
    const tip = [maybe.length ? `불확실: ${maybe.join(', ')}` : '', off.length ? `안 할 가능성: ${off.join(', ')}` : '',
                 '표시만 합니다 — 시간과 필요 인원은 이 표시 때문에 바뀌지 않습니다.'].filter(Boolean).join('\n');
    return `<span class="text-gray-300 dark:text-gray-600">·</span><span class="font-bold text-amber-700 dark:text-amber-300" title="${escapeHtml(tip)}">진행 ${escapeHtml(parts.join(' · '))}</span>`;
};
/** 진행 판정이 '불확실'인 업무 → '진행 시' 패널 항목. 물량 업무는 qty, 시간형은 hours(qty 없음).
 *  시간형 hours 는 대안 계산 뒤 presenceAltHours 가 실제 대안 값으로 바꾼다. skip = 이미 패널에 있는 항목 */
const presenceMaybeTasks = (r, skip = []) => {
    const seen = new Set(skip.map(m => m.key));
    return Object.entries(r?.correction?.presence || {})
        .filter(([k, v]) => v?.state === 'maybe' && !seen.has(k))
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([key, v]) => {
            const base = { key, label: simTaskLabelOf(key), prob: v.p, presence: true, kind: v.kind };
            const qty = Number(r.raw?.taskTimes?.[key]?.qty) || 0;
            return qty > 0 ? { ...base, qty: Math.round(qty) }
                           : { ...base, hours: Number(r.raw?.timeTaskTimes?.[key]?.hours) || Number(v.dayH) || 0 };
        })
        .filter(m => m.qty > 0 || m.hours > 0);
};
/** 패널의 시간형 표시 시간을 실제 '진행 시' 계산값으로 맞춘다 */
const presenceAltHours = (maybeTasks, alt) => {
    maybeTasks.forEach(m => {
        if (!m.presence || m.hours == null) return;
        const h = Number(alt?.timeTaskTimes?.[m.key]?.hours);
        if (h > 0) m.hours = h;
    });
};

const runSimulation = ({ silent = false } = {}) => {
    const dateEl = document.getElementById('sim-target-date');
    const modeEl = document.getElementById('sim-mode');
    if (!dateEl?.value) {
        if (!silent) showAlert('대상일을 선택해주세요.', { title: '입력 확인', isError: true });
        else showResultPlaceholder();
        return;
    }
    const baseDate = dateEl.value;
    const mode = modeEl?.value || 'single';

    const baseInputs = readSimInputs();
    const taskUPH = computeTaskUPHs(이력());
    const cfg = State.appConfig;

    const dates = mode === 'batch7'
        ? Array.from({ length: 7 }, (_, i) => addDays(baseDate, i))
        : [baseDate];

    // 🔀 진행이 애매한 빈도형 업무 — 기본값은 0이지만, '진행할 때'의 결과도 함께 낸다.
    //    (사람이 직접 숫자를 넣어 둔 칸은 건드리지 않는다)
    const maybeTasks = [];
    if (mode === 'single') {
        SIM_TASKS.forEach(t => {
            if (t.auto !== 'cadence') return;
            if (refillValueFor(baseDate, t.key)) return;   // 지시서가 정한 날(0줄 포함)은 애매하지 않다
            if ((baseInputs.tasks[t.key] || 0) > 0) return;
            // 사람이 직접 0 을 넣었으면 '안 한다'고 정한 것이다 — 빈칸일 때만 애매하다고 본다
            if ((document.getElementById(`sim-qty-${t.id}`)?.value ?? '') !== '' && !baseInputs.tasks[t.key]) {
                const auto = cadenceValueFor(이력(), t.key, baseDate);
                if (!auto.uncertain || auto.dayValue <= 0) return;
            }
            if (todayActualQty(이력(), baseDate, t.key) != null) return;
            // 예정 물량에 0 이 저장돼 있어도 '안 하기로 정했다'로 보진 않는다(자동 0 이 그대로 저장된 경우가 많다)
            if ((getPlanned(baseDate, t.key) || 0) > 0) return;
            // 기준 속도가 없으면 물량을 넣어도 시간이 0 이라 '진행 시' 결과가 같게 나온다 — 혼란만 준다
            if (!(taskUPH[t.key] > 0)) return;
            // 판정은 빈도 그대로, '진행 시' 수량만 칸 아래 '하는 날' 값과 같게(로케이션 동선관리 = 변경 추천 건수)
            const cad = cadenceValueFor(이력(), t.key, baseDate);
            const info = locRecValueFor(baseDate, t, cad) || cad;
            if (info.uncertain && info.dayValue > 0) {
                maybeTasks.push({ key: t.key, label: t.label, qty: info.dayValue, prob: info.prob });
            }
        });
    }

    // 화면에서 사람이 고친 칸 — 보정이 배율·추가 시간을 걸지 않는다(js/lib/forecast-correct-apply.js manualKeys)
    const dirtyKeys = [...simDirtyQty, ...simDirtyTime];
    const results = dates.map((d, i) => {
        if (mode === 'single' || i === 0) {
            return simulateDayPlan(d, baseInputs, taskUPH, cfg, { manualKeys: dirtyKeys });
        }
        // batch 모드의 2일차 이후: 날짜별 자동값(예정 물량 우선) 사용
        const autoTasks = {};
        // 빈도형 업무는 autoQtyFor 안에서 그 주 배치표를 거친다(화면마다 같은 값)
        SIM_TASKS.forEach(t => { autoTasks[t.key] = autoQtyFor(d, t, 이력()); });
        const autoTimeTasks = {};
        activeTimeTasks().forEach(t => {
            const v = autoTimeValueFor(d, t, 이력());
            autoTimeTasks[t.key] = { minutes: v.minutes, workers: v.workers };
        });
        const staffInfo = computeAvailableStaff(d, cfg, State.persistentLeaveSchedule, 이력());
        const dayInputs = { tasks: autoTasks, timeTasks: autoTimeTasks,
                            staffFulltime: staffInfo.available, staffPart: baseInputs.staffPart,
                            excludeMinutes: getPlannedExcludeMinutesForDate(d) ?? baseInputs.excludeMinutes };
        return simulateDayPlan(d, dayInputs, taskUPH, cfg);
    });

    // 진행 판정 '불확실'인 업무도 같은 패널에 넣는다(물량·시간은 이미 입력에 있어 값을 새로 넣지 않는다)
    if (mode === 'single') maybeTasks.push(...presenceMaybeTasks(results[0], maybeTasks));

    // '진행 시' 시나리오 — 애매한 업무에 하는 날 물량을 넣고 한 번 더 계산
    let altResult = null;
    if (maybeTasks.length > 0) {
        const altTasks = { ...baseInputs.tasks };
        maybeTasks.forEach(m => { if (!m.presence) altTasks[m.key] = m.qty; });
        // 빈도형 '진행 시' 물량은 사람이 넣은 값으로 본다 — 보정이 확률로 또 줄이거나(가끔 하는 업무) 계획 밖 시간을 또 더하지 않게.
        // 진행 판정 항목은 배율을 유지한다(kind 'plan') / fromPlan 은 max(현재 h, 기본 시간) — 현재 예상보다 작아지지 않게
        altResult = simulateDayPlan(baseDate, { ...baseInputs, tasks: altTasks }, taskUPH, cfg, maybeAltKeys(maybeTasks, dirtyKeys));
        presenceAltHours(maybeTasks, altResult);
    }

    // 업무 예상 인원에서 뺀 관리자 수 — 부족할 때 '관리자 투입 검토' 안내에만 쓴다
    const excludedCount = mode === 'single'
        ? computeAvailableStaff(baseDate, cfg, State.persistentLeaveSchedule, 이력(),
            { adminWorkers: baseInputs.adminWorkers }).excludedCount : 0;
    renderSimResult(results, taskUPH, mode, { maybeTasks, altResult, excludedCount });
};

// ───────────────────────────────────────────────────────────
// 결과 렌더
// ───────────────────────────────────────────────────────────
// 과부족 표현은 색 배지(GAP_TONE)로 통일했다. 아이콘/글자색 헬퍼는 더 쓰지 않는다.
const gapText  = g => g > 1 ? `${Math.round(g)}명 여유` : (g < -1 ? `${Math.abs(Math.round(g))}명 부족` : '적정');
const fmtH     = h => `${(h || 0).toFixed(1)}h`;
/** 2.5 → '2시간 30분' (시간은 분 단위까지 봐야 감이 온다) */
const fmtHM = formatHM;   // 정의는 utils.js 한 곳에
/** 제외시간 표기: 90 → '1시간 30분' */
const fmtMin = (m) => fmtHM((Number(m) || 0) / 60);

/** 결과칸이 비어 있을 때 자리 안내 (오른쪽 칸이 휑하지 않도록) */
const resultPlaceholder = () => `
    <section class="rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 bg-white/60 dark:bg-gray-800/30
                    p-8 text-center text-gray-400 dark:text-gray-500">
        <p class="text-[11px] leading-relaxed">왼쪽에서 값을 고친 뒤 <b>시뮬레이션 실행</b>을 누르면<br>여기에 결과가 나옵니다.</p>
    </section>`;

const showResultPlaceholder = () => {
    const el = document.getElementById('sim-result-container');
    if (el) el.innerHTML = resultPlaceholder();
};

const renderSimResult = (results, taskUPH, mode, scenario = {}) => {
    const container = document.getElementById('sim-result-container');
    if (!container) return;

    const cardOpen = (title, sub) => `
        <section class="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
            <header class="px-4 md:px-5 py-3.5 border-b border-gray-100 dark:border-gray-700 flex flex-col md:flex-row md:items-center justify-between gap-1.5">
                <h4 class="text-sm font-extrabold text-gray-800 dark:text-white">${title}</h4>
                <div class="text-[11px] text-gray-400 dark:text-gray-500">${sub}</div>
            </header>`;

    if (mode === 'single') {
        const r = results[0];
        const tone = GAP_TONE(r.gap);
        const rows = SIM_TASKS.map(t => {
            const v = r.taskTimes[t.key];
            if (!v || v.qty <= 0) return '';
            // 소요시간이 긴 업무가 눈에 띄도록 막대를 함께 그린다.
            const w = r.totalHours > 0 ? Math.max(2, Math.round(v.hours / r.totalHours * 100)) : 0;
            return `<tr class="border-t border-gray-100 dark:border-gray-700/60">
                <td class="py-2 px-3 font-medium text-gray-700 dark:text-gray-200">${escapeHtml(t.label)}${presenceChip(r, t.key)}</td>
                <td class="py-2 px-3 text-right tabular-nums">${escapeHtml(v.qty.toLocaleString())}</td>
                <td class="py-2 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400">${v.uph > 0 ? v.uph.toFixed(1) : '<span class="text-gray-300 dark:text-gray-600">기준 없음</span>'}</td>
                <td class="py-2 px-3 text-right">
                    <div class="flex items-center justify-end gap-2">
                        <div class="hidden sm:block w-16 h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                            <div class="h-full bg-indigo-400 dark:bg-indigo-500 rounded-full" style="width:${escapeHtml(w)}%"></div>
                        </div>
                        <span class="font-bold tabular-nums text-gray-800 dark:text-gray-100"${factorNote(r, t.key) ? ` title="${escapeHtml(factorNote(r, t.key).replace(/^ · /, ''))}"` : ''}>${escapeHtml(v.uph > 0 ? fmtH(v.hours) : '—')}${factorNote(r, t.key) ? '<span class="text-teal-600 dark:text-teal-300">*</span>' : ''}</span>
                    </div>
                </td>
                <td class="py-2 px-3 text-right tabular-nums font-bold text-indigo-600 dark:text-indigo-300"
                    title="물량 업무에 투입되는 ${r.qtyStaff.toFixed(1)}명이 이 업무에만 붙었을 때 걸리는 시간${escapeHtml(r.timeHours > 0 ? ` (가용 ${r.availableTotal}명 − 담당 업무에 묶인 ${r.tiedFTE.toFixed(1)}명)` : '')}">${escapeHtml((v.uph > 0 && r.qtyStaff > 0) ? fmtHM(v.elapsed) : '—')}</td>
            </tr>`;
        }).filter(Boolean).join('');

        // ⏳ 시간으로 잡는 업무 — 수량·UPH 칸은 비우고 시간만 보여준다
        const timeRows = activeTimeTasks().map(t => {
            const v = r.timeTaskTimes?.[t.key];
            if (!v || v.minutes <= 0) return '';
            const w = r.totalHours > 0 ? Math.max(2, Math.round(v.hours / r.totalHours * 100)) : 0;
            return `<tr class="border-t border-gray-100 dark:border-gray-700/60 bg-indigo-50/30 dark:bg-indigo-900/10">
                <td class="py-2 px-3 font-medium text-gray-700 dark:text-gray-200">${escapeHtml(t.label)}
                    <span class="ml-1 text-[11px] font-bold text-indigo-500 dark:text-indigo-300">시간형</span>${presenceChip(r, t.key)}</td>
                <td class="py-2 px-3 text-right tabular-nums text-gray-400 dark:text-gray-600">${escapeHtml(v.minutes)}분</td>
                <td class="py-2 px-3 text-right tabular-nums text-gray-400 dark:text-gray-600">담당 ${escapeHtml(v.workers)}명</td>
                <td class="py-2 px-3 text-right">
                    <div class="flex items-center justify-end gap-2">
                        <div class="hidden sm:block w-16 h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                            <div class="h-full bg-indigo-300 dark:bg-indigo-600 rounded-full" style="width:${escapeHtml(w)}%"></div>
                        </div>
                        <span class="font-bold tabular-nums text-gray-800 dark:text-gray-100"${factorNote(r, t.key) ? ` title="${escapeHtml(factorNote(r, t.key).replace(/^ · /, ''))}"` : ''}>${escapeHtml(fmtH(v.hours))}${factorNote(r, t.key) ? '<span class="text-teal-600 dark:text-teal-300">*</span>' : ''}</span>
                    </div>
                </td>
                <td class="py-2 px-3 text-right tabular-nums font-bold text-indigo-600 dark:text-indigo-300"
                    title="총 ${escapeHtml(v.minutes)}분을 ${escapeHtml(v.workers)}명이 각자 ${Math.round(v.minutes / v.workers)}분씩 (인시 합계 ${escapeHtml(fmtH(v.hours))})">${escapeHtml(fmtHM(v.elapsed))}</td>
            </tr>`;
        }).filter(Boolean).join('');

        // 📐 보정 추가 시간 — 계획 밖 반복 업무(업무별)·돌발 여유. 담당 업무처럼 인원이 묶이는 시간으로 계산했다.
        const extraRow = (name, sub, hours, tip) => {
            const w = r.totalHours > 0 ? Math.max(2, Math.round(hours / r.totalHours * 100)) : 0;
            return `<tr class="border-t border-gray-100 dark:border-gray-700/60 bg-teal-50/40 dark:bg-teal-900/10" title="${escapeHtml(tip)}">
                <td class="py-2 px-3 font-medium text-gray-700 dark:text-gray-200">${escapeHtml(name)}
                    <span class="ml-1 text-[11px] font-bold text-teal-600 dark:text-teal-300">${escapeHtml(sub)}</span></td>
                <td class="py-2 px-3 text-right tabular-nums text-gray-400 dark:text-gray-600" colspan="2">—</td>
                <td class="py-2 px-3 text-right">
                    <div class="flex items-center justify-end gap-2">
                        <div class="hidden sm:block w-16 h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                            <div class="h-full bg-teal-300 dark:bg-teal-600 rounded-full" style="width:${escapeHtml(w)}%"></div>
                        </div>
                        <span class="font-bold tabular-nums text-gray-800 dark:text-gray-100">${escapeHtml(fmtH(hours))}</span>
                    </div>
                </td>
                <td class="py-2 px-3 text-right tabular-nums text-gray-400 dark:text-gray-600">—</td>
            </tr>`;
        };
        const extraRows = r.correction?.applied ? [
            ...Object.entries(r.correction.extra || {}).sort((a, b) => b[1] - a[1])
                .map(([k, h]) => extraRow(k, '계획 밖 반복 업무', h, '계획에 없지만 최근 자주 한 업무 — 하는 확률 × 하는 날 평균 시간')),
            ...((r.correction.reserveHours || 0) > 0
                ? [extraRow('돌발 여유', '보정', r.correction.reserveHours, '어쩌다 한 번 하는 업무의 하루 평균 시간(상한: 기본 총시간의 10%)')] : [])
        ].join('') : '';
        const extraH = correctionExtraOf(r);

        const stat = (label, value, sub, cls) => `
            <div class="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/30 p-3">
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500 tracking-wide">${label}</div>
                <div class="text-2xl font-black mt-1 ${cls || 'text-gray-900 dark:text-white'}">${value}</div>
                <div class="text-[11px] text-gray-400 dark:text-gray-500 mt-1">${sub}</div>
            </div>`;

        // ⏱ 시간 결과 — 다 끝내고 남는 시간(+) / 정규 시간을 넘기는 시간(-)
        const slackPositive = r.slackHours >= 0;
        const slackCls = r.availableTotal <= 0 ? 'text-gray-400'
            : (slackPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400');
        const slackLabel = r.availableTotal <= 0 ? '—'
            : (slackPositive ? `${fmtHM(r.slackHours)} 남음` : `${fmtHM(Math.abs(r.slackHours))} 초과`);

        // 🔀 진행이 애매한 업무 — '안 할 때(위 숫자)'와 '할 때'를 나란히 보여준다.
        //    실측: 그날 하는지 맞히는 정확도는 2/3 정도라, 한쪽만 보여주면 어느 쪽이든 틀린 계획이 된다.
        const { maybeTasks = [], altResult = null, excludedCount = 0 } = scenario;
        const maybeChips = (list) => `<div class="flex flex-wrap gap-1.5">
                        ${list.map(m => `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/70 dark:bg-gray-800/60 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/60">
                            ${escapeHtml(m.label)} ${escapeHtml(m.qty > 0 ? `${m.qty.toLocaleString()}개` : fmtH(m.hours))} · 확률 ${Math.round((m.prob || 0) * 100)}%</span>`).join('')}
                    </div>`;
        const maybePanel = (maybeTasks.length > 0 && altResult) ? `
                <div class="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-900/15 p-3 space-y-2">
                    ${maybeTasks.some(m => m.presence) ? `
                    <div class="text-[11px] font-extrabold text-amber-800 dark:text-amber-300">진행할지 애매한 업무 ${maybeTasks.length}건</div>
                    ${['none', 'prob', 'plan'].map(b => {
                        const list = maybeTasks.filter(m => maybeBasisOf(m, r.correction?.extra) === b);
                        return list.length === 0 ? '' : `
                    <div class="text-[11px] font-bold text-amber-700 dark:text-amber-300/90">${escapeHtml(MAYBE_BASIS_TEXT[b])}</div>
                    ${maybeChips(list)}`;
                    }).join('')}` : `
                    <div class="text-[11px] font-extrabold text-amber-800 dark:text-amber-300">
                        진행할지 애매한 업무 ${maybeTasks.length}건 — 위 숫자는 ${maybeTasks.some(m => (r.correction?.extra || {})[m.key] > 0)
                            ? '<b>진행 확률만큼만</b> 넣은 기준입니다(보정의 계획 밖 반복 업무)' : '<b>안 할 때</b> 기준입니다'}
                    </div>
                    ${maybeChips(maybeTasks)}`}
                    <div class="grid grid-cols-3 gap-2 text-center">
                        <div class="rounded-lg bg-white/70 dark:bg-gray-800/60 py-2">
                            <div class="text-[11px] font-bold text-gray-400">진행 시 필요 인원</div>
                            <div class="text-lg font-black text-amber-700 dark:text-amber-300">${escapeHtml(altResult.requiredFTE)}명</div>
                        </div>
                        <div class="rounded-lg bg-white/70 dark:bg-gray-800/60 py-2">
                            <div class="text-[11px] font-bold text-gray-400">진행 시 실 소요시간</div>
                            <div class="text-lg font-black text-amber-700 dark:text-amber-300">${escapeHtml(altResult.availableTotal > 0 ? fmtHM(altResult.elapsedHours) : '—')}</div>
                        </div>
                        <div class="rounded-lg bg-white/70 dark:bg-gray-800/60 py-2">
                            <div class="text-[11px] font-bold text-gray-400">진행 시 과부족</div>
                            <div class="text-lg font-black text-amber-700 dark:text-amber-300">${escapeHtml(gapText(altResult.gap))}</div>
                        </div>
                    </div>
                    <div class="text-[11px] text-amber-700/80 dark:text-amber-300/70">
                        ${maybeTasks.every(m => m.presence)
                            ? '정해졌다면 왼쪽 입력칸의 값을 고치고 다시 실행하세요. 고친 칸은 보정 없이 그대로 계산합니다.'
                            : '진행하기로 정해졌다면 왼쪽 입력칸의 <b>[하는 날]</b> 값을 눌러 넣고 다시 실행하세요.'}
                    </div>
                </div>` : '';

        container.innerHTML = `
        ${cardOpen(`${dayLabel(r.date)}${offDayChip(r, { lead: 'ml-1' })} ${correctionBadge(r)}`,
                   `기준 UPH 최근 4주 평균 · 1일 ${r.dailyHours}h${r.excludeMinutes > 0 ? ` − 제외 ${fmtMin(r.excludeMinutes)} = ${fmtHM(r.netDailyHours)}` : ''} · 가동률 ${(UTILIZATION_OF()*100)|0}%`)}
            <div class="p-4 md:p-5 space-y-4">
                <!-- 판단에 필요한 숫자 셋만 크게. 나머지 근거는 아래 '업무별 상세'에 접어 둔다. -->
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    ${stat('필요 인원', `${escapeHtml(r.requiredFTE)}<span class="text-sm font-bold text-gray-400 ml-0.5">명</span>`,
                           `가용 ${r.availableTotal}명`)}
                    ${stat('실 소요시간', r.availableTotal > 0 ? fmtHM(r.elapsedHours) : '—',
                           r.availableTotal <= 0 ? '가용 인원을 입력하세요'
                             : (r.elapsedCappedByTimeTask
                                 ? `담당 업무가 끝나는 시간에 걸림`
                                 : `투입 ${r.qtyStaff.toFixed(1)}명이 함께 할 때`),
                           'text-indigo-600 dark:text-indigo-300')}
                    ${stat(slackPositive ? '남는 시간' : '초과 시간', slackLabel,
                           `업무시간 ${fmtHM(r.netDailyHours)} 기준`,
                           slackCls)}
                </div>

                ${maybePanel}

                <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span class="text-sm font-extrabold px-3 py-1 rounded-full ${escapeHtml(tone.chip)}">${escapeHtml(gapText(r.gap))}</span>
                    <span class="text-[11px] text-gray-400 dark:text-gray-500">
                        총 소요시간 <b class="text-gray-600 dark:text-gray-300">${escapeHtml(fmtHM(r.totalHours))}</b> (인시 합계)
                        ${escapeHtml(r.excludeMinutes > 0 ? ` · 제외 ${fmtMin(r.excludeMinutes)} 반영` : '')}
                    </span>
                </div>
                ${(r.gap < -1 && excludedCount > 0) ? `<p class="-mt-2 text-[11px] font-bold text-rose-600 dark:text-rose-400">부족분은 관리자 투입 검토</p>` : ''}

                <details class="group">
                    <summary class="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none inline-flex items-center gap-1
                                    text-[11px] font-bold text-gray-500 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition">
                        <span class="transition-transform group-open:rotate-90">▸</span>업무별 상세
                    </summary>
                    <div class="mt-3 space-y-3">

                ${r.timeHours > 0 ? `<p class="text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed">
                    담당 업무 ${escapeHtml(fmtHM(r.timeHours - extraH))}${escapeHtml(extraH > 0 ? ` + 보정 추가 ${fmtHM(extraH)}` : '')}에 <b>${r.tiedFTE.toFixed(1)}명</b>이 묶여,
                    물량 업무에는 <b>${r.qtyStaff.toFixed(1)}명</b>이 투입되는 것으로 계산했습니다
                    (물량 업무 ${escapeHtml(r.staffShortForQty ? '계산 불가' : fmtHM(r.qtyElapsed))}).
                    ${r.elapsedCappedByTimeTask ? '실 소요시간은 <b>담당 업무 시간</b>에 걸려 있습니다 — 인원을 더 넣어도 그보다 빨리 끝나지 않습니다.' : ''}
                    ${r.staffShortForQty ? '<span class="text-rose-600 dark:text-rose-400 font-bold">담당 업무가 가용 인원을 모두 차지해 물량 업무를 할 사람이 없습니다.</span>' : ''}
                </p>` : ''}

                <div class="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                    <div class="overflow-x-auto">
                        <table class="w-full text-sm">
                            <thead class="text-[11px] text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900/40">
                                <tr>
                                    <th class="py-2.5 px-3 text-left font-bold">작업</th>
                                    <th class="py-2.5 px-3 text-right font-bold">수량 (개)</th>
                                    <th class="py-2.5 px-3 text-right font-bold">기준 UPH</th>
                                    <th class="py-2.5 px-3 text-right font-bold" title="이 업무에 들어가는 인시(사람×시간) 합계입니다.">총 소요시간</th>
                                    <th class="py-2.5 px-3 text-right font-bold" title="실제로 흘러가는 시간입니다. 물량 업무는 담당 업무에 묶인 인원을 뺀 '투입 인원' 기준, 담당 업무는 그 업무의 동시 인원 기준입니다.">실 소요시간</th>
                                </tr>
                            </thead>
                            <tbody>${(rows + timeRows + extraRows) || '<tr><td colspan="5" class="py-6 text-center text-gray-400">입력된 작업량이 없습니다.</td></tr>'}</tbody>
                            <tfoot class="bg-gray-50 dark:bg-gray-900/40 font-extrabold text-gray-800 dark:text-gray-100">
                                <tr class="border-t border-gray-200 dark:border-gray-700">
                                    <td class="py-2.5 px-3" colspan="3">합계</td>
                                    <td class="py-2.5 px-3 text-right tabular-nums">${escapeHtml(fmtH(r.totalHours))}</td>
                                    <td class="py-2.5 px-3 text-right tabular-nums text-indigo-600 dark:text-indigo-300">${escapeHtml(r.availableTotal > 0 ? fmtHM(r.elapsedHours) : '—')}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                    </div>
                </details>
            </div>
        </section>`;
    } else {
        const trows = results.map(r => {
            const tone = GAP_TONE(r.gap);
            return `
            <tr class="border-t border-gray-100 dark:border-gray-700/60 ${r.holiday ? 'bg-rose-50/40 dark:bg-rose-900/10' : (r.weekend ? 'bg-amber-50/40 dark:bg-amber-900/10' : '')}">
                <td class="py-2.5 px-3 font-medium text-gray-700 dark:text-gray-200 whitespace-nowrap">${escapeHtml(dayLabel(r.date))}${offDayChip(r, { pad: 'px-1' })}</td>
                <td class="py-2.5 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400">${escapeHtml(fmtH(r.totalHours))}</td>
                <td class="py-2.5 px-3 text-right tabular-nums font-bold text-indigo-600 dark:text-indigo-300">${escapeHtml(r.availableTotal > 0 ? fmtHM(r.elapsedHours) : '—')}</td>
                <td class="py-2.5 px-3 text-right tabular-nums font-bold ${r.availableTotal <= 0 ? 'text-gray-400' : (r.slackHours >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}">${escapeHtml(r.availableTotal > 0 ? (r.slackHours >= 0 ? `+${fmtHM(r.slackHours)}` : `-${fmtHM(Math.abs(r.slackHours))}`) : '—')}</td>
                <td class="py-2.5 px-3 text-right tabular-nums font-bold">${escapeHtml(r.requiredFTE)}</td>
                <td class="py-2.5 px-3 text-right tabular-nums font-bold">${escapeHtml(r.availableTotal)}</td>
                <td class="py-2.5 px-3 text-right"><span class="text-[11px] font-extrabold px-2 py-1 rounded-full ${escapeHtml(tone.chip)}">${escapeHtml(gapText(r.gap))}</span></td>
            </tr>`;
        }).join('');
        const sumRequired = results.reduce((s, r) => s + r.requiredFTE, 0);
        const sumAvail    = results.reduce((s, r) => s + r.availableTotal, 0);
        const shortageDays = results.filter(r => r.gap < -1).length;
        const surplusDays  = results.filter(r => r.gap > 1).length;
        const partN = Number(document.getElementById('sim-staff-parttimer')?.value) || 0;
        const exclM = results[0]?.excludeMinutes || 0;
        const sumHours = results.reduce((s, r) => s + r.totalHours, 0);

        const mini = (label, value, cls) => `
            <div class="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/30 p-2.5 text-center">
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500">${label}</div>
                <div class="text-base font-black mt-0.5 ${cls || 'text-gray-900 dark:text-white'}">${value}</div>
            </div>`;

        container.innerHTML = `
        ${cardOpen(`7일치 일괄 시뮬레이션 ${correctionBadge(results[0], { withRaw: false })}`, `대상일 외 6일은 자동값 사용 · 알바 ${partN}명 동일 적용${exclM > 0 ? ` · 업무 제외시간 ${fmtMin(exclM)} 반영` : ''}`)}
            <div class="p-4 md:p-5 space-y-4">
                <div class="grid grid-cols-[repeat(2,minmax(0,1fr))] md:grid-cols-[repeat(4,minmax(0,1fr))] gap-2.5">
                    ${mini('합계 필요', `${escapeHtml(sumRequired)}<span class="text-[11px] font-bold text-gray-400 ml-0.5">명·일</span>`)}
                    ${mini('합계 가용', `${escapeHtml(sumAvail)}<span class="text-[11px] font-bold text-gray-400 ml-0.5">명·일</span>`)}
                    ${mini('부족 일수', `${escapeHtml(shortageDays)}<span class="text-[11px] font-bold text-gray-400 ml-0.5">일</span>`, 'text-rose-600 dark:text-rose-400')}
                    ${mini('여유 일수', `${escapeHtml(surplusDays)}<span class="text-[11px] font-bold text-gray-400 ml-0.5">일</span>`, 'text-emerald-600 dark:text-emerald-400')}
                    ${mini('합계 총 소요시간', fmtHM(sumHours))}
                    ${mini('초과 예상 일수', `${results.filter(r => r.availableTotal > 0 && r.slackHours < 0).length}<span class="text-[11px] font-bold text-gray-400 ml-0.5">일</span>`, 'text-rose-600 dark:text-rose-400')}
                </div>
                <div class="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                    <div class="overflow-x-auto">
                        <table class="w-full text-sm">
                            <thead class="text-[11px] text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900/40">
                                <tr>
                                    <th class="py-2.5 px-3 text-left font-bold">일자</th>
                                    <th class="py-2.5 px-3 text-right font-bold" title="인시(사람×시간) 합계">총 소요시간</th>
                                    <th class="py-2.5 px-3 text-right font-bold" title="실제로 흘러가는 시간 — 담당 업무에 묶인 인원을 뺀 인원으로 물량 업무를 끝내는 시간과, 담당 업무가 끝나는 시간 중 더 긴 쪽">실 소요시간</th>
                                    <th class="py-2.5 px-3 text-right font-bold" title="정규 업무시간 대비 남는(+) / 초과(-) 시간">남는 시간</th>
                                    <th class="py-2.5 px-3 text-right font-bold">필요</th>
                                    <th class="py-2.5 px-3 text-right font-bold">가용</th>
                                    <th class="py-2.5 px-3 text-right font-bold">결과</th>
                                </tr>
                            </thead>
                            <tbody>${trows}</tbody>
                        </table>
                    </div>
                </div>
            </div>
        </section>`;
    }
};

// ───────────────────────────────────────────────────────────
// 업무 예상 — 오늘·내일 자동 요약 예측
// ───────────────────────────────────────────────────────────
/** 대상일의 자동 추정 입력값(DOM 미의존). AI 국내배송 + 7일평균 + 입고일정 중국제작 + 휴무 반영 가용인원. */
const computeAutoInputsForDate = (dateStr, excludeMinutes = 0, { ignoreActual = false } = {}) => {
    const cfg = State.appConfig;
    // 그 날짜에 저장해 둔 제외시간이 있으면 그 값이 우선
    const savedEx = getPlannedExcludeMinutesForDate(dateStr);
    if (savedEx != null) excludeMinutes = savedEx;

    // 가용 인원은 **실제 기록**으로 센다 — 오늘 출근·휴무 입력이 반영돼야 맞다.
    const staffInfo = computeAvailableStaff(dateStr, cfg, State.persistentLeaveSchedule, 이력());

    const 물량계산 = (data) => {
        // 우선순위: 예정 물량(수기 입력) > 업무별 자동값
        const tasks = {};
        SIM_TASKS.forEach(t => { tasks[t.key] = autoQtyFor(dateStr, t, data); });
        const timeTasks = {};
        activeTimeTasks().forEach(t => {
            const v = autoTimeValueFor(dateStr, t, data);
            timeTasks[t.key] = { minutes: v.minutes, workers: v.workers };
        });
        return { tasks, timeTasks };
    };

    const { tasks, timeTasks } = ignoreActual
        ? 오늘실적_없이(() => 물량계산(이력()))
        : 물량계산(이력());

    return { tasks, timeTasks, staffFulltime: staffInfo.available, staffPart: 0, excludeMinutes, staffInfo };
};

/** 👥 앞으로 N근무일의 인원 수급 전망 — 인력 운영 탭이 쓴다.
 *
 *  인력 운영 탭은 지금까지 '지나간 기간의 평균'만 보여줘서, 정작 필요한
 *  "앞으로 어느 날 사람이 모자라는가"를 알려주지 못했다. 예정 물량은 이미
 *  저장되고 있으니(업무 예상의 작업량 저장·예정 물량 입력), 그대로 먹이면 된다.
 *
 *  계산은 업무 예상과 완전히 같은 경로를 쓴다 — 두 화면이 다른 답을 내지 않도록.
 *  주말·공휴일은 건너뛴다.
 */
export const getStaffingOutlook = (workDays = 10, opts = {}) => {
    // 대시보드처럼 '업무 예상' 탭을 거치지 않고 부르면 업무 목록이 비어 있거나 옛 목록이다.
    // 여기서 맞추지 않으면 화면마다 계획 총시간이 다르게 나온다.
    try { ensureSimLists(); } catch (e) {}

    const taskUPH = computeTaskUPHs(이력());
    const cfg = State.appConfig;
    const out = [];

    // 📋 운영 계획(js/ui-ops-plan.js, 2026-11-05): opts.from = 시작일(그날이 쉬는 날이면 다음 업무일), opts.until = 이 날짜까지만.
    //    둘 중 하나라도 주면 nextWorkingDay 14일 한계로 남은 휴일 행은 버린다(아무도 출근 안 하는 날의 숫자를 내지 않게).
    //    인력 탭(ui-history-staffing.js)은 opts 없이 불러 예전 그대로다.
    const ranged = !!(opts && (opts.from || opts.until));
    let date = (opts && opts.from) || getTodayDateString();
    if (isOffDay(date)) date = nextWorkingDay(date);


    for (let i = 0; i < workDays && date; i++) {
        if (ranged && opts.until && date > opts.until) break;
        if (ranged && isOffDay(date)) break;
        let row;
        try {
            const inputs = computeAutoInputsForDate(date, 0);
            const r = simulateDayPlan(date, inputs, taskUPH, cfg);
            const planned = getPlannedQuantitiesForDate(date) || {};
            row = {
                date,
                requiredFTE: r.requiredFTE,
                available: r.availableTotal,
                gap: r.gap,
                totalHours: r.totalHours,
                onLeave: (inputs.staffInfo && inputs.staffInfo.onLeaveList) ? inputs.staffInfo.onLeaveList.length : 0,
                // 수기로 저장해 둔 예정 물량이 있는 날인지 — 없으면 자동 추정값이라 신뢰도가 낮다
                hasPlanned: Object.keys(planned).length > 0
            };
            // 📋 운영 계획용 덧칸(기존 칸은 그대로) — 이름 없이 수·시간만.
            //    taskHours = 업무별 '사람 시간'(필요 인원 계산과 같은 단위: 물량 업무는 가동률로 나눈 값, 시간 업무는 그대로)
            //    → 합 = rawRequiredFTE × netDailyHours.
            const taskHours = {};
            Object.entries(r.taskTimes || {}).forEach(([k, v]) => { const h = Number(v && v.hours) || 0; if (h > 0) taskHours[k] = (taskHours[k] || 0) + h / UTILIZATION_OF(); });
            Object.entries(r.timeTaskTimes || {}).forEach(([k, v]) => { const h = Number(v && v.hours) || 0; if (h > 0) taskHours[k] = (taskHours[k] || 0) + h; });
            // 📐 보정 계획의 계획 밖 반복 업무도 그 업무의 사람 시간으로 넣는다. 돌발 여유는 업무가 없어 reserveHours 로만 준다
            //    (보정이 걸린 날은 taskHours 합 + reserveHours = rawRequiredFTE × netDailyHours).
            // 한 사람 의존 리스크(js/lib/plan-build.js)는 '그 업무가 계획에 있나'를 보므로 추가 시간을 빼고 본다 — riskTaskHours
            const riskTaskHours = { ...taskHours };
            Object.entries(r.extraTimes || {}).forEach(([k, h]) => { if (k !== RESERVE_KEY && h > 0) taskHours[k] = (taskHours[k] || 0) + h; });
            const cor = r.correction || { applied: false };
            Object.assign(row, {
                rawRequiredFTE: r.rawRequiredFTE,
                netDailyHours: r.netDailyHours,
                holiday: !!r.holiday,
                holidayName: r.holidayName || '',
                rosterCount: (inputs.staffInfo && inputs.staffInfo.total) || 0,
                adminWorkers: (inputs.staffInfo && inputs.staffInfo.excludedCount) || 0,
                taskHours,
                riskTaskHours,
                // 📐 보정 — applied 면 위 숫자가 보정 값이고 raw* 가 보정 전
                correction: cor.applied
                    ? { applied: true, reserveHours: cor.reserveHours || 0,
                        rawRequiredFTE: r.raw.rawRequiredFTE, rawRequired: r.raw.requiredFTE, rawTotalHours: r.raw.totalHours }
                    : { applied: false, reason: cor.reason || null }
            });
        } catch (e) {
            console.warn('[staffing-outlook] 계산 실패:', date, e);
            row = { date, requiredFTE: 0, available: 0, gap: 0, totalHours: 0, onLeave: 0, hasPlanned: false, failed: true };
        }
        out.push(row);
        date = nextWorkingDay(date);
    }
    return out;
};

/** 📋 운영 계획 — 대상일 바로 앞 쉬는 날 묶음에 붙은 공휴일 이름(업무 예상 '연휴 뒤' 문구와 같은 규칙). 없으면 ''. */
export const precedingHolidayNameOf = (dateStr) => precedingHolidayName(dateStr);

/** 📋 운영 계획(확장-1 배치 초안·한 사람 의존) — 그날 출근 가능한 재직자 이름 · 휴무자 이름. ⚠️ 이름은 메모리에서만(저장·인쇄·콘솔 금지).
 *  관리자 개별업무 인원(누구인지 정하지 않음)은 adminWorkers 수로만 준다. 실패하면 null. */
export const staffNamesOf = (dateStr) => {
    try {
        const s = computeAvailableStaff(dateStr, State.appConfig, State.persistentLeaveSchedule, 이력());
        const off = new Set((s.onLeaveList || []).map(x => x.member));
        const regular = [...getRegularMembersForCount(State.appConfig, dateStr)];
        return { available: regular.filter(n => !off.has(n)), onLeave: [...off], adminWorkers: s.excludedCount || 0 };
    } catch (e) { return null; }
};

/** 📋 운영 계획(월간) — 그날 가용 인원 수(업무 예상과 같은 계산: 재직 − 휴무 − 관리자 개별업무). 이름은 돌려주지 않는다(수만). 실패하면 null. */
export const availableStaffOf = (dateStr) => {
    try {
        const s = computeAvailableStaff(dateStr, State.appConfig, State.persistentLeaveSchedule, 이력());
        return { available: s.available, onLeave: (s.onLeaveList || []).length, roster: s.total };
    } catch (e) { return null; }
};

/** 📋 운영 계획 — 지난 계획(자동 저장·확정 스냅샷)으로 낸 평균 시간 오차 절댓값(비율, 예 0.25). 스냅샷이 메모리에 없으면 null(새로 읽지 않는다).
 *  스냅샷 = 정확도 화면이 불러 둔 것, 없으면 보정 계획용으로 읽어 둔 것(ensureCorrectCtx — 운영 계획을 열 때 기다린다). 정확도 화면을 열었는지에 따라 신뢰도가 달라지지 않게(2026-11-09).
 *  📐 보정이 켜져 있으면 보정 계획(corrected)을 같이 얼린 날은 그 계획으로 잰다 — 운영 계획이 쓰는 숫자가 보정 값이므로. */
export const getLoadedAccuracyHourErr = () => {
    const ctxSnaps = (liveCorrectCtx && !liveCorrectCtx.failed) ? liveCorrectCtx.snapshots : null;
    const ctxToday = !!ctxSnaps && liveCorrectCtx.day === getTodayDateString();
    const loadedSnaps = (accuracySnapshots && Object.keys(accuracySnapshots).length) ? accuracySnapshots : null;
    // 오늘 읽은 사본 → 정확도 화면 자료 → 날짜가 지난 사본 순(정확도 화면을 연 채 자정을 넘기면 그 자료엔 어제가 없다)
    const accuracySnapshots_ = ctxToday ? ctxSnaps : (loadedSnaps || ctxSnaps);
    if (!accuracySnapshots_) return null;
    try {
        const days = recentClosedDays(14);   // 고정 — 정확도 화면의 기간 선택에 따라 신뢰도가 바뀌지 않게
        const excluded = forecastExcludedTasks();
        const useCorrected = isForecastCorrectionOn();
        const rows = days.map(d => {
            const s0 = accuracySnapshots_[d.id];
            if (!s0) return null;
            const src = (useCorrected && s0.corrected && typeof s0.corrected === 'object') ? toAccuracySnap(s0.corrected) : s0;
            const { snap, day } = excludeTasksForAccuracy(aliasSnapshot(src, State.appConfig), d, excluded);
            return accuracyRowOf(day, snap);
        }).filter(Boolean);
        if (!rows.length) return null;
        const v = summarizeAccuracyRows(rows).avgAbsHourErr;   // 넘침·모자람이 서로 지우지 않게 절댓값
        return Number.isFinite(v) ? v : null;
    } catch (e) { return null; }
};

// ───────────────────────────────────────────────────────────
// 🔌 업무예상 슬랙 알림용 디버그 훅 — window.__forecastForDate(dateStr?)
//
//  앱\업무예상알림 이 헤드리스 브라우저로 이 함수를 불러 '다음 업무일' 예상치를 읽어 간다.
//  계산을 파이썬으로 옮기면 조용히 어긋나므로, 여기서 결과만 꺼내 준다.
//  window.__peekDay / __runFxBackfill(js/listeners-history.js) 과 같은 디버그 훅 방식이다.
//
//  계산 순서는 위 getStaffingOutlook 과 똑같이 맞춘다 — 화면과 다른 답을 내면 안 된다.
//  다만 세 가지를 더한다:
//    ① 준비 확인   — State 는 ES 모듈이라 브라우저 밖에서 볼 수 없다. 여기서 알려 준다.
//    ② fetchPlannedData() — 탭을 거치지 않고 불리므로 수기 '예정 물량'을 직접 실어야 한다.
//    ③ 예외를 삼키지 않음 — 0 을 채워 넣으면 '필요 0명' 이라는 거짓말이 슬랙으로 나간다.
//
//  ⚠️ 부르지 않으면 아무것도 실행되지 않는다. DOM 을 읽거나 쓰지 않는다.
//     Firestore 쓰기 경로 없음(fetchPlannedData / getForecastSnapshotForDate 는 읽기).
// ───────────────────────────────────────────────────────────
window.__forecastForDate = async (dateStr) => {
    try {
        const n = (v, d = 2) => (Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)) : 0);

        // ⓪ 대상일 형식 검사 — '2026-9-29'(0 패딩 누락)는 사람 눈에 맞아 보이지만
        //    getPlannedQuantitiesForDate 의 id 비교가 어긋나 예정 물량이 전부 빠진다.
        if (dateStr != null && dateStr !== '') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))
                || Number.isNaN(new Date(String(dateStr) + 'T00:00:00').getTime())) {
                return { ok: false, reason: 'calc-failed', message: '대상일 형식 오류: ' + dateStr };
            }
        }

        // ① 준비 확인.
        //    appState.currentUser 까지 본다 — app.js 의 startAppAfterLogin 이
        //    appConfig → 휴무일정 → (미등록·퇴사 차단) → currentUser 순으로 세팅하므로,
        //    이 값이 있으면 휴무일정이 실렸고 계정 관문도 통과했다는 뜻이다.
        //    appConfig 만 보면 휴무자를 아무도 빼지 않은 '가용 인원'이 나갈 수 있다.
        const configKeys = Object.keys(State.appConfig || {}).length;
        const appUser = (State.appState && State.appState.currentUser) || null;
        //    이력 조회가 실패했으면(historyLoadFailed — 목록·탭과 같은 판정) 준비 안 됨으로 본다 — 오늘 한 줄만으로
        //    계산해 슬랙에 보내지 않게. reason 은 not-ready 로 둬야 봇(업무예상알림 수집.py)이 기다리다 실패 알림을 낸다.
        const historyError = historyLoadFailed();
        if ((이력() || []).length === 0 || configKeys === 0 || !appUser || historyError) {
            return { ok: false, reason: 'not-ready', historyError,
                     historyRows: (이력() || []).length, configKeys, appUser };
        }

        // ② 수기 예정 물량 — 빼면 자동 추정값만 나온다(조용히 틀린 숫자).
        //    ⚠️ fetchPlannedData 는 실패해도 throw 하지 않고 빈 값을 돌려준다.
        //       그래서 catch 로는 못 잡는다 — 위 ①의 로그인 확인이 실질적인 방어선이고,
        //       읽어온 뒤 건수를 비교해 한 번 더 본다.
        let plannedLoaded = true;
        try { await fetchPlannedData(); } catch (e) { plannedLoaded = false; }
        if (!(State.plannedData || []).length) plannedLoaded = false;
        // ②-b 미발 이력 — 빼면 입고일 국내배송이 화면보다 미발만큼 적게 나간다
        let mibalLoaded = false;
        try { mibalLoaded = await ensureMibalHistory(); } catch (e) {}
        // ②-c 보정 계획에 쓸 지난 스냅샷 — 화면과 같은 숫자를 내려면 기다린다. 못 읽으면 보정 전(correction.applied=false)
        try { await ensureCorrectCtx(); } catch (e) {}

        // ③ 업무 목록 확정 — 빼면 시간형 업무가 누락돼 총시간이 화면과 달라진다
        let simListsOk = true;
        try { ensureSimLists(); } catch (e) { simListsOk = false; }

        // ④ 대상일 — 인자가 없으면 '다음 업무일', 휴무면 그 이후 첫 업무일.
        //    nextWorkingDay 는 14일까지만 밀어내고 그 뒤엔 휴일 날짜를 그대로 돌려준다.
        //    그걸 걸러내지 않으면 아무도 출근 안 하는 날의 예상치가 발송된다.
        let date = dateStr || nextWorkingDay(getTodayDateString());
        if (date && isOffDay(date)) date = nextWorkingDay(date);
        if (!date || isOffDay(date)) return { ok: false, reason: 'no-working-day' };

        const taskUPH = computeTaskUPHs(이력());
        const inputs = computeAutoInputsForDate(date, 0);
        const r = simulateDayPlan(date, inputs, taskUPH, State.appConfig);
        const planned = getPlannedQuantitiesForDate(date) || {};

        // JS 산술은 예외를 던지지 않고 NaN/Infinity 를 낸다. 그걸 0 으로 바꿔 내보내면
        // '필요 0명' 이라는 거짓말이 그대로 발송된다 — 여기서 막는다.
        if (![r.rawRequiredFTE, r.elapsedHours, r.availableTotal, r.dailyHours].every(Number.isFinite)) {
            return { ok: false, reason: 'calc-failed',
                     message: '비정상 수치(NaN/Infinity): required=' + r.rawRequiredFTE
                              + ' elapsed=' + r.elapsedHours + ' avail=' + r.availableTotal };
        }

        const labelOf = (key) => {
            const t = SIM_TASKS.find(x => x.key === key)
                   || activeTimeTasks().find(x => x.key === key);
            return (t && t.label) || key;
        };
        // 🆔 업무 id(hookVersion 2 에서 추가) — 이름이 바뀌어도 알림이 업무를 알아보게. 시스템 업무는 고정 id(k_…),
        //    그 밖은 설정의 업무 id(t_…), 모르면 null. 기존 칸(key·label 등)은 그대로 둔다.
        const taskIdOfKey = (key) => {
            const t = SIM_TASKS.find(x => x.key === key);
            if (t && t.taskId) return t.taskId;
            return systemIdOfName(key, State.appConfig) || taskIdOf(key, State.appConfig?.taskIdNames) || null;
        };

        // 물량 0 만 뺀다. UPH 실적이 없어 hours=0 인 업무는 남긴다 —
        // 빼면 물량이 소리 없이 사라져 필요 인원을 낮게 보게 된다(알림이 '시간 미정'으로 찍는다).
        const tasks = Object.entries(r.taskTimes || {})
            .filter(([, v]) => (Number(v && v.qty) || 0) > 0)
            .map(([key, v]) => ({ key, label: labelOf(key),
                                  qty: Math.round(Number(v.qty) || 0),
                                  uph: n(v.uph), hours: n(v.hours), taskId: taskIdOfKey(key) }));
        const timeTasks = Object.entries(r.timeTaskTimes || {})
            .filter(([, v]) => (Number(v && v.hours) || 0) > 0)
            .map(([key, v]) => ({ key, label: labelOf(key),
                                  minutes: Math.round(Number(v.minutes) || 0),
                                  workers: Math.round(Number(v.workers) || 0),
                                  hours: n(v.hours), taskId: taskIdOfKey(key) }));

        const leave = (inputs.staffInfo && inputs.staffInfo.onLeaveList) || [];

        // 🔀 '진행할지 애매한' 빈도형 업무 — 화면(runSimulation)은 0 으로 두되 '진행 시' 결과를
        //    함께 보여준다. 훅이 이걸 빼면 슬랙에는 그 업무가 아예 없는 채로
        //    '딱 맞음' 이 나가고, 다음 날 실제로 진행하면 물량이 그대로 밀린다.
        //    판정 조건·계산은 runSimulation 과 같은 함수를 그대로 쓴다(DOM 검사만 제외).
        const maybeTasks = [];
        SIM_TASKS.forEach(t => {
            if (t.auto !== 'cadence') return;
            if (refillValueFor(date, t.key)) return;   // 지시서가 정한 날(0줄 포함)은 애매하지 않다
            if ((inputs.tasks[t.key] || 0) > 0) return;
            if (todayActualQty(이력(), date, t.key) != null) return;
            if ((getPlanned(date, t.key) || 0) > 0) return;
            if (!(taskUPH[t.key] > 0)) return;   // 기준 속도가 없으면 '진행 시'도 같은 값이라 혼란만 준다
            const cad = cadenceValueFor(이력(), t.key, date);
            const info = (cad && locRecValueFor(date, t, cad)) || cad;   // 수량만 화면 '하는 날' 값과 같게
            if (info && info.uncertain && info.dayValue > 0) {
                maybeTasks.push({ key: t.key, label: t.label,
                                  qty: Math.round(Number(info.dayValue) || 0),
                                  prob: n(info.prob), taskId: taskIdOfKey(t.key) });
            }
        });
        // 진행 판정 '불확실'인 업무도 화면과 같이 넣는다 — 시간형은 qty 없이 hours(메시지.py 가 presence·kind 로 알아본다)
        presenceMaybeTasks(r, maybeTasks).forEach(m => { maybeTasks.push({ ...m, prob: n(m.prob), taskId: taskIdOfKey(m.key) }); });
        let maybeAlt = null;
        if (maybeTasks.length > 0) {
            const altTasks = { ...inputs.tasks };
            maybeTasks.forEach(m => { if (!m.presence) altTasks[m.key] = m.qty; });
            // 화면 '진행 시'와 같게 — 빈도형 물량은 사람이 정한 값, 진행 판정 항목은 배율 유지(maybeAltKeys)
            const ar = simulateDayPlan(date, { ...inputs, tasks: altTasks }, taskUPH, State.appConfig, maybeAltKeys(maybeTasks));
            presenceAltHours(maybeTasks, ar);
            maybeTasks.forEach(m => { if (m.hours != null) m.hours = n(m.hours); });
            maybeAlt = { rawRequiredFTE: n(ar.rawRequiredFTE), requiredFTE: ar.requiredFTE,
                         elapsedHours: n(ar.elapsedHours, 3), slackHours: n(ar.slackHours, 3) };
        }

        // 예정 물량 중 '실제로 계산에 반영된' 키만 가려낸다.
        // 물량 0(= 안 하기로 정함)이나 업무 목록에서 빠진 옛 업무명을 그대로 찍으면
        // 받는 사람은 그게 반영된 숫자라고 믿는다.
        // 📤 전송값이 걸린 업무 — 화면이 쓰는 바로 그 함수로 출처를 묻는다(조건을 여기서 또 적으면 어긋난다).
        //    전송값은 예정 물량보다 앞서므로, 그 업무의 예정 물량은 '반영된 값' 이 아니다.
        const transmitRaw = {};
        // 🖐 전날 피킹 표시로 0 이 된 업무 → 그 표시 날짜 D { 업무: 'YYYY-MM-DD' } (2026-11-25 칸 추가 — hookVersion 은 그대로)
        const transmitPicked = {};
        SIM_TASKS.forEach(t => {
            const v = autoValueFor(date, t, 이력());
            // 'transmit-none'(전 근무일 전송 없음 → 0)도 전송 자료로 정한 값이다 — 그 업무의 예정 물량은 반영되지 않는다
            // 'transmit-picked'(전날 피킹까지 함 표시 → 0)도 같은 취급
            if (v.source === 'transmit' || v.source === 'transmit-none' || v.source === 'transmit-picked') transmitRaw[t.key] = v.value;
            if (v.source === 'transmit-picked' && v.pickedDay) transmitPicked[t.key] = v.pickedDay;
        });
        const qtyKeys = new Set(SIM_TASKS.map(t => t.key));
        // 🆔 옛 이름으로 저장된 예정 물량은 getPlanned 가 지금 이름으로 계산에 쓴다 — 여기서도 같은 이름으로 본다
        //    (plannedRaw 는 저장 원본 그대로 둔다)
        const plannedView = aliasNameMap(planned, State.appConfig);
        const plannedKeys = Object.keys(plannedView)
            .filter(k => qtyKeys.has(k) && (Number(plannedView[k]) || 0) > 0
                         && !Object.prototype.hasOwnProperty.call(transmitRaw, k));
        const droppedPlannedKeys = Object.keys(plannedView).filter(k => !qtyKeys.has(k));

        // 📐 hookVersion 3(2026-11-05): 위·아래 기존 칸은 보정 값(보정이 걸렸을 때). correction 에 보정 전 숫자와 추가 시간을 따로 준다.
        //    timeHours 에는 추가 시간(extraTasks 합 + reserveHours)이 들어 있다 — 알림이 '담당 업무' 합계에서 뺀다.
        const cor = r.correction || { applied: false, reason: 'off' };
        const correction = cor.applied
            ? {
                applied: true, reason: null, notes: cor.notes || [],
                extraTasks: Object.entries(cor.extra || {}).filter(([, h]) => h > 0).sort((a, b) => b[1] - a[1])
                    .map(([key, h]) => {
                        const p = (cor.extraP || {})[key];
                        return { key, label: labelOf(key), taskId: taskIdOfKey(key), hours: n(h, 3), p: p == null ? null : n(p, 3) };
                    }),
                reserveHours: n(cor.reserveHours, 3),
                raw: { requiredFTE: r.raw.requiredFTE, rawRequiredFTE: n(r.raw.rawRequiredFTE),
                       totalHours: n(r.raw.totalHours, 3), elapsedHours: n(r.raw.elapsedHours, 3) },
                presence: Object.entries(cor.presence || {}).sort((a, b) => a[0].localeCompare(b[0]))
                    .map(([key, v]) => ({ key, label: labelOf(key), taskId: taskIdOfKey(key), state: v.state,
                                          p: v.p == null ? null : n(v.p, 3), dayH: n(v.dayH, 3), kind: v.kind }))
            }
            : { applied: false, reason: cor.reason || 'off', notes: [], extraTasks: [], reserveHours: 0, raw: null, presence: [] };

        return {
            // hookVersion 2(2026-10-30): tasks·timeTasks·maybeTasks 에 taskId 추가 — 나머지 칸·모양은 1 과 같다
            // hookVersion 3(2026-11-05): correction 추가(위 주석)
            // hookVersion 4(2026-11-09): 칸 추가만 — correction.presence, maybeTasks 항목의 presence·kind·hours(시간형은 qty 없음). 기존 칸의 값·뜻은 같다
            ok: true, hookVersion: 4, correction,
            date, todayDate: getTodayDateString(), weekend: !!r.weekend,
            holiday: !!r.holiday, holidayName: r.holidayName || '',
            // ⚠️ factor 는 '그 날짜의 달력 계산'일 뿐이다. 예정물량을 수기로 넣어 두면
            //    보정은 적용되지 않는다 — 소비자가 그걸 구분할 수 있게 applied 를 함께 낸다.
            //    캐시 객체를 그대로 넘기면 받는 쪽이 손댈 때 캐시가 오염된다(복사해서 낸다).
            backlog: (() => {
                const b = backlogInfoFor(이력(), date);
                // 화면이 쓰는 바로 그 함수로 출처를 다시 묻는다 — 조건을 여기서 또 적으면 어긋난다
                const 보정출처 = ['ai-carry', 'cadence-carry'];
                const 걸린업무 = SIM_TASKS
                    .filter(t => 보정출처.includes(autoValueFor(date, t, 이력()).source))
                    .map(t => t.key);
                // applied = '이 날 보정이 실제로 걸렸나'. 업무가 하나라도 걸리면 true 다
                // (예전엔 국내배송만 봤다 — appliedTasks 와 어긋나지 않게 맞춘다).
                return { ...b, learned: b.learned ? { ...b.learned } : null,
                         applied: 걸린업무.length > 0, appliedTasks: 걸린업무 };
            })(),
            // 알림은 requiredFTE(정수)를 쓴다 — 화면 표시값과 같아야 대조 검증이 된다.
            // rawRequiredFTE(소수)는 근거·되돌리기용으로 같이 준다.
            requiredFTE: r.requiredFTE, rawRequiredFTE: n(r.rawRequiredFTE),
            availableTotal: r.availableTotal, gap: r.gap,
            totalHours: n(r.totalHours, 3), qtyHours: n(r.qtyHours, 3), timeHours: n(r.timeHours, 3),
            elapsedHours: n(r.elapsedHours, 3), slackHours: n(r.slackHours, 3),
            dailyHours: r.dailyHours, netDailyHours: n(r.netDailyHours, 3),
            excludeMinutes: r.excludeMinutes,      // simulateOneDay 가 클램프한 값
            staffShortForQty: !!r.staffShortForQty,
            elapsedCappedByTimeTask: !!r.elapsedCappedByTimeTask,
            tasks, timeTasks, maybeTasks, maybeAlt,
            hasPlanned: plannedKeys.length > 0,
            plannedKeys, droppedPlannedKeys,
            // 저장된 원본 그대로 — 알림이 '작업량이 저장됐는지' 를 판정하는 근거다.
            // ⚠️ plannedKeys(값>0 만) 로는 판정할 수 없다. 앱은 keepZeros:true 로 0 도 저장하고
            //    getPlanned 가 0 을 '0으로 하기로 한 값' 으로 인정해 자동 추정값을 이긴다.
            //    즉 '중국제작 0 저장' 은 계산을 크게 바꾸는데 plannedKeys 에는 안 나타난다.
            plannedRaw: planned,
            // 전송값이 실제로 적용된 업무와 그 값 — { 직진배송: n, 에이블리배송: n } (적용 안 된 업무는 키 없음).
            // 알림이 지문(fingerprint)에 넣어, 18:00 뒤에 전송이 들어오면 다시 보낸다.
            transmitRaw,
            transmitPicked,
            plannedTimeRaw: getPlannedTimeTasksForDate(date) || {},
            plannedExcludeRaw: getPlannedExcludeMinutesForDate(date),
            // 그날 저장한 관리자 개별업무 인원(저장 안 했으면 null = 기본값). 알림 지문 근거
            plannedAdminRaw: getPlannedAdminWorkersForDate(date),
            onLeave: leave.length,
            // 가용 인원에서 실제로 뺀 관리자 인원 — 부족일에 '관리자 투입 검토' 한 줄을 붙이는 근거
            excludedCount: Number(inputs.staffInfo && inputs.staffInfo.excludedCount) || 0,
            onLeaveNames: leave.map(e => (e && e.member) || '').filter(Boolean),
            // 로그인 판정용. appUser 는 미등록·퇴사 관문을 통과한 뒤에만 채워진다
            // (State.auth.currentUser 는 그 관문 '전에' 이미 true 라서 판정에 쓸 수 없다).
            appUser,
            // ⚠️ 스냅샷 본문은 내주지 않는다. buildForecastSnapshot 의 스키마는
            //    tasks 가 배열이 아니라 맵이고 rawRequiredFTE·weekend 가 없어서
            //    메시지.build() 에 그대로 먹이면 '필요 0.0명' 이 나간다.
            //    폴백을 구현할 땐 전용 변환기를 따로 만들 것. (확정한 사람 실명도 들어 있다)
            hasSnapshot: !!getForecastSnapshotForDate(date),
            // historyRows 는 await 뒤에 다시 읽는다 — 그 사이 Firestore 응답으로 갱신될 수 있다
            // pickMarksLoaded(2026-11-25 칸 추가): 전날 피킹 표시를 오늘 읽었나 — transmitLoaded(전송값 읽음)와 따로 본다
            flags: { plannedLoaded, mibalLoaded, transmitLoaded: isTransmitFresh(), pickMarksLoaded: isPickMarksFresh(), simListsOk,
                     historyRows: (이력() || []).length }
        };
    } catch (e) {
        return { ok: false, reason: 'calc-failed',
                 message: String((e && e.stack) || e).slice(0, 500) };
    }
};

/** 📅 예정 물량 입력 화면 프리필용 — 해당 날짜의 자동 추정 물량(예정 수기값은 제외).
 *  시뮬레이션이 쓰는 것과 완전히 같은 계산(지난 7회 평균 등)을 사용하므로,
 *  예정 물량 화면과 시뮬레이션의 기본값이 항상 일치한다.
 */
export const getAutoQuantitiesForDate = (dateStr) => {
    try { ensureSimTasks(); } catch (e) {}
    const data = 이력();
    const out = {};
    SIM_TASKS.forEach(t => {
        // 시뮬레이션과 같은 추정기를 쓴다(예전엔 여기만 지난 7회 평균이라 값이 어긋났다)
        const v = Number(estimatedValueFor(dateStr, t, data).value) || 0;
        if (v > 0) out[t.key] = Math.round(v);
    });
    return out;
};

/** 📤 예정 물량 입력 모달용 — 그 날짜에 전송값이 실제로 적용되는 업무 { 업무: { value, detail } }.
 *  전송값은 저장된 예정 물량보다 앞서므로, 모달이 저장값만 보여주면 실제 계산과 다른 숫자가 보인다.
 *  ⚠️ 전송 자료는 ensureMibalHistory() 가 읽는다 — 부르기 전에 기다릴 것. */
export const getTransmitQuantitiesForDate = (dateStr) => {
    try { ensureSimTasks(); } catch (e) {}
    const data = 이력();
    const out = {};
    SIM_TASKS.forEach(t => {
        const v = autoValueFor(dateStr, t, data);
        // 채우기 지시서(refill)도 같은 취급 — 예정 물량 창에서 읽기 전용으로 보이고 저장값을 바꾸지 않는다
        if (v && (v.source === 'transmit' || v.source === 'transmit-none' || v.source === 'transmit-picked' || v.source === 'refill')) out[t.key] = { value: v.value, detail: v.detail || '', source: v.source };
    });
    return out;
};

// 인원 과부족 톤 — 색은 상태 배지와 막대에만 쓴다.
// 카드 테두리까지 물들이면 화면 전체가 색으로 뒤덮여 오히려 읽기 어렵다.
const GAP_TONE = (g) => g > 1
    ? { chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300', bar: 'bg-emerald-500' }
    : (g < -1
        ? { chip: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300', bar: 'bg-rose-500' }
        : { chip: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300', bar: 'bg-amber-500' });

const forecastCardHtml = (label, r, inputs, simLinked = false) => {
    const gap = r.gap;
    const tone = GAP_TONE(gap);
    const china = inputs.tasks[tName(TASK.china)] || 0;
    const staffN = Math.round(inputs.staffInfo ? inputs.staffInfo.available : r.availableTotal);
    // 필요 대비 가용을 막대로 — 숫자만 보는 것보다 한눈에 들어온다.
    const pct = r.requiredFTE > 0 ? Math.min(100, Math.round(staffN / r.requiredFTE * 100)) : 100;

    return `
    <div class="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 md:p-5 shadow-sm">
        <div class="flex items-start justify-between gap-2 mb-4">
            <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-base font-extrabold text-gray-900 dark:text-white">${escapeHtml(label)}</span>
                    ${offDayChip(r).trim()}
                    ${correctionBadge(r, { withRaw: false })}
                    ${simLinked ? '<span class="text-[11px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 px-1.5 py-0.5 rounded" title="아래 상세 시뮬레이션에 입력한 값이 그대로 반영된 결과입니다.">시뮬레이션 반영</span>' : ''}
                </div>
                <div class="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 truncate">${escapeHtml(dayLabel(r.date))}</div>
            </div>
            <span class="text-[11px] font-extrabold px-2.5 py-1 rounded-full shrink-0 ${escapeHtml(tone.chip)}">${escapeHtml(gapText(gap))}</span>
        </div>
        ${(gap < -1 && (inputs.staffInfo?.excludedCount || 0) > 0)
            ? `<p class="-mt-3 mb-3 text-right text-[11px] font-bold text-rose-600 dark:text-rose-400">부족분은 관리자 투입 검토</p>` : ''}

        <div class="flex items-end gap-4 mb-3">
            <div>
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500 tracking-wide">필요</div>
                <div class="text-3xl font-black leading-none text-gray-900 dark:text-white mt-1">${escapeHtml(r.requiredFTE)}<span class="text-sm font-bold text-gray-400 ml-0.5">명</span></div>
            </div>
            <div class="text-gray-200 dark:text-gray-700 text-2xl font-light leading-none pb-1">/</div>
            <div>
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500 tracking-wide">가용</div>
                <div class="text-3xl font-black leading-none text-gray-900 dark:text-white mt-1">${escapeHtml(staffN)}<span class="text-sm font-bold text-gray-400 ml-0.5">명</span></div>
            </div>
        </div>

        <div class="h-1.5 w-full rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden mb-3">
            <div class="h-full ${escapeHtml(tone.bar)} rounded-full transition-all" style="width:${escapeHtml(pct)}%"></div>
        </div>

        <div class="grid grid-cols-3 gap-2 mb-3">
            <div class="rounded-lg bg-gray-50 dark:bg-gray-900/30 border border-gray-100 dark:border-gray-700 px-2 py-1.5">
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500">총 소요시간</div>
                <div class="text-[14px] font-extrabold text-gray-800 dark:text-gray-100 mt-0.5 tabular-nums">${escapeHtml(fmtHM(r.totalHours))}</div>
            </div>
            <div class="rounded-lg bg-gray-50 dark:bg-gray-900/30 border border-gray-100 dark:border-gray-700 px-2 py-1.5"
                 title="실제로 흘러가는 시간 — 물량 업무는 담당 업무에 묶인 인원(${r.tiedFTE.toFixed(1)}명)을 뺀 ${r.qtyStaff.toFixed(1)}명 기준이고, 담당 업무가 더 오래 걸리면 그 시간을 씁니다">
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500">실 소요시간</div>
                <div class="text-[14px] font-extrabold text-indigo-600 dark:text-indigo-300 mt-0.5 tabular-nums">${escapeHtml(r.availableTotal > 0 ? fmtHM(r.elapsedHours) : '—')}</div>
            </div>
            <div class="rounded-lg bg-gray-50 dark:bg-gray-900/30 border border-gray-100 dark:border-gray-700 px-2 py-1.5"
                 title="업무시간 ${escapeHtml(fmtHM(r.netDailyHours))} 안에서 다 끝내고 남는 시간(초과면 −)">
                <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500">${r.slackHours >= 0 ? '남는 시간' : '초과 시간'}</div>
                <div class="text-[14px] font-extrabold mt-0.5 tabular-nums ${r.availableTotal <= 0 ? 'text-gray-400' : (r.slackHours >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}">${escapeHtml(r.availableTotal > 0 ? fmtHM(Math.abs(r.slackHours)) : '—')}</div>
            </div>
        </div>

        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400">
            <span>1일 ${escapeHtml(r.dailyHours)}h${escapeHtml(r.excludeMinutes > 0 ? ` − 제외 ${fmtMin(r.excludeMinutes)}` : '')} · 가동률 ${escapeHtml((UTILIZATION_OF()*100)|0)}%</span>
            ${(r.timeHours - correctionExtraOf(r)) > 0 ? `<span class="text-gray-300 dark:text-gray-600">·</span><span title="처리량이 없는 담당 업무의 예상 투입시간(실적 평균)">담당 업무 ${escapeHtml(fmtHM(r.timeHours - correctionExtraOf(r)))}</span>` : ''}
            ${correctionExtraOf(r) > 0 ? `<span class="text-gray-300 dark:text-gray-600">·</span><span title="보정 계획이 더한 시간 — 계획 밖 반복 업무 ${escapeHtml(fmtHM(extraTaskHoursOf(r)))} · 돌발 여유 ${escapeHtml(fmtHM(r.correction?.reserveHours || 0))}">보정 추가 ${escapeHtml(fmtHM(correctionExtraOf(r)))}</span>` : ''}
            ${r.correction?.applied && r.raw ? `<span class="text-gray-300 dark:text-gray-600">·</span><span>보정 전 ${escapeHtml(r.raw.requiredFTE)}명 · ${(r.raw.totalHours || 0).toFixed(1)}시간</span>` : ''}
            ${presenceCardLine(r)}
            ${china > 0 ? `<span class="w-full"></span><span class="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30 px-2 py-0.5 rounded-full">중국제작 입고 ${escapeHtml(china.toLocaleString())}개</span>` : ''}
        </div>
    </div>`;
};

/** 🔗 상세 시뮬레이션에서 지금 입력해 둔 값. 대상일이 오늘/내일이면 위 요약 카드도 이 값으로 계산한다.
 *  (상세에서 숫자를 바꿨는데 상단 카드가 자동값 그대로면 두 숫자가 어긋나 보인다) */
let simOverride = null;   // { date, tasks, staffFulltime, staffPart, excludeMinutes, adminWorkers }

const captureSimOverride = () => {
    const dateStr = document.getElementById('sim-target-date')?.value;
    if (!dateStr) { simOverride = null; return; }
    const { tasks, timeTasks, staffFulltime, staffPart, excludeMinutes, adminWorkers } = readSimInputs();
    simOverride = { date: dateStr, tasks, timeTasks, staffFulltime, staffPart, excludeMinutes, adminWorkers };
};

/** 요약 카드 한 장에 쓸 입력값 — 시뮬레이션 대상일과 같은 날이면 그 입력을 그대로 쓴다. */
const inputsForSummaryDate = (dateStr) => {
    const excl = simOverride ? simOverride.excludeMinutes : readExcludeMinutes();
    if (!simOverride || simOverride.date !== dateStr) {
        return { inputs: computeAutoInputsForDate(dateStr, excl || 0), linked: false };
    }
    const staffInfo = computeAvailableStaff(dateStr, State.appConfig, State.persistentLeaveSchedule, 이력(),
        { adminWorkers: simOverride.adminWorkers });
    const total = Math.round(simOverride.staffFulltime + simOverride.staffPart);
    return {
        inputs: {
            tasks: simOverride.tasks,
            timeTasks: simOverride.timeTasks,
            staffFulltime: simOverride.staffFulltime,
            staffPart: simOverride.staffPart,
            excludeMinutes: simOverride.excludeMinutes,
            staffInfo: { ...staffInfo, available: total }
        },
        linked: true
    };
};

/** 오늘·내일 예측 2개 카드 렌더 (상세 시뮬레이션 입력이 있으면 그 값 반영) */
const renderForecastSummary = () => {
    const el = document.getElementById('forecast-summary-cards');
    if (!el) return;
    const taskUPH = computeTaskUPHs(이력());
    const cfg = State.appConfig;
    const today = getTodayDateString();
    // 두 번째 카드는 '다음 근무일' — 내일이 주말·공휴일이면 건너뛴다
    const nextDay = nextWorkingDay(today);
    const nextLabel = nextDay === addDays(today, 1) ? '내일' : '다음 근무일';
    const days = [{ label: '오늘', date: today }, { label: nextLabel, date: nextDay }];
    el.innerHTML = days.map(({ label, date }) => {
        const { inputs, linked } = inputsForSummaryDate(date);
        const r = simulateDayPlan(date, inputs, taskUPH, cfg, { manualKeys: linked ? [...simDirtyQty, ...simDirtyTime] : [] });
        return forecastCardHtml(label, r, inputs, linked);
    }).join('');

    // 대상일이 오늘·내일이 아니면 안내 (카드는 자동값 그대로임을 알 수 있게)
    const note = document.getElementById('forecast-summary-note');
    if (note) {
        const d = simOverride?.date;
        note.textContent = (d && d !== today && d !== addDays(today, 1))
            ? `상세 시뮬레이션 대상일(${d})은 오늘·내일이 아니어서 위 카드에는 반영되지 않습니다.`
            : '';
    }
};

// ───────────────────────────────────────────────────────────
// 💾 작업량 수기 저장 — 예정 물량(plannedData)에 그대로 저장한다.
//    저장한 값은 우선순위 1순위라, '자동값'으로 지우기 전까지 계속 유지된다.
// ───────────────────────────────────────────────────────────
/** 이 날짜에 저장돼 있는(수기) 작업량 목록 */
const savedSimEntries = (dateStr) => {
    // 🆔 옛 이름으로 저장된 값도 계산(getPlanned)과 같이 지금 이름으로 보여 준다
    const saved = aliasNameMap(getPlannedQuantitiesForDate(dateStr) || {}, State.appConfig);
    const qty = SIM_TASKS
        .filter(t => Object.prototype.hasOwnProperty.call(saved, t.key) && Number.isFinite(Number(saved[t.key])))
        .map(t => ({ task: t, value: Math.round(Number(saved[t.key])), kind: 'qty' }));
    const time = activeTimeTasks()
        .map(t => ({ t, v: getPlannedTime(dateStr, t.key) }))
        .filter(x => x.v)
        .map(x => ({ task: x.t, value: x.v.minutes, kind: 'time' }));
    const ex = getPlannedExcludeMinutesForDate(dateStr);
    const extra = (ex != null && ex > 0)
        ? [{ task: { label: '업무 제외시간' }, value: ex, kind: 'time' }]
        : [];
    const adm = getPlannedAdminWorkersForDate(dateStr);
    if (adm != null) extra.push({ task: { label: '관리자 인원' }, value: adm, kind: 'count' });
    return [...qty, ...time, ...extra];
};

/** 저장 목록 한 줄 표기 — 시간형은 '분', 인원은 '명'으로 */
const savedEntryText = (e) => e.kind === 'time'
    ? `${escapeHtml(e.task.label)} ${e.value}분`
    : e.kind === 'count'
        ? `${escapeHtml(e.task.label)} ${e.value}명`
        : `${escapeHtml(e.task.label)} ${e.value > 0 ? e.value.toLocaleString() : '0'}`;

const updateSavedInfo = (dateStr) => {
    const el = document.getElementById('sim-saved-info');
    if (!el) return;
    if (!dateStr) { el.textContent = ''; return; }

    // 📌 확정 여부 — 확정한 날만 마감 후 '정확도'에서 비교된다
    const snap = getForecastSnapshotForDate(dateStr);
    // 자동으로 얼린 것과 사람이 맞춰 확정한 것을 구분해 보여준다 —
    // 자동값이 마음에 안 들면 값을 고치고 '다시 확정'을 누르면 된다는 신호가 된다.
    const snapMark = snap
        ? `<span class="${snap.auto ? 'text-gray-500 dark:text-gray-400' : 'text-indigo-600 dark:text-indigo-300'} font-bold" title="${escapeHtml((snap.at || '').slice(0, 16).replace('T', ' '))} ${snap.auto ? '자동 저장' : '확정'} · 마감 후 정확도 화면에서 비교됩니다">${escapeHtml(snap.auto ? `자동 계획 저장됨${snap.autoAt ? ` (${snap.autoAt})` : ''}` : '계획 확정됨')}</span>
           ${histIsAdmin() ? `<button type="button" id="sim-snapshot-cancel"
                   class="text-[11px] font-bold text-gray-400 dark:text-gray-500 underline underline-offset-2 hover:text-rose-500 transition"
                   title="이 날짜의 얼려 둔 계획을 지웁니다. 작업량 저장값과 계산에는 영향이 없고, 정확도 비교에서만 빠집니다.">${snap.auto ? '지우기' : '확정 취소'}</button>` : ''}
           <span class="text-gray-300 dark:text-gray-600">|</span> `
        : '';
    // 이미 확정한 날은 버튼 문구를 바꿔, 새로 찍는 게 아니라 덮어쓰는 것임을 알린다
    const snapBtn = document.getElementById('sim-snapshot-btn');
    if (snapBtn) snapBtn.textContent = snap ? '다시 확정' : '계획 확정';

    const entries = savedSimEntries(dateStr);
    if (entries.length === 0) {
        el.innerHTML = snapMark + `<span class="text-gray-400 dark:text-gray-500">저장된 수기 값 없음 — 자동값으로 계산 중</span>`;
        return;
    }
    const list = entries.map(savedEntryText).join(', ');
    el.innerHTML = snapMark + `<span class="text-amber-700 dark:text-amber-400 font-bold">저장됨 ${entries.length}개</span>
        <span class="text-gray-400 dark:text-gray-500">— ${list} · '자동값'을 누르기 전까지 유지되며, 오늘 실측이 잡히면 실측이 우선합니다.</span>`;
};

const saveSimQuantities = async () => {
    if (!histAdminOk()) return;
    const dateStr = document.getElementById('sim-target-date')?.value;
    if (!dateStr) { showAlert('대상일을 선택해주세요.', { title: '입력 확인', isError: true }); return; }
    if (dateStr < getTodayDateString()) {
        showToast('지난 날짜의 작업량은 저장할 수 없습니다. (예정 물량은 오늘 이후만 보관합니다)', true);
        return;
    }
    const { tasks, timeTasks } = readSimInputs();
    // 이 화면에 없는 업무(예: 해외배송)의 예정 물량은 건드리지 않는다
    const merged = { ...(getPlannedQuantitiesForDate(dateStr) || {}) };
    // 🔑 서버에는 고친 칸만 보낸다(qtyOps·timeOps) — 서버 최신 문서 위에 얹는다(savePlannedQuantities).
    //   merged·mergedTime(캐시 + 고친 칸)은 '바뀐 것 없음' 비교에만 쓴다. 전체 맵을 보내면
    //   다른 PC 가 방금 저장한 값이 이 PC 의 10분 캐시값으로 덮인다(2026-10-30).
    const qtyOps = {};
    const timeOps = {};
    // 0과 빈칸(=0)도 '그렇게 하기로 한 값'으로 그대로 저장한다.
    // 실측으로 채워진 값도 그대로 저장한다 — 실측이 예정 물량보다 우선이라,
    // 나중에 실적이 더 쌓이면 그 값이 자동으로 앞선다(저장값에 갇히지 않는다).
    SIM_TASKS.forEach(t => {
        // 🔑 사람이 손댄 칸만 저장한다 (shouldSaveQty).
        //   예전에는 화면의 모든 칸을 저장했다. 그래서 한 칸 고치고 누르면 자동값까지
        //   28개가 '예정물량'(우선순위 2위)으로 굳어, 🔄 자동값을 누르기 전까지 자동 추정
        //   (AI 예측·빈도 분석·입고일정 연동)을 영구히 이겼다 — 정확도를 올리려고 만든
        //   추정기들이 그 날엔 작동하지 않았다(실측: 저장이 있는 15일에 거의 전 업무가 저장됨).
        //
        //   hasInput — 입력칸이 없어 읽지 못한 업무는 건드리지 않는다. 0 으로 써 버리면
        //   예정 물량 화면에 넣어 둔 값이 조용히 사라지고, 그 0 이 자동값을 이겨 굳는다.
        //
        //   '사람이 일부러 넣은 0' 과 '자동 추정이 넣은 0' 의 구분은 simDirtyQty 가 담당한다.
        //   예전의 별도 0 처리 규칙은 이 한 줄에 그대로 포괄된다.
        const hasInput = Object.prototype.hasOwnProperty.call(tasks, t.key);
        if (!shouldSaveQty({ hasInput, dirty: simDirtyQty.has(t.key) })) return;
        merged[t.key] = Math.max(0, Math.round(Number(tasks[t.key]) || 0));
        qtyOps[t.key] = merged[t.key];
    });

    const btn = document.getElementById('sim-save-btn');
    if (btn) { btn.disabled = true; btn.classList.add('opacity-60'); }
    // 시간형 업무도 0(=안 함)까지 그대로 저장한다
    const mergedTime = { ...(getPlannedTimeTasksForDate(dateStr) || {}) };
    // 🆔 같은 업무의 저장 키 — 지금 이름 + 옛 이름(별칭)으로 저장된 키. 지울 때 같이 지워야 옛 값이 되살아나지 않는다
    const 같은업무키 = (obj, key) => sameTaskKeys(obj, key, State.appConfig);
    const zeroKeysForSave = simZeroTasks();
    const 알림 = [];   // 화면과 저장이 달라진 것 — 조용히 넘기면 사용자가 영문을 모른다
    activeTimeTasks().forEach(t => {
        const e = timeTasks[t.key];
        // 수량형과 같은 규칙 — 손댄 칸만.
        // 분이 0 이면 '그날 안 함' 으로 정리한다(normalizeTimeEntry — 순수·테스트됨)
        const { minutes: mm, workers: ww, changed } = normalizeTimeEntry(e || {});
        const dirty = simDirtyTime.has(t.key);
        if (!shouldSaveTime({
            hasInput: !!e, dirty,
            zeroDefault: zeroKeysForSave.has(t.key), minutes: mm, workers: ww
        })) {
            // '기본 0명' 업무(청소·앵글정리)를 0 으로 되돌린 경우다.
            // ⚠️ 거르기만 하면 **이미 저장해 둔 값이 그대로 남는다** — 사용자는 0명으로
            //    되돌렸는데 다음 진입에서 옛 값이 되살아나고, 탈출구가 '🔄 자동값'(그 날
            //    저장값 전체 삭제)뿐이게 된다. 거름과 되돌림은 다른 동작이다.
            const 지울키 = dirty ? 같은업무키(mergedTime, t.key) : [];
            // 서버에 다른 PC 가 저장한 값이 있을 수 있으므로 되돌린 칸은 캐시와 상관없이 지운다(옛 이름 키도 함께)
            if (dirty) timeOps[t.key] = null;
            if (지울키.length > 0) {
                지울키.forEach(k => { delete mergedTime[k]; });
                알림.push(`${t.label}: 저장해 둔 값을 지우고 기본값(0명)으로 되돌렸습니다`);
            }
            return;
        }
        if (changed) 알림.push(`${t.label}: 분이 0 이라 '오늘 안 함'(0명)으로 저장했습니다`);
        mergedTime[t.key] = { minutes: mm, workers: ww };
        timeOps[t.key] = { minutes: mm, workers: ww };
    });
    // 사람이 고친 칸에서 나온 op 수 — 아래 잔재 정리(null)는 세지 않는다
    const 고친칸 = Object.keys(qtyOps).length + Object.keys(timeOps).length;
    // 수량형으로 옮겨간 업무가 시간형 잔재로 남으면 나중에 되살아나 시간이 두 번 더해진다
    SIM_TASKS.forEach(t => {
        같은업무키(mergedTime, t.key).forEach(k => { delete mergedTime[k]; });
        if (!timeOps[t.key]) timeOps[t.key] = null;
    });

    const excl = readExcludeMinutes();
    const exclNow = getPlannedExcludeMinutesForDate(dateStr) ?? 0;
    // 제외시간도 고쳤을 때만 보낸다 — 캐시와 같으면 null(= 서버 값 그대로)
    const exclArg = excl === exclNow ? null : (excl > 0 ? excl : -1);
    // 관리자 인원 — 손댔을 때만 저장한다(기본 1명이면 -1 = 저장값 지우기). 안 손댔으면 null = 그대로
    let adminArg = null;
    if (simDirtyAdmin) {
        const raw = document.getElementById('sim-admin-workers')?.value ?? '';
        const n = normalizeAdminWorkers(raw);
        // 비웠거나 범위 밖이면 저장값을 건드리지 않는다(빈 칸으로 저장값이 조용히 지워지지 않게) — 안내만
        if (n == null) 알림.push(`관리자 인원은 0~20명으로 적어 주세요 — 이번 저장에서는 바꾸지 않았습니다`);
        else adminArg = n === DEFAULT_ADMIN_WORKERS ? -1 : n;
    }
    const adminNow = getPlannedAdminWorkersForDate(dateStr);
    const adminAfter = adminArg == null ? adminNow : (adminArg === -1 ? null : adminArg);
    // 바뀐 것이 없으면 서버에 쓰지 않는다. '실패' 가 아니라 '저장할 것이 없음' 이다.
    // ⚠️ dirty 집합의 크기가 아니라 **결과를 비교**한다. 고친 칸이 전부 걸러진 경우
    //    (기본 0명 업무를 원래대로 되돌린 것뿐인 경우)에 '저장되었습니다' 가 뜨면서
    //    변화 없는 문서를 서버에 쓰던 문제가 있었다.
    const 같나 = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    // 고친 칸이 하나라도 있으면 보낸다 — 캐시와 같아 보여도 서버에는 다른 PC 값이 있을 수 있다(그걸 덮는 게 사람의 뜻)
    const 바뀐것없음 = 고친칸 === 0
        && 같나(merged, getPlannedQuantitiesForDate(dateStr) || {})
        && 같나(mergedTime, getPlannedTimeTasksForDate(dateStr) || {})
        && excl === exclNow
        && adminAfter === adminNow;
    if (바뀐것없음) {
        if (btn) { btn.disabled = false; btn.classList.remove('opacity-60'); }
        showToast(알림.length > 0
            ? 알림.join(' / ')
            : '고친 칸이 없습니다 — 저장할 내용이 없습니다.');
        simDirtyQty = new Set();
        simDirtyTime = new Set();
        simDirtyAdmin = false;
        return;
    }
    const ok = await savePlannedQuantities(dateStr, null,
        { keepZeros: true, qtyOps, timeOps, excludeMinutes: exclArg, adminWorkers: adminArg });
    forgetTodayStatus();
    if (btn) { btn.disabled = false; btn.classList.remove('opacity-60'); }
    if (!ok) return;

    // 화면과 저장이 달라진 것은 반드시 알린다 — 조용히 넘기면 '저장되었습니다' 만 보고
    // 사용자는 자기가 넣은 인원이 왜 사라졌는지 모른다.
    // 토스트는 하나로 합친다 — 여러 개를 띄우면 성공 토스트와 같은 색으로 겹쳐 쌓여
    // 맨 위의 안내가 '실패' 로 읽힌다.
    if (알림.length > 0) showToast(알림.join(' / '));

    simDirtyQty = new Set();          // 저장 완료 — 다시 자동값 기준으로 본다
    simDirtyTime = new Set();
    simDirtyAdmin = false;
    autoFillSimInputs(dateStr);       // 배지를 '예정물량'으로 갱신
    updateSavedInfo(dateStr);
    simOverride = null;   // 자동값으로 다시 채웠으므로 카드도 자동값 기준
    renderForecastSummary();
};

/** '자동값' — 저장해 둔 수기 값이 있으면 지울지 먼저 묻고, 지운 뒤 자동값으로 되돌린다. */
const handleAutoFillClick = async () => {
    if (!histAdminOk()) return;
    const dateStr = document.getElementById('sim-target-date')?.value;
    if (!dateStr) return;
    simDirtyQty = new Set();          // 자동값으로 되돌리므로 '손댄 칸'도 없어진다
    simDirtyTime = new Set();
    simDirtyAdmin = false;
    const entries = savedSimEntries(dateStr);
    if (entries.length > 0) {
        const list = entries.map(e => ` · ${savedEntryText(e)}`).join('\n');
        const msg = `${dateStr}에 저장된 수기 작업량 ${entries.length}개를 삭제하고 자동값으로 되돌립니다.

${list}

다른 PC 에서 저장한 값도 함께 지워질 수 있습니다.
삭제한 값은 되돌릴 수 없습니다. 계속할까요?`;
        if (!(await showConfirm(msg, { okText: '삭제하고 되돌리기', danger: true }))) return;
        // 지울 업무만 보낸다(null = 지우기) — 이 화면에 없는 업무(예: 해외배송)는 서버 값 그대로 남는다.
        // 수량형으로 옮겨간 업무의 시간형 잔재도 지운다(남겨 두면 나중에 되살아나 이중 계산된다).
        // 🆔 옛 이름으로 저장된 같은 업무 값은 savePlannedQuantities 가 서버 문서에서 같이 지운다(sameTaskKeys)
        //    — 남기면 getPlanned 가 지금 이름으로 읽어 자동값으로 안 돌아간다
        const qtyOps = {};
        SIM_TASKS.forEach(t => { qtyOps[t.key] = null; });
        const timeOps = {};
        [...SIM_TIME_TASKS, ...SIM_TASKS].forEach(t => { timeOps[t.key] = null; });
        const ok = await savePlannedQuantities(dateStr, null, { keepZeros: true, qtyOps, timeOps, excludeMinutes: -1, adminWorkers: -1 });
        forgetTodayStatus();
        if (!ok) return;
    }
    // 자동값으로 되돌리는 것이므로 펼침 상태도 기본(접힘)으로 돌린다
    autoFillSimInputs(dateStr, { resetFoldView: true });
    updateSavedInfo(dateStr);
    simOverride = null;   // 자동값으로 다시 채웠으므로 카드도 자동값 기준
    renderForecastSummary();
};

/** '업무 예상' 탭 진입 시 호출: 시뮬레이션 리스너 결합 + 오늘/내일 요약 + 상세 자동값 채움 */
export const renderForecastTab = () => {
    ensureSimLists(true);        // 등록된 업무 + 최근 실적으로 업무 목록을 확정한다(수량형 → 시간형 순)
    const redrawn = renderSimTaskInputs();   // true 면 입력칸을 새로 그려 타이핑한 값은 이미 사라졌다
    setupSimulationListeners();
    applySimAdminButtons();

    const dateEl = document.getElementById('sim-target-date');
    if (dateEl && !dateEl.value) dateEl.value = getTodayDateString();
    // 고친 칸을 둔 채 다른 탭에 갔다 같은 대상일로 돌아오면 그대로 둔다(자동값으로 덮지 않는다).
    //   입력칸을 다시 그렸으면 지킬 값이 없으므로 평소처럼 채운다.
    const keepEdits = !redrawn && isSimDirty() && !!dateEl && dateEl.dataset.applied === dateEl.value;
    if (dateEl) dateEl.dataset.applied = dateEl.value;
    if (keepEdits) {
        updateSavedInfo(dateEl.value);
        captureSimOverride();   // 카드도 화면의 고친 값 기준
    } else {
        autoFillSimInputs(dateEl?.value);
        updateSavedInfo(dateEl?.value);
        simOverride = null;   // 자동값으로 다시 채웠으므로 카드도 자동값 기준
    }
    renderForecastSummary();
    runSimulation({ silent: true });      // 오른쪽 결과칸을 자동값 기준으로 미리 채워 둔다
    // 진행 중인 업무가 있으면 '오늘 현황'으로, 아니면 '계획'으로 연다
    setForecastView(pickInitialForecastView());

    // 예정 물량·미발 이력이 아직 안 실렸으면 로드 후 다시 채움(캐시라 대부분 즉시)
    // 보정 계획(ensureCorrectCtx)도 — 실리기 전에는 '보정 전 계획'으로 그려 두고, 실리면 아래에서 다시 그린다
    Promise.all([fetchPlannedData(), ensureMibalHistory(), ensureCorrectCtx()]).then(() => {
        const d = document.getElementById('sim-target-date')?.value;
        // ⚠️ 그 사이 사용자가 고친 칸은 덮지 않는다. 캐시가 만료된 상태면 이 then 이
        //    수백 ms 뒤에 도착하는데, 그때 화면을 통째로 덮으면 방금 타이핑한 값이
        //    자동값으로 되돌아간다. 그렇다고 통째로 건너뛰면 저장해 둔 예정물량이
        //    그 세션 내내 화면에 안 들어와서, 📌 계획 확정이 그 값이 빠진 계획을 얼린다.
        //    → 고친 칸만 지키고 나머지는 채운다.
        autoFillSimInputs(d, { preserveDirty: true });
        updateSavedInfo(d);
        // 고친 칸이 남아 있으면 카드도 화면 값 기준, 없으면 자동값 기준
        if (isSimDirty()) captureSimOverride(); else simOverride = null;
        renderForecastSummary();
        runSimulation({ silent: true });
        if (forecastView === 'today') renderTodayProgress();   // 예정 물량이 실리면 기준선이 달라진다
    }).catch(() => {});

    const rBtn = document.getElementById('forecast-refresh-btn');
    if (rBtn && !rBtn.dataset.bound) {
        rBtn.dataset.bound = 'true';
        rBtn.addEventListener('click', async () => {
            // 고친 칸이 있으면 자동값으로 덮기 전에 묻는다(날짜 변경과 같은 확인)
            if (isSimDirty()) {
                const ok = await showConfirm('계획 작업량에 저장하지 않은 입력이 있습니다.\n새로고침하면 고친 값이 자동값으로 바뀝니다. 계속할까요?',
                    { title: '저장하지 않은 입력', okText: '새로고침', cancelText: '머무르기' });
                if (!ok) return;
            }
            const d = document.getElementById('sim-target-date')?.value;
            autoFillSimInputs(d);
            updateSavedInfo(d);
            simOverride = null;   // 자동값으로 다시 채웠으므로 카드도 자동값 기준
            renderForecastSummary();
            runSimulation({ silent: true });
        });
    }
};

const setupSimulationListeners = () => {
    const runBtn = document.getElementById('sim-run-btn');
    if (!runBtn) return; // panel not in DOM yet
    if (runBtn.dataset.simSetup === 'true') return; // already wired
    runBtn.dataset.simSetup = 'true';

    const dateEl = document.getElementById('sim-target-date');
    if (dateEl) {
        if (!dateEl.value) {
            // 기본값: 오늘 (요약 카드에서 오늘·내일을 함께 보여주므로 상세는 오늘 기준)
            dateEl.value = getTodayDateString();
        }
        dateEl.dataset.applied = dateEl.value;   // 마지막으로 화면에 채운 날짜 — 취소하면 여기로 되돌린다
        dateEl.addEventListener('change', async () => {
            // 고친 칸이 있는데 날짜를 바꾸면 자동값으로 덮인다 — 먼저 묻는다
            if (isSimDirty() && dateEl.value !== dateEl.dataset.applied) {
                const next = dateEl.value;
                const ok = await showConfirm('계획 작업량에 저장하지 않은 입력이 있습니다.\n다른 날짜로 가면 고친 값이 자동값으로 바뀝니다. 계속할까요?',
                    { title: '저장하지 않은 입력', okText: '다른 날짜로', cancelText: '머무르기' });
                if (!ok) {
                    if (dateEl.dataset.applied) dateEl.value = dateEl.dataset.applied;
                    return;
                }
                dateEl.value = next;
            }
            dateEl.dataset.applied = dateEl.value;
            simDirtyQty = new Set();      // 날짜가 바뀌면 '손댄 칸' 기록도 새로 시작한다
            simDirtyTime = new Set();
            simDirtyAdmin = false;        // 관리자 인원도 — 이전 날 값이 따라가지 않게 그날 저장값·기본값으로
            autoFillSimInputs(dateEl.value, { resetFoldView: true });
            updateSavedInfo(dateEl.value);
            simOverride = null;   // 자동값으로 다시 채웠으므로 카드도 자동값 기준
            renderForecastSummary();
            runSimulation({ silent: true });
        });
    }
    document.getElementById('sim-autofill-btn')?.addEventListener('click', handleAutoFillClick);
    document.getElementById('sim-save-btn')?.addEventListener('click', saveSimQuantities);
    runBtn.addEventListener('click', () => runSimulation());

    // 값을 바꾸면 상단 요약 카드도 같은 값으로 다시 계산한다(입력이 잦으므로 살짝 미뤄서).
    let syncTimer = null;
    const syncSummary = () => {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
            captureSimOverride();
            renderForecastSummary();
            if (forecastView === 'today') renderTodayProgress();   // 계획을 고치면 현황 기준선도 같이 움직인다
        }, 200);
    };
    ['sim-task-list', 'sim-staff-fulltime', 'sim-staff-parttimer', 'sim-exclude-min'].forEach(id => {
        const el = document.getElementById(id);
        el?.addEventListener('input', syncSummary);
        el?.addEventListener('change', syncSummary);
    });
    ['sim-staff-fulltime', 'sim-staff-parttimer'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', paintStaffTotal);
    });

    // 업무 제외시간은 10분 단위로 스냅하고, 옆에 '1시간 20분'처럼 풀어서 보여준다.
    const exclEl = document.getElementById('sim-exclude-min');
    exclEl?.addEventListener('input', paintExcludeHint);
    exclEl?.addEventListener('change', () => {
        const m = readExcludeMinutes();
        if (exclEl.value !== '') exclEl.value = m > 0 ? m : '';
        paintExcludeHint();
    });
    paintExcludeHint();

    // 📌 계획 확정 — 지금 값을 그 날짜의 '확정 계획'으로 얼려 둔다
    document.getElementById('sim-snapshot-btn')?.addEventListener('click', async () => {
        if (!histAdminOk()) return;
        const dateStr = document.getElementById('sim-target-date')?.value;
        if (!dateStr) { showAlert('대상일을 선택해주세요.', { title: '입력 확인', isError: true }); return; }
        if (dateStr < getTodayDateString()) {
            showToast('지난 날짜는 확정할 수 없습니다. 지금 값으로 얼려도 그날의 예상치가 아니기 때문입니다.', true);
            return;
        }
        const already = getForecastSnapshotForDate(dateStr);
        if (already && !(await showConfirm(`${dateStr} 계획은 이미 확정되어 있습니다.\n지금 값으로 다시 확정할까요?`))) return;

        const btn = document.getElementById('sim-snapshot-btn');
        if (btn) { btn.disabled = true; btn.textContent = '확정 중…'; }
        try {
            const snapshot = buildForecastSnapshot(dateStr);           // 화면 값은 기다리기 전에 읽는다
            const dirtyKeys = [...simDirtyQty, ...simDirtyTime];       // 얼리는 값과 같은 시점의 '고친 칸' — 진행 여부를 판정하지 않는다
            const correctCtx = await fetchCorrectSnapCtx(dateStr);   // 보정 계획(비교용)에 쓸 지난 스냅샷 — 못 읽어도 확정은 그대로
            await saveForecastSnapshot(dateStr, attachCorrected(snapshot, dateStr, correctCtx, () => sourcesOf(dateStr, 이력()),
                () => [...sureKeysOf(dateStr, 이력()), ...dirtyKeys]));
            forgetTodayStatus();
            accuracySnapshots = null;              // 다음에 정확도 화면을 열 때 다시 읽는다
            bumpCorrectGen();                      // 보정 사본을 읽는 중이었다면 그 결과는 버린다(세대 번호)
            updateSavedInfo(dateStr);
        } finally {
            // 문구는 updateSavedInfo 가 확정 여부를 보고 정한다('📌 다시 확정').
            // 여기서 고정값으로 되돌리면 방금 확정한 표시가 지워진다.
            if (btn) btn.disabled = false;
            updateSavedInfo(dateStr);
        }
    });

    // 📌 확정 취소 (계획 화면 — 오늘·앞으로의 날짜)
    document.getElementById('sim-saved-info')?.addEventListener('click', async (e) => {
        if (!e.target?.closest?.('#sim-snapshot-cancel')) return;
        if (!histAdminOk()) return;
        const dateStr = document.getElementById('sim-target-date')?.value;
        if (!dateStr) return;
        if (!(await showConfirm(`${dateStr} 계획 확정을 취소할까요?\n\n작업량 저장값과 계산은 그대로이고, 정확도 비교에서만 빠집니다.`,
            { title: '계획 확정을 취소할까요?', okText: '확정 취소하기', cancelText: '그대로 두기', danger: true }))) return;
        await deleteForecastSnapshot(dateStr);
        forgetTodayStatus();
        accuracySnapshots = null;
        refreshCorrectCtx();                   // 지난 스냅샷이 바뀌었을 수 있다 — 보정 계획도 다시 읽고 다시 그린다
        updateSavedInfo(dateStr);
    });

    // 정확도 화면 조작 (기간 변경 · 다시 읽기)
    document.getElementById('forecast-accuracy-body')?.addEventListener('change', (e) => {
        if (e.target?.id !== 'accuracy-days') return;
        accuracyDays = Number(e.target.value) || 14;
        renderAccuracyBody();
    });
    document.getElementById('forecast-accuracy-body')?.addEventListener('click', async (e) => {
        if (e.target?.closest?.('#accuracy-reload')) {
            accuracySnapshots = null;
            refreshCorrectCtx();                   // 지난 스냅샷이 바뀌었을 수 있다 — 보정 계획도 다시 읽고 다시 그린다
            renderAccuracyView();
            return;
        }
        // 잘못 확정한 지난 날짜를 통계에서 뺀다 (그 날짜를 볼 수 있는 곳이 여기뿐이다)
        const drop = e.target?.closest?.('.accuracy-drop');
        if (drop && drop.dataset.date) {
            if (!histAdminOk()) return;
            const d = drop.dataset.date;
            if (!(await showConfirm(`${d}의 확정 계획을 지울까요?\n\n그날은 정확도 비교에서 빠집니다. 업무 기록과 실적은 그대로입니다.`,
                { title: '확정 계획을 지울까요?', okText: '지우기', danger: true }))) return;
            if (await deleteForecastSnapshot(d)) {
                forgetTodayStatus();
                if (accuracySnapshots) delete accuracySnapshots[d];
                refreshCorrectCtx();                   // 지난 스냅샷이 바뀌었을 수 있다 — 보정 계획도 다시 읽고 다시 그린다
                renderAccuracyBody();
            }
        }
    });

    // 값 없는 업무 펼치기·접기
    document.getElementById('sim-empty-wrap')?.addEventListener('click', (e) => {
        if (!e.target?.closest?.('#sim-empty-toggle')) return;
        showEmptySimRows = !showEmptySimRows;
        applyEmptyRowFolding();
    });

    // 화면 전환 (오늘 현황 / 계획 / 정확도)
    document.getElementById('forecast-view-switch')?.addEventListener('click', (e) => {
        const b = e.target?.closest?.('.forecast-view-btn');
        if (b && b.dataset.fview) setForecastView(b.dataset.fview);
    });

    // ✅ [진행]/[안함] — 손으로 0 을 넣지 않아도 되게(2026-11-26 사용자 요청).
    //    값을 넣고 input 이벤트를 일으켜, 손으로 고친 것과 똑같이 '고친 칸'·연동 업무·요약이 따라온다.
    //    안함 → 0(시간형은 0분·0명). 진행 → 안함 직전 값 › 지금 자동값 › 평균(수량 지난 7회, 시간 1인 기준 × 1명).
    //    그래도 값이 없으면 칸에 커서를 둔다(직접 입력).
    document.getElementById('sim-task-list')?.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('.pred-on-toggle');
        if (!btn) return;
        const id = btn.dataset.taskId, kind = btn.dataset.onKind;
        const dateStr = document.getElementById('sim-target-date')?.value;
        if (kind === 'qty') {
            const el = document.getElementById(`sim-qty-${id}`);
            const t = SIM_TASKS.find(x => x.id === id);
            if (!el || !t) return;
            const r = dateStr ? autoValueFor(dateStr, t, 이력()) : null;   // '하는 날' 값(dayValue)·자동값
            if (isRowOn('qty', id)) {
                btn.dataset.prev = String(Number(el.value) || 0);
                el.value = 0;
            } else {
                let v = Number(btn.dataset.prev) || 0;
                if (!(v > 0)) v = Number(r?.dayValue) || 0;
                if (!(v > 0)) v = Number(r?.value) || 0;
                if (!(v > 0)) v = Math.round(Number(computeLast7Avg(이력(), t.key)) || 0);
                if (!(v > 0)) { el.focus(); el.select?.(); return; }
                el.value = v;
            }
            el.dispatchEvent(new Event('input', { bubbles: true }));
            if (r) paintDayApply(t, r.dayValue);   // 같은 값이 들어갔으면 '하는 날' 버튼은 숨는다
            paintOnToggle('qty', id);
            applyEmptyRowFolding();
            return;
        }
        if (kind === 'time') {
            const t = SIM_TIME_TASKS.find(x => x.id === id);
            const mEl = document.getElementById(`sim-time-${id}`);
            const wEl = document.getElementById(`sim-workers-${id}`);
            if (!t || !mEl || !wEl) return;
            if (isRowOn('time', id)) {
                btn.dataset.prevMin = String(Number(mEl.value) || 0);
                btn.dataset.prevWorkers = String(Number(wEl.value) || 0);
                mEl.value = '';
                wEl.value = 0;
            } else {
                let m = Number(btn.dataset.prevMin) || 0;
                let w = Number(btn.dataset.prevWorkers) || 0;
                if (!(m > 0 && w > 0)) {
                    const unit = Number(timeTaskUnit.get(t.key)) || 0;
                    if (unit > 0) { m = unit; w = 1; }
                    else if (dateStr) {
                        const v = autoTimeValueFor(dateStr, t, 이력());
                        m = Math.round(Number(v.minutes) || 0); w = Math.max(1, Math.round(Number(v.workers) || 0));
                    }
                }
                if (!(m > 0)) { wEl.value = Math.max(1, w); mEl.focus(); mEl.select?.(); paintOnToggle('time', id); return; }
                mEl.value = m;
                wEl.value = Math.max(1, w);
            }
            mEl.dispatchEvent(new Event('input', { bubbles: true }));   // 시간 칸 처리가 '고친 칸'·1인 기준을 맞춘다
            paintOnToggle('time', id);
            applyEmptyRowFolding();
        }
    });

    // '하는 날 N' 을 누르면 그 값을 작업량 칸에 넣는다.
    // input 이벤트를 직접 일으켜, 상단 요약·연동 업무도 함께 다시 계산되게 한다.
    document.getElementById('sim-task-list')?.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('.pred-day-apply');
        if (!btn || !btn.dataset.value) return;
        const id = btn.dataset.taskId;
        const el = document.getElementById(`sim-qty-${id}`);
        if (!el) return;
        el.value = btn.dataset.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        const t = SIM_TASKS.find(x => x.id === id);
        if (t) paintDayApply(t, Number(btn.dataset.value));   // 같은 값이 되었으니 버튼은 사라진다
        el.focus();
    });

    // 🖐 [전날 피킹까지 함] · [표시 취소] — persistent_data/shipPickMarks 한 칸을 쓰고(js/pick-mark-store.js),
    //    로컬 표시를 맞춘 뒤 화면을 다시 채운다(고친 칸은 그대로). 로그에는 날짜·업무 id·e.code 만.
    document.getElementById('sim-task-list')?.addEventListener('click', async (e) => {
        const btn = e.target?.closest?.('.pred-pick-mark');
        if (!btn || btn.disabled || btn.dataset.off === '1' || !btn.dataset.day || !btn.dataset.pickTask) return;
        const day = btn.dataset.day, taskId = btn.dataset.pickTask, on = btn.dataset.on === '1';
        const label = SIM_TASKS.find(x => x.id === btn.dataset.taskId)?.label || '';
        const md = `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
        const ok = await showConfirm(on
            ? `${md} ${label} 전송분을 그날 피킹까지 했다고 표시할까요?\n다음 근무일 ${label} 예상은 0 이 되고, 처리량 자동입력은 그 물량을 ${md} 처리량에 더합니다.\n그날 아침에 이미 얼린 계획은 바뀌지 않습니다.`
            : `${md} ${label} 전날 피킹 표시를 지울까요?\n다음 근무일 ${label} 예상이 다시 전송값이 됩니다.`,
            { title: on ? '전날 피킹까지 함' : '표시 취소', okText: on ? '표시' : '표시 취소' });
        if (!ok) return;
        const email = myEmail();
        const today = getTodayDateString();
        btn.disabled = true;
        let patch;
        try {
            patch = await setPickMark(State.db, day, taskId, on, { by: email, today, existingDays: pickMarksDays });
        } catch (err) {
            console.warn('[업무 예상] 전날 피킹 표시 저장 실패:', day, taskId, (err && err.code) || (err && err.message));
            showToast(err && err.code === 'permission-denied'
                ? '표시를 저장할 권한이 없습니다(업무 예상 또는 플랫폼 출고 권한 필요).'
                : (err && !err.code && err.message)
                    ? `표시를 저장하지 못했습니다 — ${err.message}`     // buildPickMarkPatch 사유(날짜·업무 문구뿐)
                    : '표시를 저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true);
            btn.disabled = false;
            return;
        }
        // 로컬 표시 맞추기 — 다음 10분 읽기 전까지 화면이 바로 바뀌게
        const next = { ...(pickMarks || {}) };
        if (on) next[day] = { ...(next[day] || {}), [taskId]: { at: Date.now(), by: email } };
        else if (next[day]) {
            const d = { ...next[day] };
            if (patch && patch.del && patch.del.taskId === null) Object.keys(d).forEach(k => delete d[k]);
            else delete d[taskId];
            if (Object.keys(d).length) next[day] = d; else delete next[day];
        }
        (patch && Array.isArray(patch.prune) ? patch.prune : []).forEach(k => { delete next[k]; });
        pickMarks = next;
        pickMarksDays = [...new Set([...pickMarksDays.filter(k => !(patch?.prune || []).includes(k)), ...(on ? [day] : [])])];
        showToast(on ? `${md} ${label} 전날 피킹 표시를 저장했습니다.` : `${md} ${label} 전날 피킹 표시를 지웠습니다.`);
        forgetTodayStatus();
        const d = document.getElementById('sim-target-date')?.value;
        autoFillSimInputs(d, { preserveDirty: true });
        // 사람이 수량 칸을 고친 줄은 autoFillSimInputs 가 건너뛴다 — 칸 값은 그대로 두고 배지·버튼만 새 표시 기준으로 다시 그린다
        const row = SIM_TASKS.find(x => x.id === btn.dataset.taskId);
        if (row && d) {
            const r = autoValueFor(d, row, 이력());
            markSourceBadge(row, r.source, r.detail || '', r.dayValue, r);
        }
        if (isSimDirty()) captureSimOverride(); else simOverride = null;
        renderForecastSummary();
        runSimulation({ silent: true });
    });

    // 중국제작 수량을 직접 고치면 샘플검수도 다시 계산한다(sampleAutoFor) — 0 이면 0, 그날 패킹이 있으면
    // 패킹 장수(중국제작 수량과 무관하게 그대로), 없으면 중국제작 × 검수비율.
    // 단, 예정 물량에 샘플검수를 수기로 넣어둔 날은 그 값을 덮지 않는다.
    // 입력칸은 JS가 다시 만들 수 있으므로 목록 컨테이너에 위임해서 듣는다.
    document.getElementById('sim-task-list')?.addEventListener('input', (e) => {
        if (!e.target.matches('#sim-qty-china')) return;
        const dateStr = document.getElementById('sim-target-date')?.value;
        if (!dateStr) return;
        const china = Number(e.target.value) || 0;
        const data = 이력();
        const untouched = (key) => todayActualQty(data, dateStr, key) == null && getPlanned(dateStr, key) == null;

        if (untouched(tName(TASK.sample))) {
            const sampleTask = SIM_TASKS.find(t => t.id === 'sample');
            const r = sampleAutoFor(dateStr, china, data);
            setQty('sample', r.value);
            if (sampleTask) {
                markSourceBadge(sampleTask, r.source, r.detail || '');
                덮어쓴meta(sampleTask.key, r.value, r.source);
            }
        }
        // 상.하차처럼 입고 박스에 연동된 업무도 같이 다시 계산한다
        // (선적이 밀려 입고를 0 으로 고쳤는데 상.하차만 그대로 남으면 인원이 과대 산출된다)
        SIM_TASKS.forEach(t => {
            const { mode, arg } = parseAutoMode(t.auto);
            if (mode !== 'incoming-boxes') return;
            const chinaKey = tName(TASK.china);
            if ((arg || chinaKey) !== chinaKey) return;   // 이 입력칸은 중국제작이다
            if (!untouched(t.key)) return;
            const v = incomingBoxesValueFor(dateStr, t, data, arg, china);
            setQty(t.id, v.value);
            markSourceBadge(t, v.source, v.detail);
            덮어쓴meta(t.key, v.value, v.source);
        });
        applyEmptyRowFolding();
    });

    // 물량을 직접 고치면, 그 물량에 묶인 담당 업무(중국제작(담당)·직진배송 사전작업 등)도 다시 잡는다.
    // 물량이 0이 되면 그 담당 업무도 0이 된다.
    document.getElementById('sim-task-list')?.addEventListener('input', (e) => {
        const m = /^sim-qty-(.+)$/.exec(e.target?.id || '');
        if (!m) return;
        const changed = SIM_TASKS.find(t => t.id === m[1]);
        if (changed) simDirtyQty.add(changed.key);
        const dateStr = document.getElementById('sim-target-date')?.value;
        if (!changed || !dateStr) return;

        const lookup = (key) => {
            const t2 = SIM_TASKS.find(x => x.key === key);
            const el = t2 ? document.getElementById(`sim-qty-${t2.id}`) : null;
            return el ? (Number(el.value) || 0) : 0;
        };
        SIM_TIME_TASKS.forEach(t => {
            if (!timeTaskDeps(t.key).includes(changed.key)) return;
            // '전날 준비' 업무는 그날 물량이 아니라 다음 근무일 물량을 보므로, 이 입력과 무관하다
            if (isNextDayDep(t.key)) return;
            if (getPlannedTime(dateStr, t.key)) return;      // 저장해 둔 값은 건드리지 않는다
            if (simDirtyTime.has(t.key)) return;             // 사람이 고친 칸([안함] 포함)도 — 덮으면 되살아난 값이 수기값으로 저장된다
            const v = autoTimeValueFor(dateStr, t, 이력(), lookup);
            setTimeInputs(t, v);
            timeTaskUnit.set(t.key, Math.max(0, Math.round(Number(v.unitMinutes ?? v.minutes) || 0)));
            markTimeSourceBadge(t, v.source, v.detail);
            덮어쓴meta('t:' + t.key, Number(v.minutes) || 0, v.source);
        });
    });

    // ⏳ 담당 업무 — 인원을 바꾸면 '1인 시간 × 인원'으로 총 투입시간을 다시 넣는다.
    //    (각자 자기 몫을 따로 하는 업무라, 사람이 늘면 그 사람 시간이 통째로 더해진다)
    //    시간을 직접 고치면 그 값을 인원으로 나눈 값이 새 1인 기준이 된다.
    document.getElementById('sim-task-list')?.addEventListener('input', (e) => {
        const id = e.target?.id || '';
        const mW = /^sim-workers-(.+)$/.exec(id);
        if (mW) {
            const t = SIM_TIME_TASKS.find(x => x.id === mW[1]);
            if (!t) return;
            const workers = Math.max(0, Math.round(Number(e.target.value) || 0));
            const unit = timeTaskUnit.get(t.key);
            // 1인 기준을 모르거나(null) 0 이면 분 칸이 0 으로 남는다. 그 상태로 '손댐' 을 찍으면
            // {분 0, 인원 N} 이 되어 저장에서 막히고, 사용자에게는 아무 일도 안 일어난 것처럼
            // 보인다(기준 시간이 없는 신규 업무에서 정상 조작만으로 재현된다).
            if (!(unit > 0)) {
                // title 은 마우스를 올려야 보인다 — 글씨로도 알린다.
                const badge0 = document.getElementById(`sim-src-t-${t.id}`);
                if (badge0) {
                    // 폴딩이 이 자리에 '펼친 사유' 를 쓰므로, 경고가 덮이지 않게 표시해 둔다.
                    // (경고는 사유보다 우선한다 — 사용자가 방금 한 조작에 대한 답이다)
                    badge0.dataset.warn = '1';
                    badge0.textContent = '분 직접 입력';
                    badge0.title = '이 업무는 최근 4주 기록이 없어 1인 기준 시간을 모릅니다.'
                        + ' 인원만 올려서는 시간이 잡히지 않습니다 — 분을 직접 넣으면 그 값이 기준이 됩니다.';
                }
                return;
            }
            simDirtyTime.add(t.key);
            const total = unit * workers;
            const mEl = document.getElementById(`sim-time-${t.id}`);
            if (mEl) mEl.value = total > 0 ? total : '';
            const badge = document.getElementById(`sim-src-t-${t.id}`);
            if (badge) badge.title = workers > 0
                ? `1인 ${unit}분 × ${workers}명 = 총 ${total}분으로 잡았습니다.`
                : '인원 0명 — 그날은 하지 않는 업무로 봅니다. 인원을 올리면 시간이 다시 잡힙니다.';
            return;
        }
        const mT = /^sim-time-(.+)$/.exec(id);
        if (mT) {
            const t = SIM_TIME_TASKS.find(x => x.id === mT[1]);
            if (!t) return;
            simDirtyTime.add(t.key);
            const wEl = document.getElementById(`sim-workers-${t.id}`);
            let workers = Math.max(0, Math.round(Number(wEl?.value) || 0));
            const typed = Math.max(0, Number(e.target.value) || 0);
            // 0명인데 시간을 넣으면 1명으로 올려 준다(0명이면 계산에서 빠지므로)
            if (workers === 0 && typed > 0) { workers = 1; if (wEl) wEl.value = 1; }
            // ⚠️ 여기서 인원을 0 으로 내리지 않는다. 그렇게 했더니 인원 2 였던 업무가
            //    분을 지웠다 다시 넣을 때 1 로 되살아나 1인 기준이 2배가 됐다(120분 → 240분).
            //    '분 0' 의 정규화는 **저장 시점**에 한다 — 화면의 인원은 사용자 것이다.
            setTimeUnit(t, typed, workers);        // 직접 고친 값이 새 기준
        }
    });

    // [진행]/[안함] 단추 모양 — 손으로 고친 칸과 연동으로 다시 잡힌 칸 모두(위 처리들 다음에 등록)
    document.getElementById('sim-task-list')?.addEventListener('input', (e) => {
        if (/^sim-(qty|time|workers)-/.test(e.target?.id || '')) paintAllOnToggles();
    });

    // 👤 관리자 개별업무 인원 — 바꾸면 정직원 가용 칸을 **바뀐 만큼만** 고친다(사람이 고쳐 둔 정직원 수를 덮지 않게).
    //    빼 둔 인원은 칸의 data-applied 에 둔다(autoFillSimInputs 가 채울 때 같이 갱신). 출근 인원보다 많이 빼지 않는다.
    document.getElementById('sim-task-list')?.addEventListener('input', (e) => {
        if (e.target?.id !== 'sim-admin-workers') return;
        const dateStr = document.getElementById('sim-target-date')?.value;
        if (!dateStr) return;
        simDirtyAdmin = true;
        const n = normalizeAdminWorkers(e.target.value);
        if (n == null) return;   // 비웠거나 범위 밖 — 고치는 중일 수 있어 가용 칸은 그대로 둔다
        const staffInfo = computeAvailableStaff(dateStr, State.appConfig, State.persistentLeaveSchedule, 이력(),
            { adminWorkers: n });
        const elStaff = document.getElementById('sim-staff-fulltime');
        if (elStaff) {
            const prev = Number(e.target.dataset.applied) || 0;
            const cur = Math.max(0, Number(elStaff.value) || 0);
            const next = Math.max(0, cur - (staffInfo.excludedCount - prev));
            e.target.dataset.applied = String(prev + (cur - next));
            elStaff.value = next;
        }
        renderLeaveInfo(staffInfo);
        paintStaffTotal();
    });

    document.getElementById('sim-reset-btn')?.addEventListener('click', () => {
        // 모든 수량/인원 입력 초기화 (업무 목록은 항상 기본 등록이므로 숨기지 않음)
        // ※ 저장해 둔 수기 값은 지우지 않는다(그건 '자동값' 버튼의 역할).
        // ⚠️ '손댐' 기록도 비운다. 남겨 두면 리셋으로 비워진 칸이 '사람이 0 으로 정한 값' 이
        //    되어, 그 뒤 저장을 누를 때 0 으로 굳는다(저장이 손댄 칸만 쓰게 된 뒤로는
        //    이 집합이 유일한 판단축이라 오염되면 그대로 사고가 된다).
        simDirtyQty = new Set();
        simDirtyTime = new Set();
        simDirtyAdmin = false;
        // 접기 판정 재료도 버린다. 안 버리면 비워진 화면을 초기화 **전** 값으로 판정해,
        // 접힘 버튼 title 이 화면에 없는 숫자를 보여 준다.
        simRowMeta.clear();
        forgetOnTogglePrev();
        SIM_TASKS.forEach(t => setQty(t.id, ''));
        SIM_TIME_TASKS.forEach(t => setTimeInputs(t, { minutes: 0, workers: 0 }));
        ['sim-staff-fulltime','sim-staff-parttimer','sim-exclude-min'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        showResultPlaceholder();
        paintStaffTotal();
        // 초기화는 '직접 넣겠다' 는 뜻이다. 접기 기준으로는 빈 칸이 전부 접혀서
        // 입력칸이 화면에서 사라지므로(구획까지 숨는다), 펼친 상태로 둔다.
        showEmptySimRows = true;
        applyEmptyRowFolding();
        simOverride = null;              // 요약 카드는 자동값 기준으로 되돌린다
        renderForecastSummary();
    });

    // 초기 자동 채우기
    autoFillSimInputs(dateEl?.value);
    updateSavedInfo(dateEl?.value);
};

// ═══════════════════════════════════════════════════════════
// ⏱ 오늘 진행 현황 — 지금까지 쓴 시간(인시)을 계획과 맞춰 본다.
//    물량은 업무를 끝낼 때만 들어오므로 여기서는 다루지 않는다(정확도 화면에서 비교).
// ═══════════════════════════════════════════════════════════

/** 오늘의 업무 기록. 실시간 동기화되는 appState 를 먼저 쓰고, 없으면 이력에서 찾는다. */
const todayWorkRecords = () => {
    const live = State.appState?.workRecords;
    if (Array.isArray(live) && live.length > 0) return live;
    const today = getTodayDateString();
    const day = (이력() || []).find(d => d.id === today);
    return (day && day.workRecords) || [];
};

/** 기준 종료에 점심 1시간을 더해야 하는가.
 *
 *  ★ 기준은 '평일인가' 가 아니라 **'점심 자동정지가 실제로 돌았는가'** 다.
 *    소진 인시(spentMinutesOf)는 lunch pause 가 찍힌 만큼만 점심을 빼기 때문이다.
 *    pause 가 안 찍힌 날에 기준에만 +60 을 하면 두 효과가 같은 방향으로 겹쳐
 *    (소진 부풀음 + 기준 늦어짐) 실제로는 늦고 있는데 계속 초록으로 보인다.
 *
 *  · 주말: autoPauseForLunch 가 아예 호출되지 않는다(app-lifecycle.js 는 평일만) → 더하지 않는다.
 *  · 평일 점심 전·중: 아직 돌 차례가 안 됐으니 돌 것으로 보고 더한다(오전 판정이 흔들리지 않게).
 *  · 평일 점심 후: lunch pause 나 실행 플래그가 있어야 더한다.
 *    12:30~13:29 에 아무도 앱을 열지 않은 날은 pause 가 안 남는다 — 그때는 더하지 않는다.
 */
const 점심반영할까 = (records, nowMin, weekend) => {
    if (weekend) return false;
    if (nowMin < LUNCH_END_MIN) return true;
    const 점심정지있음 = (records || []).some(r =>
        Array.isArray(r?.pauses) && r.pauses.some(p => p && p.type === 'lunch'));
    return 점심정지있음 || !!State.appState?.lunchPauseExecuted;
};

/** 🚚 국내배송 실제 연동 추정(2026-12-01 사용자 요청) — 오늘 이지어드민 배송 건 × 장/건 비율(js/lib/domestic-live.js).
 *  → { delivery, ratio, est } | null. 쓰지 않는 때: 연동 값 없음·오래됨(ezadmin-sync STALE_분)·배송 0,
 *    오늘 국내배송 칸에 실측(사람 입력·저녁 자동 실제값)이 있음 — 아침 자동 예상값만 있으면 쓴다.
 *  ⚠️ 오늘 현황·대시보드(띠·처리량 카드) 표시용이다. 계획 스냅숏·슬랙(computeAutoInputsForDate 직접)·인력 전망은 올리지 않는다. */
const liveDomesticToday = () => {
    try {
        const ez = ezadmin상태();
        if (!ez.있음 || ez.오래됨 || !(ez.delivery > 0)) return null;
        subscribeShipAuto();   // 아침 자동 예상값인지 알려면 자동 입력 기록이 필요하다(한 번만 시작, 콜백 등록 없음)
        const today = getTodayDateString();
        const day = (이력() || []).find(d => d.id === today);
        // 오늘 칸 값 — 이력 사본과 지금 화면 값(daily_data 구독, 오늘 것일 때만) 중 큰 쪽
        const live = getSubscribedDate() === today ? (Number(tQty(State.appState?.taskQuantities, TASK.domestic)) || 0) : 0;
        const field = Math.max(Number(tQty(day?.taskQuantities, TASK.domestic)) || 0, live);
        // 칸 값이 아침 자동 예상값 그대로일 때만 '예정' — 사람이 덮어쓴 값은 실측(리뷰, 대시보드 paceDoneQty 와 같은 판정)
        const dk = tName(TASK.domestic);
        if (field > 0 && !(morningForecastToday().has(dk) && Number(morningAutoToday()[dk]) === field)) return null;
        // 비율: 설정 > 최근 저녁 실측으로 배운 값(shipTransmit.domesticRatio) > 1.17
        const { ratio, src, n } = pickRatio(State.appConfig?.domesticLiveRatio, domesticRatioPairs(), today);
        return { delivery: ez.delivery, ratio, ratioSrc: src, ratioN: n, est: liveEstimate(ez.delivery, ratio) };
    } catch (e) { return null; }
};

/** 오늘 계획 — 계획 화면에 넣어 둔 값이 오늘 것이면 그 값을, 아니면 자동값을 쓴다.
 *  국내배송은 이지어드민 실제 배송 추정이 더 크면 그 값으로 올린다(사람이 시뮬레이션에서 고친 칸이면 그대로). */
const buildTodayPlan = () => {
    const today = getTodayDateString();
    let { inputs, linked } = inputsForSummaryDate(today);
    let liveDomestic = null;
    const live = liveDomesticToday();
    const dk = tName(TASK.domestic);
    if (live && !(linked && simDirtyQty.has(dk)) && inputs?.tasks && dk in inputs.tasks) {
        const from = Number(inputs.tasks[dk]) || 0;
        const x = liveRaise({ planQty: from, delivery: live.delivery, ratio: live.ratio });
        if (x.raised) {
            inputs = { ...inputs, tasks: { ...inputs.tasks, [dk]: x.qty } };   // 사본 — simOverride.tasks 는 메모 키라 고치지 않는다
            liveDomestic = { ...live, task: dk, from, to: x.qty };
        }
    }
    const taskUPH = computeTaskUPHs(이력());
    const r = simulateDayPlan(today, inputs, taskUPH, State.appConfig, { manualKeys: linked ? [...simDirtyQty, ...simDirtyTime] : [] });
    return { today, inputs, linked, r, taskUPH, liveDomestic };
};

/** 계획 줄 — 시뮬레이션이 아는 업무는 계획이 0이어도 넣는다.
 *  '계획 외'는 시뮬레이션이 아예 모르는 업무(예: 창고정리)만을 뜻해야 한다.
 *  오늘 물량이 0으로 잡힌 채우기까지 '계획 외'가 되면 읽는 사람이 오해한다.
 *  (계획 0 · 실적 0 인 줄은 buildProgressRows 가 걸러 낸다) */
const planRowsOf = (r) => {
    const rows = [];
    SIM_TASKS.forEach(t => {
        const e = r.taskTimes[t.key];
        // 물량은 잡혔는데 기준 속도(UPH)가 없어 계획 시간이 0인 업무 — 진행률 분모에서 빠지므로 표시해 준다
        const noBaseline = !!(e && e.qty > 0 && !(e.hours > 0));
        rows.push({ key: t.key, label: t.label, planHours: e ? e.hours : 0, kind: 'qty', noBaseline });
    });
    activeTimeTasks().forEach(t => {
        const e = r.timeTaskTimes[t.key];
        rows.push({ key: t.key, label: t.label, planHours: e ? e.hours : 0, kind: 'time' });
    });
    // 📐 보정 계획의 계획 밖 반복 업무 — 그 업무를 하면 '계획 외'가 아니라 계획 줄로 잡히게 시간을 그 업무에 붙인다.
    //    돌발 여유(RESERVE_KEY)는 업무가 없어 줄로 만들지 않는다(computeTodayStatusUncached 가 계획 외 시간과 맞춘다).
    Object.entries(r.extraTimes || {}).forEach(([k, h]) => {
        if (k === RESERVE_KEY || !(h > 0)) return;
        const row = rows.find(x => x.key === k);
        if (row) row.planHours += h;
        else rows.push({ key: k, label: k, planHours: h, kind: 'time' });
    });
    return rows;
};

/** computeTodayStatus 메모 — 띠(1분)·대시보드 처리량 카드(30초)·오늘 현황 화면이 같은 분에 여러 번 부른다.
 *  시뮬레이션·UPH 계산이 무거워서, 재료가 그대로면 같은 분 안에서는 한 번만 계산한다.
 *  키: 날짜·분 + 이력·예정물량·업무기록·설정·시뮬 입력의 참조 + 오늘 스냅샷 유무 + 미발·전송·채우기 자료 참조.
 *  예정물량·스냅샷을 제자리에서 고치는 저장 함수 뒤에는 forgetTodayStatus() 로 비운다. */
let todayStatusMemo = null;   // { key: [...], value }
const forgetTodayStatus = () => { todayStatusMemo = null; };
const todayStatusKey = (today, nowStr) => [
    // 이력 배열은 제자리 갱신된다(같은 참조) — 처음 실릴 때를 잡으려고 길이도 넣는다. 과거 날짜 정정은 다음 분에 반영.
    today, nowStr, State.allHistoryData, (State.allHistoryData || []).length,
    State.plannedData, (State.plannedData || []).length,
    !!getForecastSnapshotForDate(today), State.appState?.workRecords, State.appConfig, simOverride,
    mibalHistory, transmitByDate, refillDays, liveCorrectCtx, pickMarks,
    liveDomesticToday()?.est ?? 0   // 국내배송 실제 연동 추정(숫자만 — 상태() 는 부를 때마다 새 객체)
];
const sameKey = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

/** 오늘 현황 한 덩어리 계산 — 화면과 대시보드 띠가 같은 값을 쓰도록 한 곳에 모은다.
 *  ⚠️ 돌려준 객체는 메모로 공유된다 — 받는 쪽에서 고치지 말 것. */
const computeTodayStatus = () => {
    const memoToday = getTodayDateString();
    const memoNow = nowTimeString();
    const key = todayStatusKey(memoToday, memoNow);
    if (todayStatusMemo && sameKey(todayStatusMemo.key, key)) return todayStatusMemo.value;
    const value = computeTodayStatusUncached();
    todayStatusMemo = { key, value };
    return value;
};

const computeTodayStatusUncached = () => {
    // 대시보드 띠처럼 '업무 예상' 탭을 거치지 않고 부르는 경로에서는 시간형 업무 목록이 비어 있다.
    // 비워 두면 담당 업무 시간이 계획에서 통째로 빠져 띠와 상세 화면의 숫자가 어긋난다.
    try { ensureSimLists(); } catch (e) {}

    const { today, r, linked, taskUPH, liveDomestic } = buildTodayPlan();
    const nowStr = nowTimeString();
    const nowMin = hhmmToMin(nowStr) ?? 0;

    // 업무 예상 제외 업무는 계획에 없으니 진행률·계획 합계에서는 뺀다(안 빼면 '계획 외' 로 계획 시간에 더해진다).
    // 대신 화면(업무별 진행·대시보드 처리량 카드)에는 '계산 제외'로 남긴다 — 전체 기록은 기록들전체·progressAll.
    const excluded = forecastExcludedTasks();
    const canon = (name) => aliasTaskName(name, State.appConfig);
    const 기록들전체 = todayWorkRecords();
    const 기록들 = 기록들전체.filter(rec => !(rec?.task && excluded.has(canon(rec.task))));
    const progress = computeDayProgress(기록들, nowStr);
    const progressAll = 기록들 === 기록들전체 || 기록들.length === 기록들전체.length
        ? progress : computeDayProgress(기록들전체, nowStr);
    const rows = buildProgressRows(planRowsOf(r), progress);

    // 계획이 0 인 업무(오늘은 안 하는 것으로 본 빈도형 업무 등)를 실제로 하고 있으면,
    // 그 시간을 계획 쪽에도 더해 준다 — 분자에만 쌓이면 진행률이 100%를 훌쩍 넘고 종료 예상도 빨라진다.
    const unplannedHours = rows.reduce((a, row) =>
        a + ((row.planHours > 0) ? 0 : Math.max(0, Number(row.spentHours) || 0)), 0);
    // 📐 보정의 돌발 여유는 바로 그 '계획 외' 시간을 미리 잡아 둔 몫이다 — 계획 외 시간이 여유를 먼저 쓰고, 넘친 만큼만 더한다.
    //    보정이 없으면(여유 0) 예전과 같은 식(totalHours + unplannedHours).
    const reserveH = Number(r.extraTimes?.[RESERVE_KEY]) || 0;
    const planHours = reserveH > 0
        ? (r.totalHours - reserveH) + Math.max(reserveH, unplannedHours)
        : r.totalHours + unplannedHours;
    const spentHours = progress.totalSpentMin / 60;
    const pct = planHours > 0 ? Math.round(spentHours / planHours * 100) : 0;
    // 계산 제외 줄은 위 합계를 낸 뒤 맨 아래에 붙인다
    rows.push(...buildExcludedProgressRows(progressAll, excluded, canon));

    const fin = projectFinish({
        planHours, spentHours,
        activeWorkers: progress.activeWorkers,
        fallbackWorkers: r.availableTotal,
        nowMin, firstStartMin: progress.firstStartMin,
        dailyHours: r.dailyHours, excludeMinutes: r.excludeMinutes,
        skipLunch: 점심반영할까(기록들, nowMin, r.weekend)
    });

    return { today, r, linked, taskUPH, 기록들, 기록들전체, nowStr, nowMin, progress, progressAll, excluded,
             rows, planHours, spentHours, pct, fin, liveDomestic };
};

/** 대시보드 띠가 쓰는 요약 (계산 결과가 없으면 null) */
export const getTodayProgressSummary = () => {
    try {
        const s = computeTodayStatus();
        if (!s.progress.hasRecords && s.planHours <= 0) return null;
        return {
            planHours: s.planHours, spentHours: s.spentHours, pct: s.pct,
            activeWorkers: s.progress.activeWorkers,
            started: s.progress.hasRecords,
            finishText: s.fin.finishMin == null ? null : minToHhmm(s.fin.finishMin),
            baseFinishText: minToHhmm(s.fin.baseFinishMin),
            baseLunchMin: s.fin.baseLunchMin,
            baseLunchText: s.fin.baseLunchText,
            diffMin: s.fin.diffMin
        };
    } catch (e) { console.warn('[forecast] 오늘 진행 요약 실패:', e); return null; }
};

/** 대시보드 '오늘 업무 처리량' 카드의 업무별 진행 재료(js/lib/task-pace.js 가 계산한다).
 *  정시·점심 반영은 위 띠(getTodayProgressSummary)와 같은 projectFinish 결과를 그대로 쓴다.
 *  계획 물량은 오늘 얼려 둔 계획(스냅샷)이 있으면 그것('snap'), 없으면 지금 자동값('auto').
 *  반환: { planSrc, nowMin, startMin, baseFinishMin, skipLunch, available(오늘 가용 인원),
 *          tasks: { [업무명]: { planQty, uph, working, paused, spentHours, activeHours, started, ended } } } / 자료가 없으면 null
 *  activeHours = 지금 진행·정지 중인 기록이 쓴 인시(끝난 기록 몫은 입력된 처리량에 이미 들어 있다)
 *  업무명은 지금 이름(옛 이름 기록은 aliasTaskName 으로 합친다). */
export const getTodayTaskPaceInputs = () => {
    try {
        if (!(이력() || []).length) return null;      // 이력 전 — UPH 가 전부 0 으로 나와 '기준 속도 없음' 만 뜬다
        const s = computeTodayStatus();
        const cfg = State.appConfig;
        const rawSnap = getForecastSnapshotForDate(s.today);
        const snap = rawSnap ? aliasSnapshot(rawSnap, cfg) : null;
        const planSrc = snap ? 'snap' : 'auto';

        // 업무 기록을 지금 이름으로 합친다(computeDayProgress 는 기록의 이름 그대로 묶는다)
        const prog = {};
        // 제외 업무도 카드에는 예전처럼 보인다 — 전체 기록(progressAll)으로 모으고 excluded 로 표시한다
        s.progressAll.byTask.forEach((e, name) => {
            const k = aliasTaskName(name, cfg);
            const t = prog[k] || (prog[k] = { working: 0, paused: 0, done: 0, spentMin: 0 });
            t.working += e.working; t.paused += e.paused; t.done += e.done; t.spentMin += e.spentMin;
        });
        const activeMin = {};
        (s.기록들전체 || []).forEach(rec => {
            if (!rec || !rec.task || (rec.status !== 'ongoing' && rec.status !== 'paused')) return;
            const k = aliasTaskName(rec.task, cfg);
            activeMin[k] = (activeMin[k] || 0) + spentMinutesOf(rec, s.nowStr);
        });

        const keys = new Set([...SIM_TASKS.map(t => t.key), ...Object.keys(prog),
                              ...(snap && snap.tasks ? Object.keys(snap.tasks) : [])]);
        const tasks = {};
        const dk = tName(TASK.domestic);
        const live = snap ? liveDomesticToday() : null;   // 스냅숏 계획도 국내배송은 실제 연동 추정까지 올린다(auto 는 s.r 에 이미 반영)
        keys.forEach(k => {
            // 제외 업무는 계획량 0 — 설정 전에 확정된 옛 계획에 들어 있어도 카드 진행률·합계에 더하지 않는다(noPlan)
            let planQty = (s.excluded && s.excluded.has(k)) ? 0 : snap
                ? (Number(snap.tasks?.[k]) || 0)
                : (Number(s.r.taskTimes?.[k]?.qty) || 0);
            let liveNote = null;
            if (k === dk && !(s.excluded && s.excluded.has(k))) {
                if (snap && live) {
                    const x = liveRaise({ planQty, delivery: live.delivery, ratio: live.ratio });
                    if (x.raised) { liveNote = { ...live, from: planQty, to: x.qty }; planQty = x.qty; }
                } else if (!snap && s.liveDomestic) {
                    liveNote = s.liveDomestic;
                }
            }
            const p = prog[k];
            tasks[k] = {
                planQty,
                liveNote,   // 국내배송 실제 연동 추정으로 올렸으면 { delivery, ratio, from, to }
                uph: Number(s.taskUPH?.[k]) || 0,
                working: p ? p.working : 0,
                paused: p ? p.paused : 0,
                spentHours: p ? p.spentMin / 60 : 0,
                activeHours: (activeMin[k] || 0) / 60,
                started: !!p,
                ended: !!p && p.working === 0 && p.paused === 0,
                excluded: s.excluded.has(k)     // 업무 예상 계산 제외(계획 0 — 표시만)
            };
        });

        return {
            planSrc,
            nowMin: s.nowMin,
            startMin: s.progress.firstStartMin,
            baseFinishMin: s.fin.baseFinishMin,
            skipLunch: !!s.fin.skipLunch,
            available: Number(s.r.availableTotal) || 0,
            tasks
        };
    } catch (e) { console.warn('[forecast] 업무별 진행 재료 실패:', e); return null; }
};

/** 늦음/이름 상태에 따른 색 한 벌 */
const paceTone = (diffMin) => {
    if (diffMin == null) return { text: 'text-gray-500 dark:text-gray-400', bar: 'bg-gray-400', chip: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' };
    if (diffMin <= 0)   return { text: 'text-emerald-600 dark:text-emerald-400', bar: 'bg-emerald-500', chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' };
    if (diffMin <= 30)  return { text: 'text-amber-600 dark:text-amber-400', bar: 'bg-amber-500', chip: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' };
    return { text: 'text-rose-600 dark:text-rose-400', bar: 'bg-rose-500', chip: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' };
};

const STATUS_CHIP = {
    working: { cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300' },
    paused:  { cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
    ended:   { cls: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400' },
    todo:    { cls: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-300' }
};

const statusLabel = (row) => {
    if (row.excluded) return row.working > 0 ? `계산 제외 · ${row.working}명` : '계산 제외';
    if (row.extra) return row.working > 0 ? `계획 외 · ${row.working}명` : '계획 외';
    if (row.noBaseline) {
        if (row.working > 0) return `기준 없음 · ${row.working}명 진행 중`;
        if (row.paused > 0) return `기준 없음 · ${row.paused}명 정지`;
        if (row.done > 0) return '기준 없음 · 종료';
        return '기준 없음 · 미착수';
    }
    if (row.status === 'working') return `${row.working}명 진행 중`;
    if (row.status === 'paused')  return `${row.paused}명 정지`;
    if (row.status === 'ended')   return '종료';
    return '미착수';
};

const progressRowHtml = (row) => {
    // 계획 시간이 없는 줄(기준 없음)을 100%로 그리면 다 끝난 것처럼 보인다
    const pct = row.planHours > 0
        ? Math.min(100, Math.round(row.spentHours / row.planHours * 100))
        : (row.noBaseline ? 0 : (row.spentHours > 0 ? 100 : 0));
    const over = row.planHours > 0 && row.spentHours > row.planHours;
    const chip = STATUS_CHIP[row.status] || STATUS_CHIP.ended;
    const barColor = row.excluded ? 'bg-gray-300 dark:bg-gray-600'
                   : row.extra ? 'bg-violet-400'
                   : over ? 'bg-rose-500'
                   : row.status === 'working' ? 'bg-indigo-500'
                   : row.status === 'ended' ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-600';
    const planText = row.planHours > 0 ? fmtHM(row.planHours) : '—';
    const memberTip = row.members.length ? `\n지금: ${row.members.join(', ')}` : '';
    return `
        <div class="flex items-center gap-2 md:gap-3 px-3 py-2 border-b border-gray-100 dark:border-gray-700/60 last:border-b-0${row.excluded ? ' opacity-60' : ''}"
             title="${row.excluded ? '업무 예상 계산 제외 — 진행률·계획 합계에 넣지 않습니다 · ' : ''}계획 ${escapeHtml(planText)} · 소진 ${escapeHtml(fmtHM(row.spentHours))}${escapeHtml(memberTip)}">
            <span class="w-20 md:w-32 shrink-0 truncate text-sm font-bold text-gray-700 dark:text-gray-200">${escapeHtml(row.label)}</span>
            <div class="flex-1 min-w-0 h-2.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                <div class="h-full rounded-full ${escapeHtml(barColor)} transition-all" style="width:${escapeHtml(pct)}%"></div>
            </div>
            <span class="w-[96px] md:w-[112px] shrink-0 text-right text-[12px] font-bold tabular-nums ${over ? 'text-rose-600 dark:text-rose-400' : 'text-gray-600 dark:text-gray-300'}">
                ${escapeHtml(fmtHM(row.spentHours))} <span class="font-medium text-gray-400 dark:text-gray-500">/ ${escapeHtml(planText)}</span>
            </span>
            <span class="w-[72px] md:w-[92px] shrink-0 text-center text-[11px] font-bold rounded-md py-0.5 ${row.excluded ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400' : row.extra ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300' : chip.cls}">${escapeHtml(statusLabel(row))}</span>
        </div>`;
};

const bigStat = (label, value, sub, tone = '') => `
    <div class="flex-1 min-w-[150px] px-4 py-3">
        <div class="text-[11px] font-bold text-gray-500 dark:text-gray-400">${label}</div>
        <div class="mt-0.5 text-[26px] leading-tight font-extrabold tabular-nums ${tone || 'text-gray-900 dark:text-white'}">${value}</div>
        <div class="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">${sub}</div>
    </div>`;

const renderTodayProgress = () => {
    const host = document.getElementById('today-progress-body');
    if (!host) return;

    let s;
    try { s = computeTodayStatus(); }
    catch (e) {
        console.error('[forecast] 오늘 현황 계산 실패:', e);
        host.innerHTML = `<div class="rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 p-8 text-center text-gray-400 text-[12px]">현황을 계산하지 못했습니다.</div>`;
        return;
    }

    if (!s.progressAll.hasRecords) {
        host.innerHTML = `
            <section class="rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 bg-white/60 dark:bg-gray-800/30 p-10 text-center">
                <p class="text-sm font-bold text-gray-600 dark:text-gray-300">아직 시작된 업무가 없습니다</p>
                <p class="mt-1.5 text-[11px] text-gray-400 dark:text-gray-500">
                    오늘 계획은 <b class="text-gray-600 dark:text-gray-300">${escapeHtml(fmtHM(s.planHours))}</b> ·
                    필요 인원 <b class="text-gray-600 dark:text-gray-300">${escapeHtml(s.r.requiredFTE)}명</b> 입니다. ${correctionBadge(s.r, { withRaw: false })}
                    업무가 시작되면 여기에서 진행 상황을 볼 수 있습니다.
                </p>
            </section>`;
        return;
    }

    const tone = paceTone(s.fin.diffMin);
    const elapsedMin = s.progress.firstStartMin != null ? Math.max(0, s.nowMin - s.progress.firstStartMin) : 0;
    const barPct = Math.min(100, Math.max(0, s.pct));

    const diffText = s.fin.diffMin == null ? '—'
        : s.fin.diffMin === 0 ? '정시'
        : s.fin.diffMin > 0 ? `정시 +${fmtMin(s.fin.diffMin)}` : `정시 −${fmtMin(-s.fin.diffMin)}`;

    const finishText = s.fin.finishMin == null ? '—' : minToHhmm(s.fin.finishMin);

    host.innerHTML = `
      <div class="space-y-4">

        <!-- 큰 숫자 세 개 -->
        <section class="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm overflow-hidden">
            <div class="flex flex-wrap divide-x divide-gray-100 dark:divide-gray-700">
                ${bigStat('경과', fmtMin(elapsedMin),
                          s.progress.firstStartMin != null
                            ? `${minToHhmm(s.progress.firstStartMin)} 첫 업무 시작 · 지금 ${s.nowStr}`
                            : `지금 ${s.nowStr}`)}
                ${bigStat('계획 대비 소진', `${s.pct}%`,
                          `${fmtHM(s.spentHours)} / ${fmtHM(s.planHours)} 인시${s.r.correction?.applied ? ' · 보정 적용' : ''}`)}
                ${bigStat('종료 예상', finishText,
                          s.fin.rate > 0
                            ? `기준 ${minToHhmm(s.fin.baseFinishMin)} · ${s.fin.usedFallback ? '가용' : '현재'} ${s.fin.rate}명 기준`
                            : '투입 인원이 없어 계산할 수 없습니다',
                          tone.text)}
                <div class="flex-1 min-w-[150px] px-4 py-3">
                    <div class="text-[11px] font-bold text-gray-500 dark:text-gray-400">지금 투입</div>
                    <div class="mt-0.5 text-[26px] leading-tight font-extrabold tabular-nums text-gray-900 dark:text-white">${escapeHtml(s.progress.activeWorkers)}<span class="text-sm font-bold text-gray-400 ml-0.5">명</span></div>
                    <div class="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">남은 계획 ${escapeHtml(fmtHM(s.fin.remainHours))}</div>
                </div>
            </div>
            <div class="px-4 pb-3">
                <div class="h-2 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                    <div class="h-full rounded-full ${escapeHtml(tone.bar)} transition-all" style="width:${escapeHtml(barPct)}%"></div>
                </div>
                <div class="mt-1.5 flex items-center justify-between text-[11px]">
                    <span class="text-gray-400 dark:text-gray-500">
                        ${s.linked ? '계획 화면에 넣은 값 기준' : '자동값 기준'} ·
                        시간(인시)만 비교합니다 — 물량은 마감 후 <b class="font-bold">정확도</b>에서
                    </span>
                    <span class="font-extrabold ${escapeHtml(tone.text)}">${escapeHtml(diffText)}</span>
                </div>
            </div>
        </section>

        <!-- 업무별 -->
        <section class="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm overflow-hidden">
            <header class="flex items-baseline gap-2 px-3.5 py-2.5 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700">
                <h4 class="text-[12px] font-extrabold text-gray-700 dark:text-gray-200">업무별 진행</h4>
                <span class="text-[11px] text-gray-400 dark:text-gray-500">소진 시간 / 계획 시간 · 진행 중인 것부터</span>
                <span class="ml-auto text-[11px] text-gray-400 dark:text-gray-500 tabular-nums">${s.rows.length}개</span>
            </header>
            ${s.rows.length ? s.rows.map(progressRowHtml).join('')
                            : '<p class="px-3.5 py-6 text-center text-[11px] text-gray-400">표시할 업무가 없습니다.</p>'}
        </section>

        <p class="text-[11px] text-gray-400 dark:text-gray-500 leading-relaxed px-1">
            · <b>소진 시간</b>은 업무 기록의 실제 투입 시간입니다(쉰 시간 제외, 진행 중인 업무는 지금까지).<br>
            · <b>종료 예상</b>은 남은 계획 시간을 지금 붙어 있는 인원으로 나눈 값입니다.
              기준 시각은 첫 업무 시작 + ${escapeHtml(s.r.dailyHours)}시간${escapeHtml(s.r.excludeMinutes > 0 ? ` + 제외 ${fmtMin(s.r.excludeMinutes)}` : '')}${escapeHtml(s.fin.baseLunchMin > 0 ? ` + 점심 ${fmtMin(s.fin.baseLunchMin)}(${s.fin.baseLunchText})` : '')} 입니다.${escapeHtml(s.fin.baseLunchMin > 0 ? '' : (s.r.weekend ? ' 주말은 점심 자동정지가 없어 점심을 더하지 않습니다.' : (s.fin.skipLunch ? '' : ' 오늘은 점심 자동정지 기록이 없어 점심을 더하지 않았습니다.')))}<br>
            · <b class="text-violet-500">계획 외</b>는 계획에 없었는데 실제로 진행한 업무입니다.<br>
            · <b>기준 없음</b>은 물량은 잡혔지만 처리 속도 기준이 아직 없어 계획 시간을 못 낸 업무입니다(진행률 계산에서 빠집니다).
        </p>
      </div>`;
};

// ───────────────────────────────────────────────────────────
// 🤖 자동 계획 스냅샷
//
//  왜 필요한가
//    정확도는 '📌 계획 확정'을 누른 날만 비교된다. 그런데 계획이 어긋나는 날은 아침부터
//    바쁜 날이고, 바쁜 날에는 아무도 버튼을 누르지 않는다. 그래서 남은 표본이 '잘 맞은 날'로
//    치우친다 — 실측: 2026-09-18~27 열흘이 통째로 비어 있었다.
//    표본을 늘리는 게 아니라 **고르게** 만드는 것이 목적이다.
//
//  왜 readSimInputs 를 쓰지 않는가
//    그 함수는 계획 화면의 입력칸(DOM)을 읽는다. 게다가 '입력칸이 없는 업무는 건너뛴다' 라서,
//    DOM 이 없으면 에러도 없이 빈 계획(총 0시간)이 저장된다. 대상일이 내일로 바뀌어 있으면
//    내일 값이 오늘 스냅샷으로 얼려지기까지 한다. → computeAutoInputsForDate(DOM 미의존)를 쓴다.
//
//  왜 ignoreActual 인가
//    자동값은 '오늘 실측'을 1순위로 쓴다(autoValueFor). 그대로 찍으면 계획 = 실적이 되어
//    정확도가 늘 100%로 나온다. 측정을 고치려는 작업이 측정을 망치는 셈이라 반드시 끈다.
// ───────────────────────────────────────────────────────────
const AUTO_SNAPSHOT_CUTOFF_MIN = 13 * 60;   // 13:00 — 이보다 늦은 첫 접속이면 찍지 않는다
// 하한도 필요하다. 공용 PC 대시보드를 켠 채 퇴근하면 60초 타이머가 자정을 넘기며 돌아,
// 그날 휴무자도 예정물량도 전혀 반영되지 않은 값이 '아침 예상치'로 굳어 버린다.
const AUTO_SNAPSHOT_EARLIEST_MIN = 6 * 60;  // 06:00
// 입고일정 캐시는 '오늘 갱신분'만 인정한다(isIncomingCacheFreshToday).
// 어제 캐시로 얼리면 오늘 아침 시트에서 빠진 선적이 그대로 계획에 들어간다.
let autoSnapInFlight = false;
let autoSnapDoneDate = null;
let autoSnapForcedFetchDate = null;   // 예정물량 강제 갱신은 하루 1회
let autoSnapNextTryAt = 0;            // 재시도 쿨다운(실패한 날 60초마다 서버를 때리지 않게)
const AUTO_SNAPSHOT_RETRY_MS = 10 * 60 * 1000;
let 입고경고_날짜 = null;
let 미발경고_날짜 = null;
let 미발실패_횟수 = 0;
let 전송경고_날짜 = null;
let 전송실패_횟수 = 0;
let 표시경고_날짜 = null;     // 전날 피킹 표시(shipPickMarks) — 전송값과 같은 방식으로 3번까지 미룬다
let 표시실패_횟수 = 0;

const 자동스냅_키 = (d) => `forecastAutoSnap:${d}`;
const 자동스냅_했나 = (d) => {
    if (autoSnapDoneDate === d) return true;
    try { return localStorage.getItem(자동스냅_키(d)) === '1'; } catch (_) { return false; }
};
const 자동스냅_표시 = (d) => {
    autoSnapDoneDate = d;
    try {
        // 어제까지의 표시는 지운다 — 하루에 하나씩 영원히 쌓이지 않게
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && k.startsWith('forecastAutoSnap:') && k !== 자동스냅_키(d)) localStorage.removeItem(k);
        }
        localStorage.setItem(자동스냅_키(d), '1');
    } catch (_) {}
};

// 📐 보정 계획 2단계(2주 비교) — 스냅샷을 얼릴 때 보정 계획(js/lib/forecast-correct.js correctPlan)을
//    같은 스냅샷의 corrected 칸에 같이 얼린다. 2026-11-05 부터 화면 계획·필요 인원·슬랙 알림은 simulateDayPlan 으로
//    같은 보정을 그 자리에서 계산해 쓰지만(얼린 corrected 를 읽지는 않는다), 스냅샷 기본 칸은 계속 보정 전이다. 계산이 실패해도 기본 스냅샷은 그대로 얼린다(corrected = null, correctedNotes 에 이유).
//    corrected·correctedNotes 는 늘 칸으로 쓴다 — 저장이 merge 라 빼면 다시 확정해도 옛 보정값이 남는다.
const CORRECT_SNAP_LOOKBACK_DAYS = 70;   // 지난 스냅샷을 읽는 범위(대상일 기준 며칠 전 ~ 전날) — 계산 창 40근무일(약 56일)을 덮는다

/** 보정 계획에 쓸 지난 스냅샷 — { snapshots } 또는 못 읽었으면 { snapFetchFailed: true }. 던지지 않는다. */
const fetchCorrectSnapCtx = async (dateStr) => {
    try {
        const range = correctSnapRange(dateStr, CORRECT_SNAP_LOOKBACK_DAYS);
        if (!range) return { snapFetchFailed: true };
        const snapshots = await fetchForecastSnapshots(range.from, range.to, { strict: true });
        return { snapshots: snapshots || {} };
    } catch (e) {
        console.warn('[보정 계획] 지난 스냅샷을 못 읽어 보정 계획 없이 얼립니다:', e);
        return { snapFetchFailed: true };
    }
};

/** 업무별 자동값 출처(물량을 자료로 정했는지 — 보정이 속도 몫만 볼지 정한다). autoValueFor 를 그대로 부른다. */
/** 시간형 빈도 '안 하는 날'이고 칸도 0분인 업무 — 보정이 확률만큼 시간을 다시 붙이지 않게(수량형 NO_EXTRA_WHEN_ZERO 'cadence-off' 와 같은 규칙) */
const timeNoExtraKeysOf = (dateStr, inputs) => {
    const tt = inputs?.timeTasks || {};
    const data = 이력();
    return activeTimeTasks()
        .filter(t => !((Number(tt[t.key]?.minutes) || 0) > 0 && (Number(tt[t.key]?.workers) || 0) > 0))
        .filter(t => { try { return autoTimeValueFor(dateStr, t, data)?.source === 'cadence-off'; } catch (e) { return false; } })
        .map(t => t.key);
};

const sourcesOf = (dateStr, data) => {
    const out = {};
    SIM_TASKS.forEach(t => { out[t.key] = autoValueFor(dateStr, t, data)?.source ?? null; });
    return out;
};

/** 진행 여부를 판정하지 않을 업무 — 규칙은 js/lib/forecast-correct-apply.js presenceSureKeys */
const sureKeysOf = (dateStr, data) => presenceSureKeys({
    simTasks: SIM_TASKS,
    timeTasks: activeTimeTasks(),
    holiday: isHolidayDate(dateStr),
    depsOf: timeTaskDeps,
    isLocRec: (key) => isT(key, LOCREC_TASK),
    probOf: (key) => cadenceValueFor(data, key, dateStr)?.prob,
    isPlannedTime: (t) => autoTimeValueFor(dateStr, t, data)?.source === 'planned-time'
});

/** 스냅샷에 corrected·correctedNotes·sources 를 붙인다. 무슨 일이 있어도 던지지 않는다.
 *  correctionOn(2026-11-05) = 얼릴 때 화면 계획에 보정이 켜져 있었나 — 저장이 merge 라 늘 칸으로 쓴다.
 *  진행 여부(corrected.byTask 의 state)는 표시 스위치와 무관하게 얼린다.
 *  기본 칸(tasks·totalHours·requiredFTE …)은 여전히 보정 전 계획이다(buildAutoForecastSnapshot·buildForecastSnapshot). */
const attachCorrected = (snapshot, dateStr, correctCtx, getSources, getSureKeys) => {
    if (!snapshot) return snapshot;
    const correctionOn = isForecastCorrectionOn();
    try {
        return { ...withCorrected(snapshot, {
            target: dateStr,
            today: getTodayDateString(),             // 내일 이후를 확정해도 오늘의 덜 찬 실적은 안 쓴다
            history: 이력(),                         // 지금 이름(제외 업무는 lib 가 뺀다)
            snapshots: correctCtx?.snapshots || {},
            snapFetchFailed: !!correctCtx?.snapFetchFailed,
            cfg: State.appConfig,
            excluded: forecastExcludedTasks(),
            getSources,
            getSureKeys,
            onError: (e) => console.warn('[보정 계획] 계산 실패 — 기본 계획만 얼립니다:', e)
        }), correctionOn };
    } catch (e) {
        console.warn('[보정 계획] 계산 실패 — 기본 계획만 얼립니다:', e);
        return { ...snapshot, corrected: null, correctedNotes: [NOTE_CALC_FAILED], sources: null, correctionOn };
    }
};

const DOMESTIC_PART_SOURCES = new Set(['ai', 'ai-mibal', 'ai-carry']);
/** 국내배송 예상의 AI 몫·미발 몫 — 스냅샷 국내배송 값이 parts.ai + parts.mibal 과 같을 때만
 *  { ai, mibal, source('ai'|'ai-mibal'|'ai-carry'), carryFactor(연휴 밀림 배수, 없으면 1) }, 아니면 null.
 *  계획값과 같은 자료(오늘 실적을 비운 기록)로 autoValueFor 를 한 번 더 부른다. 던지지 않는다(실패면 null).
 *  주말 주문 배율 보정 비교 기록(앱\주말보정기록)이 읽는다 — 화면·슬랙은 이 칸을 쓰지 않는다(2026-12-07). */
const domesticPartsOf = (dateStr, tasks) => {
    try {
        const t = SIM_TASKS.find(x => isT(x.key, TASK.domestic));
        if (!t) return null;
        const p = 오늘실적_없이(() => autoValueFor(dateStr, t, 이력()))?.parts;
        const v = Number(tasks?.[t.key]);
        const ai = Number(p?.ai), mibal = Number(p?.mibal);
        if (!p || !Number.isFinite(v) || !Number.isFinite(ai) || !Number.isFinite(mibal) || ai + mibal !== v) return null;
        const cf = Number(p.carryFactor);
        return { ai, mibal,
                 source: DOMESTIC_PART_SOURCES.has(p.source) ? p.source : null,
                 carryFactor: Number.isFinite(cf) && cf > 0 ? Math.round(cf * 10000) / 10000 : 1 };
    } catch (e) {
        return null;
    }
};

/** 자동 스냅샷용 계획값 — DOM 을 보지 않고, 오늘 실측도 계획으로 쓰지 않는다. */
const buildAutoForecastSnapshot = (dateStr) => {
    const inputs = computeAutoInputsForDate(dateStr, 0, { ignoreActual: true });

    // 쓰레기 스냅샷 방지 — 계획이 통째로 비었으면 찍지 않는다(되돌릴 수 없다)
    const qty합 = Object.values(inputs.tasks || {}).reduce((a, v) => a + (Number(v) || 0), 0);
    const time합 = Object.values(inputs.timeTasks || {})
        .reduce((a, v) => a + (Number(v?.minutes) || 0), 0);
    if (qty합 <= 0 && time합 <= 0) return null;

    const taskUPH = computeTaskUPHs(이력());
    const r = simulateOneDay(dateStr, inputs, taskUPH, State.appConfig);
    if (!(r.totalHours > 0)) return null;

    // 그날 기준 UPH도 함께 얼린다 — 수동 확정(buildForecastSnapshot)과 같은 스키마여야
    // 정확도 화면이 두 종류를 구분 없이 읽을 수 있다.
    const uph = {};
    SIM_TASKS.forEach(t => { if (taskUPH[t.key] > 0) uph[t.key] = Number(taskUPH[t.key].toFixed(2)); });

    return {
        tasks: inputs.tasks, timeTasks: inputs.timeTasks, uph,
        staffFulltime: inputs.staffFulltime, staffPart: inputs.staffPart,
        excludeMinutes: inputs.excludeMinutes,
        adminWorkers: inputs.staffInfo?.adminWorkers ?? 0,   // 가용에서 뺀 관리자 개별업무 인원
        availableTotal: r.availableTotal, requiredFTE: r.requiredFTE,
        totalHours: Number(r.totalHours.toFixed(3)),
        qtyHours: Number(r.qtyHours.toFixed(3)),
        timeHours: Number(r.timeHours.toFixed(3)),
        elapsedHours: Number(r.elapsedHours.toFixed(3)),
        dailyHours: r.dailyHours,
        // 늘 칸으로 쓴다(null 이어도) — 저장이 merge 라 빼면 옛 값이 남는다
        domesticParts: domesticPartsOf(dateStr, inputs.tasks),
        auto: true,
        autoAt: nowTimeString()
    };
};

/** 오늘 계획 스냅샷이 없으면 조용히 하나 찍는다.
 *  절대 throw 하지 않고, 토스트도 띄우지 않는다(메인 화면 렌더 중에 돈다).
 *  가드 하나라도 걸리면 **찍지 않는다** — 잘못 얼린 스냅샷은 그날이 지나면 되돌릴 수 없다. */
const REFILL_WAIT_UNTIL_MIN = 8 * 60 + 40;   // 08:40 — 채우기 지시서를 기다리는 한계(정기 08:20)
let 지시서대기_날짜 = '';
/** 오늘 채우기 지시서를 기다려야 하나 — 지시서를 만드는 날인데 아직 그날 기록이 없으면 true.
 *  refillLatest 를 못 읽었으면(null) 만드는 날인지 모르니 기다린다(08:40 한계). */
const refillPendingToday = (today) => {
    if (!refillDays) return true;
    const key = String(today).replace(/-/g, '');
    const e = refillDays[key];
    // fail 이어도 한계(08:40)까지는 기다린다 — 그 사이 다시 만들기로 지시서가 나올 수 있다
    if (e && (e.status === 'ok' || e.status === 'rest')) return false;
    try { return runDay(key, refillSchedule, getHolidayName).run; } catch (err) { return false; }
};

const ensureTodayForecastSnapshot = async () => {
    if (autoSnapInFlight) return;
    const today = getTodayDateString();
    if (자동스냅_했나(today)) return;
    if (Date.now() < autoSnapNextTryAt) return;      // 방금 제대로 시도해 실패했다 — 10분 뒤에 다시

    autoSnapInFlight = true;
    try {
        // ① 로그인 — appState.currentUser 는 설정·휴무일정까지 준비됐다는 신호다
        if (!State.auth?.currentUser || !State.appState?.currentUser) return;
        // ② 계산 재료 — 없으면 가용인원 0 · UPH 0 이 얼려진다
        if (!(이력() || []).length) return;
        if (!Object.keys(State.appConfig || {}).length) return;
        // ③ 주말·공휴일은 비교 대상이 아니다
        if (isOffDay(today)) { 자동스냅_표시(today); return; }
        // ④ 시각 — 너무 늦으면 '아침의 예상치'가 아니고, 너무 이르면(자정 등) 아무것도 안 차 있다
        const 지금분 = hhmmToMin(nowTimeString());
        if (지금분 >= AUTO_SNAPSHOT_CUTOFF_MIN) { 자동스냅_표시(today); return; }
        if (지금분 < AUTO_SNAPSHOT_EARLIEST_MIN) return;      // 재시도 — 아침에 다시 걸린다
        // ⑤ 입고일정 캐시 — 중국제작·샘플검수·상.하차 하차분이 전부 여기서 나온다.
        //    비었거나 오래된 캐시로 찍으면 입고 300박스가 예정된 날이 0 으로 얼려지고
        //    되돌릴 수 없다. 표시하지 않고 return 해서 캐시가 채워진 뒤 다시 시도한다.
        if (!isIncomingCacheFreshToday()) {
            // 시트 열 이름이 바뀌면 캐시가 영원히 갱신되지 않아, 이 기능이 아무 흔적 없이 멈춘다.
            // 하루 한 번은 콘솔에 남겨 둔다.
            if (입고경고_날짜 !== today) {
                입고경고_날짜 = today;
                console.warn('[자동 계획] 입고일정 캐시가 오늘 갱신되지 않아 계획을 얼리지 않았습니다.'
                    + ' 대시보드 입고일정이 정상인지 확인하세요.');
            }
            return;
        }
        // ⑤-b 미발 이력 — 못 읽은 채로 찍으면 입고일(쉬는 날에서 넘어온 날 포함) 국내배송이 미발만큼
        //      적게 얼려진다. 오늘이 그런 날인지는 이력을 읽어야 알 수 있으므로, 읽기 실패면 10분 뒤 다시 본다.
        //      단 계속 실패하면 3번(약 30분)까지만 미루고 미발 없이 찍는다 — 하루 종일 스냅샷이 없는 것보다 낫다.
        if (!(await ensureMibalHistory())) {
            if (미발경고_날짜 !== today) { 미발경고_날짜 = today; 미발실패_횟수 = 0; }
            미발실패_횟수 += 1;
            if (미발실패_횟수 <= 3) {
                autoSnapNextTryAt = Date.now() + 10 * 60 * 1000;
                if (미발실패_횟수 === 1) console.warn('[자동 계획] 미발 이력을 읽지 못해 계획 얼리기를 미룹니다(10분 뒤 다시).');
                return;
            }
            if (미발실패_횟수 === 4) console.warn('[자동 계획] 미발 이력을 계속 못 읽어 미발 없이 계획을 얼립니다.');
        }
        // ⑤-c 직진·에이블리 전송값 — 위에서 미발과 같이 읽는다. 못 읽은 채로 찍으면 전 근무일에 보낸 출고 수량 대신
        //      빈도형 추정이 얼려진다. 미발과 같은 방식으로 3번(약 30분)까지만 미루고, 그 뒤엔 전송값 없이 찍는다.
        if (!isTransmitFresh()) {
            if (전송경고_날짜 !== today) { 전송경고_날짜 = today; 전송실패_횟수 = 0; }
            전송실패_횟수 += 1;
            if (전송실패_횟수 <= 3) {
                autoSnapNextTryAt = Date.now() + 10 * 60 * 1000;
                if (전송실패_횟수 === 1) console.warn('[자동 계획] 직진·에이블리 전송값을 읽지 못해 계획 얼리기를 미룹니다(10분 뒤 다시).');
                return;
            }
            if (전송실패_횟수 === 4) console.warn('[자동 계획] 직진·에이블리 전송값을 계속 못 읽어 전송값 없이 계획을 얼립니다.');
        }
        // ⑤-c2 전날 피킹 표시 — 못 읽은 채로 찍으면 피킹까지 끝난 물량이 그대로 얼려진다. 같은 방식으로 3번까지 미루고 그 뒤엔 표시 없이.
        //       (문서가 없으면 읽기 성공 — 표시 없음)
        if (!isPickMarksFresh()) {
            if (표시경고_날짜 !== today) { 표시경고_날짜 = today; 표시실패_횟수 = 0; }
            표시실패_횟수 += 1;
            if (표시실패_횟수 <= 3) {
                autoSnapNextTryAt = Date.now() + 10 * 60 * 1000;
                if (표시실패_횟수 === 1) console.warn('[자동 계획] 전날 피킹 표시를 읽지 못해 계획 얼리기를 미룹니다(10분 뒤 다시).');
                return;
            }
            if (표시실패_횟수 === 4) console.warn('[자동 계획] 전날 피킹 표시를 계속 못 읽어 표시 없이 계획을 얼립니다.');
        }
        // ⑤-d 채우기 지시서(08:20 무렵) — 그 전에 얼리면 채우기가 빈도 추정으로 얼려져,
        //      접속 시각에 따라 비교 기준이 갈린다(2026-10-21 사용자 결정: 지시서가 나온 뒤에 얼린다).
        //      지시서를 만드는 날이면 그날 기록(성공·휴일)이 생길 때까지 미룬다. 08:40 까지 없으면 지시서 없이 얼린다(2026-10-21 사용자 결정).
        //      미발 읽기와 같이 10분마다 다시 읽으므로 지시서가 나오고 10분 안에 얼려진다.
        if (지금분 < REFILL_WAIT_UNTIL_MIN && refillPendingToday(today)) {
            if (지시서대기_날짜 !== today) {
                지시서대기_날짜 = today;
                console.info('[자동 계획] 오늘 채우기 지시서가 아직 없어 계획 얼리기를 미룹니다(나오면 자동으로, 늦어도 08:40).');
            }
            return;
        }
        // ⑥ 업무 목록 — 빼면 시간형 업무가 통째로 빠진 스냅샷이 남는다
        ensureSimLists();
        // ⑦ 예정 물량 — 그날 **처음 한 번은 서버에서 강제로** 다시 읽는다.
        //    10분 TTL 캐시를 그대로 쓰면, 다른 PC 가 아침에 넣은 예정 물량을 못 보고
        //    자동 추정값으로 얼려 버린다. 단 강제 갱신을 매번 하면, 스냅샷이 안 찍히는 날
        //    (계획이 통째로 0 인 날 등) 60초마다 서버를 때린다 — 그래서 하루 1회로 묶는다.
        //    길이 0 은 정상이다(아무도 예정물량을 안 넣은 날) — 실패로 보면 정작
        //    자동 스냅샷이 가장 필요한 날에 기능이 안 켜진다.
        // 여기서부터가 비용이 드는 구간이다. 이 지점을 넘었다면 '제대로 시도했다'로 보고
        // 실패해도 10분은 쉰다 — 위의 준비 가드(①~⑤)에 걸려 되돌아가는 것은 쿨다운 대상이 아니다
        // (초기 로딩 중에는 0·1.5·4초 렌더가 연달아 걸리는데, 그걸 10분씩 미루면 안 된다).
        autoSnapNextTryAt = Date.now() + AUTO_SNAPSHOT_RETRY_MS;
        const 강제 = autoSnapForcedFetchDate !== today;
        autoSnapForcedFetchDate = today;
        await fetchPlannedData(강제);
        // ⑧ 수동 확정 보존 (서버 재확인은 저장 함수가 한 번 더 한다)
        if (getForecastSnapshotForDate(today)) { 자동스냅_표시(today); return; }
        // ⑨ 전체 이력 — 대시보드 띠는 최근 100일만 받는다(fetchDashboardHistoryData). '최근 7회 평균'(computeLast7Avg)은
        //    기간 제한이 없어 드문 업무가 100일 기준으로 얼려질 수 있으므로, 찍기 직전에만 12개월을 보장한다.
        //    못 받으면 이번엔 찍지 않는다(위 쿨다운 뒤 다시). 받았으면 이력 서명·업무 목록을 새 이력으로 다시 맞춘다.
        if (!hasHistoryLoaded()) {
            await fetchAllHistoryData();
            if (historyLoadFailed() || !hasHistoryLoaded()) return;
            ensureSimLists();
        }

        const base = buildAutoForecastSnapshot(today);
        if (!base) return;
        // 보정 계획(비교용) — 찍을 스냅샷이 있을 때만 지난 스냅샷을 읽는다. 못 읽어도 기본 스냅샷은 그대로 얼린다.
        // 출처는 계획값과 같은 자료(오늘 실적을 비운 기록)로 구한다
        const correctCtx = await fetchCorrectSnapCtx(today);
        const snapshot = attachCorrected(base, today, correctCtx, () => 오늘실적_없이(() => sourcesOf(today, 이력())),
                                         () => 오늘실적_없이(() => sureKeysOf(today, 이력())));

        const res = await saveForecastSnapshotIfAbsent(today, snapshot);
        forgetTodayStatus();
        // already-exists = 다른 사람·탭이 먼저 찍었다. 성공과 똑같이 '끝난 일'이다.
        if (res?.ok || res?.reason === 'already-exists') {
            자동스냅_표시(today);
            accuracySnapshots = null;      // 정확도 화면을 열 때 다시 읽는다
            bumpCorrectGen();                      // 보정 사본을 읽는 중이었다면 그 결과는 버린다(세대 번호)
        }
    } catch (e) {
        console.warn('ensureTodayForecastSnapshot 건너뜀:', e);
    } finally {
        autoSnapInFlight = false;
    }
};

export { ensureTodayForecastSnapshot };

// ── 화면 전환 (오늘 현황 / 계획 / 정확도) ────────────────────────
const FORECAST_VIEWS = {
    today:    { sub: '지금까지 쓴 시간을 계획과 맞춰 봅니다' },
    plan:     { sub: '작업량 대비 필요·가용 인원을 예측합니다' },
    accuracy: { sub: '마감 후 계획과 실제가 얼마나 달랐는지 봅니다' }
};
let forecastView = 'plan';
let todayTimer = null;

const paintViewButtons = () => {
    document.querySelectorAll('.forecast-view-btn').forEach(b => {
        const on = b.dataset.fview === forecastView;
        b.className = `forecast-view-btn px-3 py-1.5 transition ${b.dataset.fview !== 'today' ? 'border-l border-gray-300 dark:border-gray-600 ' : ''}`
            + (on ? 'bg-indigo-600 text-white' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700');
    });
    const sub = document.getElementById('forecast-view-sub');
    if (sub) sub.textContent = FORECAST_VIEWS[forecastView]?.sub || '';
};

const setForecastView = (v) => {
    if (!FORECAST_VIEWS[v]) v = 'plan';
    forecastView = v;
    saveView({ fview: v });   // 데이터 관리 주소 해시(#…&fview=)·새로고침 복원용(js/view-state.js, 1c)
    ['today', 'plan', 'accuracy'].forEach(k => {
        document.getElementById(`forecast-view-${k}`)?.classList.toggle('hidden', k !== v);
    });
    paintViewButtons();

    // 다른 화면에 있는 동안 업무 목록이 바뀌었으면 입력칸부터 다시 그린다
    if (v === 'plan' && simInputsStale) {
        simInputsStale = false;
        renderSimTaskInputs();
        autoFillSimInputs(document.getElementById('sim-target-date')?.value);
        simOverride = null;
        renderForecastSummary();
        runSimulation({ silent: true });
    }

    clearInterval(todayTimer); todayTimer = null;
    if (v === 'today') {
        // 아직 오늘 계획이 얼려져 있지 않으면 조용히 하나 찍는다(렌더를 막지 않는다)
        void ensureTodayForecastSnapshot();
        renderTodayProgress();
        // 진행 중인 업무는 시간이 계속 흐르므로 1분마다 다시 그린다
        todayTimer = setInterval(() => {
            if (forecastView !== 'today' || !document.getElementById('today-progress-body')) {
                clearInterval(todayTimer); todayTimer = null; return;
            }
            renderTodayProgress();
        }, 60000);
    } else if (v === 'accuracy') {
        renderAccuracyView();
    }
};

/** 탭을 열 때 어느 화면을 보여줄지 — 진행 중인 업무가 있으면 '오늘 현황' */
const pickInitialForecastView = () => {
    const live = todayWorkRecords();
    const busy = live.some(r => r && (r.status === 'ongoing' || r.status === 'paused'));
    return busy ? 'today' : 'plan';
};

// 정확도 화면 — 아래 '정확도' 절에서 실제 구현으로 바뀐다.
let renderAccuracyView = () => {};

// ═══════════════════════════════════════════════════════════
// 🎯 정확도 — 아침에 확정한 계획과 실제가 얼마나 달랐는지.
//    계획은 자동값이 매일 바뀌므로 '확정 스냅샷'이 있는 날만 비교한다.
// ═══════════════════════════════════════════════════════════

/** 지금 계획 화면의 값 그대로를 스냅샷으로 만든다(확정 버튼용) */
const buildForecastSnapshot = (dateStr) => {
    const { tasks, timeTasks, staffFulltime, staffPart, excludeMinutes, adminWorkers } = readSimInputs();
    const taskUPH = computeTaskUPHs(이력());
    const staffInfo = computeAvailableStaff(dateStr, State.appConfig, State.persistentLeaveSchedule, 이력(),
        { adminWorkers });
    const inputs = {
        tasks, timeTasks, staffFulltime, staffPart, excludeMinutes,
        staffInfo: { ...staffInfo, available: Math.round(staffFulltime + staffPart) }
    };
    const r = simulateOneDay(dateStr, inputs, taskUPH, State.appConfig);

    // 그날 기준 UPH도 함께 얼린다 — 나중에 UPH가 바뀌면 시간 비교를 재현할 수 없다
    const uph = {};
    SIM_TASKS.forEach(t => { if (taskUPH[t.key] > 0) uph[t.key] = Number(taskUPH[t.key].toFixed(2)); });

    return {
        tasks, timeTasks, uph,
        staffFulltime, staffPart, excludeMinutes,
        adminWorkers: staffInfo.adminWorkers,   // 가용에서 뺀 관리자 개별업무 인원
        availableTotal: r.availableTotal, requiredFTE: r.requiredFTE,
        totalHours: Number(r.totalHours.toFixed(3)),
        qtyHours: Number(r.qtyHours.toFixed(3)),
        timeHours: Number(r.timeHours.toFixed(3)),
        elapsedHours: Number(r.elapsedHours.toFixed(3)),
        dailyHours: r.dailyHours,
        // ⚠️ 반드시 명시한다. 저장이 merge 라, 자동으로 먼저 찍힌 날에 사람이 '다시 확정' 해도
        //    예전 auto:true·autoAt 이 그대로 남아 정확도 화면이 🤖 자동으로 거짓 표시했다
        //    (에뮬레이터에서 실제로 재현했다 — 수동 확정인데 auto:true 였다).
        auto: false,
        autoAt: null,
        // 수동 확정은 화면 값이라 AI·미발 몫을 모른다 — null 로 명시(merge 라 빼면 자동 스냅샷의 옛 domesticParts 가 남는다)
        domesticParts: null
    };
};

let accuracyDays = 14;          // 되돌아볼 근무일 수
let accuracySnapshots = null;   // { 날짜: 스냅샷 }
let accuracyLoading = false;

/** 마감된 날(어제까지) 중 근무 기록이 있는 최근 N일 */
const recentClosedDays = (n) => {
    const today = getTodayDateString();
    return (이력() || [])
        .filter(d => d && typeof d.id === 'string' && d.id < today)
        .filter(d => (d.workRecords || []).length > 0)
        .sort((a, b) => b.id.localeCompare(a.id))
        .slice(0, n)
        .sort((a, b) => a.id.localeCompare(b.id));
};

/** 하루치 계획 대비 실제.
 *  시간 쪽 수식은 forecast-accuracy.js(순수·테스트됨)에 있다 — 여기서는 화면에 필요한
 *  물량 비교·인원·스냅샷 정보만 덧붙인다. 기존 필드(planHours·hourErr…)는 그대로 유지한다. */
const accuracyRowOf = (day, snap) => {
    const spentMin = (day.workRecords || []).reduce((sum, r) => {
        const d = Number(r?.duration);
        return sum + (Number.isFinite(d) && d > 0 ? d : 0);
    }, 0);
    const members = new Set((day.workRecords || []).map(r => r?.member).filter(Boolean));

    const t = decomposeAccuracy(snap, day);

    const qty = {};
    Object.entries(snap.tasks || {}).forEach(([k, v]) => {
        qty[k] = { plan: Math.round(Number(v) || 0), actual: Math.round(Number(day.taskQuantities?.[k]) || 0) };
    });
    // 계획엔 없었는데 실제로 물량이 잡힌 업무도 담는다
    Object.entries(day.taskQuantities || {}).forEach(([k, v]) => {
        if (qty[k]) return;
        if (!SIM_TASKS.some(t => t.key === k)) return;      // 시뮬레이션이 다루는 업무만
        qty[k] = { plan: 0, actual: Math.round(Number(v) || 0) };
    });

    return {
        ...t,
        date: day.id,
        planFTE: Number(snap.requiredFTE) || 0,
        actualMembers: members.size,
        qty, snapAt: snap.at || null, snapAutoAt: snap.autoAt || null, spentMin
    };
};

const pctText = (v) => v == null ? '—' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
const errTone = (v) => {
    if (v == null) return 'text-gray-400';
    const a = Math.abs(v);
    if (a <= 0.1) return 'text-emerald-600 dark:text-emerald-400';
    if (a <= 0.25) return 'text-amber-600 dark:text-amber-400';
    return 'text-rose-600 dark:text-rose-400';
};

const renderAccuracyBody = () => {
    const host = document.getElementById('forecast-accuracy-body');
    if (!host) return;
    // 이 화면만 따로 열면 업무 목록이 옛 상태라, 확정 스냅샷에 있던 업무가 통째로 빠진다
    try { ensureSimLists(); } catch (e) {}

    const head = (note) => `
        <div class="flex flex-wrap items-center gap-2 mb-3">
            <h4 class="text-sm font-extrabold text-gray-800 dark:text-gray-100">정확도</h4>
            <span class="text-[11px] text-gray-400 dark:text-gray-500">${escapeHtml(note)}</span>
            <div class="ml-auto flex items-center gap-1.5">
                <label class="text-[11px] font-bold text-gray-500 dark:text-gray-400">기간</label>
                <select id="accuracy-days" class="text-xs px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 dark:text-white font-medium">
                    <option value="7"${accuracyDays === 7 ? ' selected' : ''}>최근 7근무일</option>
                    <option value="14"${accuracyDays === 14 ? ' selected' : ''}>최근 14근무일</option>
                    <option value="30"${accuracyDays === 30 ? ' selected' : ''}>최근 30근무일</option>
                </select>
                <button id="accuracy-reload" class="text-xs font-bold px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 transition">새로고침</button>
            </div>
        </div>`;

    if (accuracyLoading) {
        host.innerHTML = head('불러오는 중…')
            + `<div class="rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 p-10 text-center text-gray-400 text-[12px]">확정해 둔 계획을 불러오는 중입니다…</div>`;
        return;
    }

    const days = recentClosedDays(accuracyDays);
    const snaps = accuracySnapshots || {};
    // 🆔 스냅샷의 업무 이름(tasks·timeTasks·uph)도 지금 이름으로 맞춰 본다 — 이력 쪽(이력())과 같은 이름이어야 비교된다
    // 🚫 업무 예상 제외 업무는 옛 스냅샷·실적에서도 같이 지운다(순서: 별칭 → 제외 — 제외 목록은 지금 이름)
    const excluded = forecastExcludedTasks();
    // 계산 제외 업무의 실제 시간 — 업무별 표 맨 아래 참고 줄로만(요약·합계·오차에는 넣지 않는다)
    const excludedActual = excludedActualByTask(days.filter(d => snaps[d.id]), excluded);
    const rows = days.map(d => {
        if (!snaps[d.id]) return null;
        const { snap, day } = excludeTasksForAccuracy(aliasSnapshot(snaps[d.id], State.appConfig), d, excluded);   // d 는 이력() 이라 이미 지금 이름
        return accuracyRowOf(day, snap);
    }).filter(Boolean);

    if (rows.length === 0) {
        host.innerHTML = head('아직 비교할 자료가 없습니다')
            + `<section class="rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 bg-white/60 dark:bg-gray-800/30 p-10 text-center">
                <p class="text-sm font-bold text-gray-600 dark:text-gray-300">확정해 둔 계획이 없습니다</p>
                <p class="mt-1.5 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500 max-w-md mx-auto">
                    자동값은 실적이 쌓이면서 매일 바뀝니다. 나중에 다시 계산해도 <b>그날 아침의 예상치</b>는 되살릴 수 없어,
                    오차를 재려면 그 시점의 값을 얼려 두어야 합니다.<br><br>
                    평일에는 그날 앱을 처음 열 때 자동으로 얼려 두므로, 내일부터는 이 화면이 채워집니다.
                    더 정확히 맞추고 싶으면 <b class="text-gray-600 dark:text-gray-300">계획</b> 화면에서 값을 고친 뒤
                    <b class="text-indigo-500">계획 확정</b>을 누르세요.
                </p>
            </section>`;
        return;
    }

    // ── 요약 ──────────────────────────────────────────────
    const sum = summarizeAccuracyRows(rows);

    // ── 업무별 누적 ────────────────────────────────────────
    // 물량만 보던 표에 **시간**을 넣는다.
    //   · 시간형 업무(개인담당업무·중국제작(담당) 등)는 물량이 없어 예전에는 이 표에서
    //     통째로 빠졌다 — 합계 오차에는 들어가는데 어느 업무 때문인지 볼 수가 없었다.
    //   · 수량은 맞혔는데 시간이 더 걸린 경우도 여기서만 보인다.
    // 집계·오차 계산은 forecast-accuracy.js 의 순수 함수에 있다(테스트됨) —
    // 이 자리에서 분자·분모의 날짜 집합이 어긋나는 버그가 두 번 났기 때문이다.
    const stdUPH = computeTaskUPHs(이력());
    const taskRows = aggregateByTask(rows).map(t => ({
        ...t,
        label: SIM_TASKS.find(x => x.key === t.key)?.label
            || SIM_TIME_TASKS.find(x => x.key === t.key)?.label || t.key,
        nowUPH: stdUPH[t.key] || 0      // '지금' 기준 UPH 는 참고용으로만 보여 준다
    }));

    // 칩은 '물량' 을 말하므로 물량 기준으로 따로 고른다 — 표 정렬은 시간 기준이라
    // 첫 행을 집으면 가장 어긋난 업무가 아니다.
    const worst = taskRows
        .filter(t => t.err != null && Math.abs(t.err) > 0.2)
        .sort((a, b) => Math.abs(b.err) - Math.abs(a.err))[0];

    // 기준 UPH 가 없던 날은 계획 시간을 낼 수 없어 계산에서 뺐다 — 그 사실을 칸마다 알린다.
    // (시간 오차에만 붙이면, 값이 작아지는 '계획 시간'·'실제 시간' 칸에 설명이 없다)
    const 별표 = (t) => {
        const 쪽지 = [];
        if (t.noBaseDays > 0) {
            쪽지.push(`기준 속도가 없던 ${t.noBaseDays}일은 물량·시간 양쪽에서 빼고 계산했습니다`
                + (t.noBaseActualHours > 0 ? ` (그 날들의 실제 ${fmtHM(t.noBaseActualHours)} 제외)` : ''));
        }
        if (!t.unplanned && (t.offPlanHours > 0 || t.offPlanQty > 0)) {
            쪽지.push(`계획에 없던 날의 실적은 뺐습니다 (${fmtHM(t.offPlanHours)}`
                + (t.offPlanQty > 0 ? ` · ${t.offPlanQty.toLocaleString()}개` : '') + ' — 계획 외 유입으로 집계)');
        }
        return 쪽지.length === 0 ? ''
            : `<span class="text-[11px] font-normal text-gray-400" title="${escapeHtml(쪽지.join('\n'))}">*</span>`;
    };

    const stat = (label, value, sub, cls) => `
        <div class="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/30 p-3">
            <div class="text-[11px] font-bold text-gray-400 dark:text-gray-500 tracking-wide">${label}</div>
            <div class="text-2xl font-black mt-1 ${cls || 'text-gray-900 dark:text-white'}">${value}</div>
            <div class="text-[11px] text-gray-400 dark:text-gray-500 mt-1">${sub}</div>
        </div>`;

    host.innerHTML = head(`확정한 계획이 있는 ${rows.length}일을 비교했습니다`) + `
      <div class="space-y-4">
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            ${stat('비교한 날', `${rows.length}<span class="text-sm font-bold text-gray-400 ml-0.5">일</span>`,
                   `최근 ${accuracyDays}근무일 중${sum.autoDays > 0 ? ` · 자동 ${sum.autoDays}일` : ''}`)}
            ${stat('계획 적중', sum.avgAbsPlanHitErr == null ? '—' : `${Math.round(sum.avgAbsPlanHitErr * 100)}%`,
                   sum.avgPlanHitErr == null ? '계획한 업무만의 시간 오차'
                     : `치우침 ${pctText(sum.avgPlanHitErr)}${sum.avgPlanHitErr === 0 ? ''
                         : ` · ${sum.avgPlanHitErr > 0 ? '계획보다 오래 걸림' : '계획보다 덜 함'}`}`,
                   errTone(sum.avgAbsPlanHitErr))}
            ${stat('계획 외 유입', sum.avgUnplannedShare == null ? '—' : `${Math.round(sum.avgUnplannedShare * 100)}%`,
                   '실제 시간 중 계획에 없던 업무', sum.avgUnplannedShare == null ? '' : errTone(sum.avgUnplannedShare))}
            ${stat('미착수', sum.missedTaskTotal === 0 ? '없음'
                     : `${escapeHtml(sum.missedTaskTotal)}<span class="text-sm font-bold text-gray-400 ml-0.5">건</span>`,
                   (sum.missedTaskTotal === 0 ? '계획한 업무를 모두 진행'
                     : `${sum.missedDays}일에 걸쳐 · 계획 ${fmtHM(sum.missedHoursTotal)} 분량`)
                     + (sum.noBaselineDays > 0 ? ` · 판정 불가 ${sum.noBaselineDays}일` : ''),
                   sum.missedTaskTotal === 0
                     ? (sum.noBaselineDays > 0 ? 'text-gray-400 dark:text-gray-500' : 'text-emerald-600 dark:text-emerald-400')
                     : 'text-rose-600 dark:text-rose-400')}
        </div>
        ${worst ? `<p class="text-[11px] text-gray-400 dark:text-gray-500 px-1 -mt-1.5">
            · 물량이 가장 어긋난 업무: <b class="${escapeHtml(errTone(worst.err))}">${escapeHtml(worst.label)} ${escapeHtml(pctText(worst.err))}</b>
        </p>` : ''}

        <!-- 업무별 누적 -->
        <section class="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm overflow-hidden">
            <header class="flex items-baseline gap-2 px-3.5 py-2.5 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700">
                <h5 class="text-[12px] font-extrabold text-gray-700 dark:text-gray-200">업무별 누적</h5>
                <span class="text-[11px] text-gray-400 dark:text-gray-500">계획 대비 실제 · 시간이 많이 어긋난 순</span>
            </header>
            <div class="overflow-x-auto">
                <table class="w-full text-sm">
                    <thead class="text-[11px] text-gray-500 dark:text-gray-400 bg-gray-50/60 dark:bg-gray-900/20">
                        <tr>
                            <th class="py-2 px-3 text-left font-bold">업무</th>
                            <th class="py-2 px-3 text-right font-bold">계획 물량</th>
                            <th class="py-2 px-3 text-right font-bold">실제 물량</th>
                            <th class="py-2 px-3 text-right font-bold">물량 오차</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="그날 계획한 소요시간(인시). 수량형은 물량 ÷ 그날 기준 UPH, 시간형은 넣어 둔 투입시간입니다.">계획 시간</th>
                            <th class="py-2 px-3 text-right font-bold" title="그 업무에 실제로 쓴 시간(인시)">실제 시간</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="시간이 계획보다 얼마나 더(덜) 걸렸는가. 물량을 맞혔어도 여기가 틀어질 수 있습니다.">시간 오차</th>
                            <th class="py-2 px-3 text-right font-bold" title="실제 물량 ÷ 실제 투입 인시">실제 UPH</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="그날 계획이 가정한 속도(= 계획 물량 ÷ 계획 시간). 지금 기준이 아니라 그날 얼린 값입니다.">계획 UPH</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${taskRows.map(t => `
                        <tr class="border-t border-gray-100 dark:border-gray-700/60">
                            <td class="py-2 px-3 font-medium text-gray-700 dark:text-gray-200">${escapeHtml(t.label)}${t.unplanned
                                ? ' <span class="text-[11px] font-bold text-violet-500 dark:text-violet-300" title="계획에 없었는데 실제로 진행한 업무입니다">계획 외</span>'
                                : (t.isTime ? ' <span class="text-[11px] font-bold text-indigo-400 dark:text-indigo-300" title="처리량이 없어 투입시간으로 재는 업무입니다">시간</span>' : '')}</td>
                            <td class="py-2 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400">${escapeHtml((t.isTime || t.unplanned) ? '—' : t.plan.toLocaleString())}${별표(t)}</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold text-gray-800 dark:text-gray-100">${escapeHtml(t.isTime ? '—' : t.showQty.toLocaleString())}${별표(t)}</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold ${t.isTime ? 'text-gray-300 dark:text-gray-600' : errTone(t.err)}">${escapeHtml((t.isTime || t.unplanned) ? '—' : pctText(t.err))}</td>
                            <td class="py-2 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400">${escapeHtml(t.planHours > 0 ? fmtHM(t.planHours) : '—')}${별표(t)}</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold text-gray-800 dark:text-gray-100">${escapeHtml(t.showHours > 0 ? fmtHM(t.showHours) : '—')}${별표(t)}</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold ${escapeHtml(errTone(t.hourErr))}">${escapeHtml(pctText(t.hourErr))}${별표(t)}</td>
                            <td class="py-2 px-3 text-right tabular-nums ${t.uphErr != null && Math.abs(t.uphErr) > 0.15 ? 'font-bold ' + errTone(t.uphErr) : 'text-gray-600 dark:text-gray-300'}">${t.realUPH != null ? t.realUPH.toFixed(1) : '—'}</td>
                            <td class="py-2 px-3 text-right tabular-nums text-gray-400 dark:text-gray-500"${t.nowUPH > 0 ? ` title="지금 기준 UPH ${t.nowUPH.toFixed(1)}"` : ''}>${t.planUPH > 0 ? t.planUPH.toFixed(1) : '—'}</td>
                        </tr>`).join('')}
                        ${excludedActual.map(e => `
                        <tr class="border-t border-gray-100 dark:border-gray-700/60 opacity-60"
                            title="업무 예상 계산 제외 업무 — 실제 시간만 참고로 보여 주고 요약·합계·오차에는 넣지 않습니다">
                            <td class="py-2 px-3 font-medium text-gray-500 dark:text-gray-400">${escapeHtml(e.key)} <span class="text-[11px] font-bold text-gray-400 dark:text-gray-500">계산 제외</span></td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold text-gray-500 dark:text-gray-400" title="${escapeHtml(e.days)}일 합계">${escapeHtml(fmtHM(e.hours))}</td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                            <td class="py-2 px-3 text-right text-gray-300 dark:text-gray-600">—</td>
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </section>

        <!-- 날짜별 -->
        <section class="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm overflow-hidden">
            <header class="flex items-baseline gap-2 px-3.5 py-2.5 bg-gray-50 dark:bg-gray-900/40 border-b border-gray-200 dark:border-gray-700">
                <h5 class="text-[12px] font-extrabold text-gray-700 dark:text-gray-200">날짜별</h5>
                <span class="text-[11px] text-gray-400 dark:text-gray-500">계획 소요시간(인시) 대비 실제 투입</span>
            </header>
            <div class="overflow-x-auto">
                <table class="w-full text-sm">
                    <thead class="text-[11px] text-gray-500 dark:text-gray-400 bg-gray-50/60 dark:bg-gray-900/20">
                        <tr>
                            <th class="py-2 px-3 text-left font-bold">날짜</th>
                            <th class="py-2 px-3 text-right font-bold">계획 시간</th>
                            <th class="py-2 px-3 text-right font-bold">실제 시간</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="계획한 업무만 비교한 시간 오차. 계획 외 업무는 빼고 봅니다 — 계획 자체가 맞았는지를 봅니다.">계획 적중</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="그날 실제 투입시간 중 계획에 없던 업무가 차지한 비중">계획 외</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="계획 물량·시간이 있었는데 실적이 0인 업무 수">미착수</th>
                            <th class="py-2 px-3 text-right font-bold"
                                title="계획 외 업무를 계획 쪽에 더해 본 종전 지표. 계획 외 업무가 많은 날은 오차가 작게 보입니다.">전체 오차</th>
                            <th class="py-2 px-3 text-right font-bold">계획 인원</th>
                            <th class="py-2 px-3 text-right font-bold">실제 투입</th>
                            <th class="py-2 px-2 w-8"></th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.slice().reverse().map(r => `
                        <tr class="border-t border-gray-100 dark:border-gray-700/60">
                            <td class="py-2 px-3 font-medium text-gray-700 dark:text-gray-200 whitespace-nowrap">${escapeHtml(dayLabel(r.date))}${r.auto
                                ? ` <span class="text-[11px] text-gray-400 dark:text-gray-500" title="아침에 자동으로 얼린 계획${escapeHtml(r.snapAutoAt ? ` (${r.snapAutoAt})` : '')}">자동</span>` : ''}</td>
                            <td class="py-2 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400">${escapeHtml(fmtHM(r.planPlannedHours))}</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold text-gray-800 dark:text-gray-100"
                                title="전체 ${escapeHtml(fmtHM(r.actualHours))} = 계획한 업무 ${escapeHtml(fmtHM(r.actualPlannedHours))} + 계획 외 ${escapeHtml(fmtHM(r.unplannedHours))}${escapeHtml(r.untaggedHours > 0 ? ` + 업무명 없는 기록 ${fmtHM(r.untaggedHours)}` : '')}">${escapeHtml(fmtHM(r.actualHours))}</td>
                            <td class="py-2 px-3 text-right tabular-nums font-bold ${escapeHtml(errTone(r.planHitErr))}"
                                title="계획 ${escapeHtml(fmtHM(r.planPlannedHours))} 대비 계획한 업무에 쓴 ${escapeHtml(fmtHM(r.actualPlannedHours))}">${escapeHtml(pctText(r.planHitErr))}</td>
                            <td class="py-2 px-3 text-right tabular-nums ${(r.unplannedShare || 0) > 0.3 ? 'font-bold text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}">${escapeHtml(r.unplannedShare == null ? '—' : `${Math.round(r.unplannedShare * 100)}%`)}</td>
                            <td class="py-2 px-3 text-right tabular-nums ${r.missed.count > 0 ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-gray-300 dark:text-gray-600'}"${r.missed.count > 0 ? ` title="${escapeHtml(r.missed.keys.join(' · '))}"` : ''}>${escapeHtml(r.missed.count > 0 ? `${r.missed.count}건` : '—')}</td>
                            <td class="py-2 px-3 text-right tabular-nums ${escapeHtml(errTone(r.hourErr))} opacity-60"
                                title="분모 = 계획 ${escapeHtml(fmtHM(r.planPlannedHours))} + 계획 외 ${escapeHtml(fmtHM(r.unplannedHours))} = ${escapeHtml(fmtHM(r.planHours))}">${escapeHtml(pctText(r.hourErr))}</td>
                            <td class="py-2 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400">${escapeHtml(r.planFTE)}명</td>
                            <td class="py-2 px-3 text-right tabular-nums text-gray-600 dark:text-gray-300">${escapeHtml(r.actualMembers)}명</td>
                            <td class="py-2 px-2 text-center">${!histIsAdmin() ? '' : `
                                <button type="button" class="accuracy-drop text-gray-300 dark:text-gray-600 hover:text-rose-500 transition text-[13px] leading-none"
                                        data-date="${escapeHtml(r.date)}" title="이 날의 확정 계획을 지웁니다 (정확도 비교에서 제외 · 업무 기록은 그대로)">✕</button>`}
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </section>

        <p class="text-[11px] text-gray-400 dark:text-gray-500 leading-relaxed px-1">
            · <b>계획</b>은 그날 아침에 얼려 둔 값입니다. 아무도 <b>계획 확정</b>을 누르지 않아도
              그날 앱을 처음 열 때 <b>자동으로</b> 얼립니다(평일 13:00 이전 첫 접속).
              그보다 늦게 처음 열린 날은 비교에서 빠집니다.<br>
            · <b>주말·공휴일 특근</b>은 자동으로 얼리지 않습니다(인원·업무 구성이 평일과 달라
              평일 평균을 흐립니다). 그날도 비교하고 싶으면 <b>계획 확정</b>을 눌러 두세요.<br>
            · <b>계획 적중</b>이 이 화면의 주된 지표입니다. <b>전체 오차</b>는 계획에 없던 업무까지 계획으로 쳐서
              계산한 종전 값이라, 계획이 통째로 어긋난 날도 작게 보입니다 — 두 값이 많이 다른 날은
              <b>계획 외</b>·<b>미착수</b> 칸을 함께 보세요.<br>
            · <b>실제 시간</b>은 그날 업무 기록의 소요시간 합계(인시)입니다.<br>
            · <b>시간 오차</b>가 이 표의 핵심입니다 — 물량을 맞혔어도 시간이 틀어질 수 있고,
              <b>시간으로 재는 업무</b>(<span class="text-indigo-400">시간</span> 표시)는 물량이 없어 여기서만 보입니다.
              <b>계획 외</b> 업무는 표 아래쪽에 실제 시간이 큰 순으로 모아 둡니다.<br>
            · <b>*</b> 는 그 업무에서 <b>계산에서 뺀 날</b>이 있다는 뜻입니다 — 기준 속도가 없던 날,
              또는 그 업무가 그날 계획에 없던 날입니다. 계획과 짝이 맞는 날만 비교해야
              '계획을 한 번도 어기지 않았는데 오차가 뜨는' 일이 없습니다(표시에 마우스를 올리면 나옵니다).<br>
            · <b>계획 UPH</b>는 그날 계획이 가정한 속도입니다(지금 기준이 아니라 <b>그날 얼린 값</b>).
              <b>실제 UPH</b>가 그보다 꾸준히 낮으면 기준 속도를 다시 볼 때가 된 것입니다
              (지금 기준값은 그 칸에 마우스를 올리면 나옵니다).<br>
            · 잘못 확정한 날은 오른쪽 <b>✕</b>로 비교에서 뺄 수 있습니다(업무 기록·실적은 지워지지 않습니다).
        </p>
      </div>`;
};

/** 정확도 화면 진입 — 과거 스냅샷을 한 번 읽어 온다(들어올 때만) */
renderAccuracyView = () => {
    if (accuracySnapshots) { renderAccuracyBody(); return; }
    accuracyLoading = true;
    renderAccuracyBody();

    const days = recentClosedDays(30);
    const from = days[0]?.id, to = days[days.length - 1]?.id;
    if (!from || !to) { accuracyLoading = false; accuracySnapshots = {}; renderAccuracyBody(); return; }

    fetchForecastSnapshots(from, to)
        .then(m => { accuracySnapshots = m || {}; })
        .catch(e => { console.error('[forecast] 스냅샷 로드 실패:', e); accuracySnapshots = {}; })
        .finally(() => { accuracyLoading = false; renderAccuracyBody(); });
};


const predictionCharts = {
    revenue: null,
    delivery: null
};

// ───────────────────────────────────────────────────────────
// 🔀 채널 선택 — 실적 예측 전체(KPI·오늘 진행률·차트)를 한 채널 기준으로 계산한다.
//   '전체'는 총계(모든 채널 합), 개별 채널은 그 채널의 매출·주문건수·배송량만 사용.
//   예) 일반배송(카페24) = 국내배송 물량 + 카페24 매출/주문건
// ───────────────────────────────────────────────────────────
let predChannelId = 'all';
const predScope = () => channelScope(predChannelId === 'all' ? null : predChannelId);

const renderChannelTabs = (historyData) => {
    const host = document.getElementById('pred-channel-tabs');
    const note = document.getElementById('pred-channel-note');
    if (!host) return;

    // 배송량이 없는 채널('기타')은 예측 탭에서 뺀다.
    // 이 화면은 매출·주문건수·배송량이 한 세트라, 배송량이 없으면 차트가 빈 채로 남아 고장처럼 보인다.
    const opts = [{ id: 'all', label: '전체' }, ...DELIVERY_CHANNELS.map(c => ({ id: c.id, label: c.label }))];
    host.innerHTML = opts.map(o => {
        const on = o.id === predChannelId;
        return `<button type="button" data-pred-channel="${escapeHtml(o.id)}"
            class="px-3 py-1.5 border-r border-gray-200 dark:border-gray-600 last:border-r-0 ${on
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600'}">${escapeHtml(o.label)}</button>`;
    }).join('');

    const sc = predScope();
    if (note) {
        note.textContent = predChannelId === 'all'
            ? `매출·주문건수는 전체 합계, 배송량은 ${sc.deliverySource} 합계 기준`
            : `매출·주문건수는 ${sc.label}, 배송량은 ${sc.deliverySource} 물량 기준`;
    }

    if (host.dataset.bound !== 'true') {
        host.dataset.bound = 'true';
        host.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pred-channel]');
            if (!btn) return;
            predChannelId = btn.dataset.predChannel;
            renderPredictionTab(이력());
        });
    }
};

// 💡 배송량은 "건 / 장"으로 함께 표시한다. (장 = 상품수, 건 = 주문건수)
//
// 건수 환산 계수(건당 상품수)는 고정값 1.2가 아니라 **선택한 채널의 실제 기록**에서 구한다.
//   계수 = Σ배송량(장) ÷ Σ주문건수(건)   ← 최근 이력 중 둘 다 입력된 날만 사용
// 채널마다 건당 상품수가 다르므로(일반배송 ~1.2, 직진/도착보장은 다름) 채널별로 계산해야 맞다.
// 주문건수 기록이 아직 없는 채널·기간은 예전과 동일하게 1.2로 폴백한다.
const DEFAULT_ITEMS_PER_ORDER = 1.2;
let itemsPerOrder = DEFAULT_ITEMS_PER_ORDER;
// 직진배송·도착보장은 건수 개념이 없어 장수만 표시한다(전체도 섞이므로 장수만).
let showDeliveryCases = true;

const computeItemsPerOrder = (historyData, scope) => {
    let sumDel = 0, sumOrd = 0;
    (historyData || []).forEach(d => {
        const del = scope.deliveryOf(d);
        const ord = scope.orderCountOf(d);
        if (del > 0 && ord > 0) { sumDel += del; sumOrd += ord; }
    });
    if (sumOrd <= 0) return DEFAULT_ITEMS_PER_ORDER;
    const ratio = sumDel / sumOrd;
    // 비정상값(입력 실수 등) 방어 — 1건당 0.5~10장 범위를 벗어나면 기본값 사용
    return (ratio >= 0.5 && ratio <= 10) ? ratio : DEFAULT_ITEMS_PER_ORDER;
};

/** 장 → "N건 / M장" (건수 개념이 있는 채널만 병기, 그 외는 "M장") */
const formatDelivery = (val) => {
    const v = Math.round(Number(val) || 0);
    if (!showDeliveryCases) return `${v.toLocaleString()}장`;
    if (v <= 0) return '0건 / 0장';
    const cases = Math.round(v / (itemsPerOrder || DEFAULT_ITEMS_PER_ORDER));
    return `${cases.toLocaleString()}건 / ${v.toLocaleString()}장`;
};

/** 장 수를 건수로만 환산 (범위 표기용) */
const toCases = (val) => Math.round((Number(val) || 0) / (itemsPerOrder || DEFAULT_ITEMS_PER_ORDER));

export const renderPredictionTab = (historyData, daysToPredict = 14) => {
    historyData = aliasHistoryView(historyData, State.appConfig);   // 🆔 옛 이름 기록도 지금 이름으로
    // (업무량 시뮬레이션은 '업무 예상' 탭(renderForecastTab)으로 이동됨)
    const revenueCtx = document.getElementById('chart-prediction-revenue');
    const deliveryCtx = document.getElementById('chart-prediction-delivery');

    if (!revenueCtx || !deliveryCtx) return;

    const selectEl = document.getElementById('prediction-days-select');
    if (selectEl) {
        daysToPredict = parseInt(selectEl.value, 10);
    }

    // 🔀 선택된 채널 기준으로 매출·주문건수·배송량을 모두 계산한다.
    const scope = predScope();
    renderChannelTabs(historyData);

    // 배송량의 "건" 환산 계수도 선택한 채널 기준으로 갱신 (채널마다 건당 상품수가 다름)
    itemsPerOrder = computeItemsPerOrder(historyData, scope);
    showDeliveryCases = scope.showDeliveryCases !== false;

    // 주문건수는 세 채널 모두 유효하므로 항상 표시한다.
    // 다만 풀필먼트 채널(직진배송·도착보장)은 '그날 보낸 장수'와 '그날 잡히는 주문건수'가
    // 서로 다른 시점의 값이라 둘을 연결해 보면 안 된다는 안내를 띄운다.
    ['pred-card-tomorrow-ord', 'pred-card-avg-ord', 'pred-today-ord-block'].forEach(id => {
        document.getElementById(id)?.classList.remove('hidden');
    });
    const noteEl = document.getElementById('pred-fulfillment-note');
    if (noteEl) {
        const isFulfillment = scope.fulfillment === true && predChannelId !== 'all';
        noteEl.classList.toggle('hidden', !isFulfillment);
        if (isFulfillment) {
            noteEl.innerHTML = `<b>${escapeHtml(scope.label)}</b>은 풀필먼트(채널 창고로 선입고 후 판매) 방식입니다. `
                + `배송량(장)은 <b>우리가 그날 보낸 수량</b>, 매출·주문건수는 <b>그날 채널에서 수집된 판매 실적</b>이라 `
                + `서로 다른 시점의 값입니다. 두 값을 곱하거나 나눠 비교하지 말고 <b>각각 따로</b> 보세요.`;
        }
    }

    const result = predictFutureTrends(historyData, daysToPredict, scope);

    // 차트 제목에 현재 기준 표시
    const scopeSuffix = predChannelId === 'all' ? '(전체 합계)' : `(${scope.label})`;
    const revScopeEl = document.getElementById('pred-chart-rev-scope');
    const delScopeEl = document.getElementById('pred-chart-del-scope');
    if (revScopeEl) revScopeEl.textContent = scopeSuffix;
    if (delScopeEl) {
        const base = predChannelId === 'all' ? '전체 합계' : scope.deliverySource;
        if (showDeliveryCases) {
            delScopeEl.textContent = `(${base} · 건당 ${itemsPerOrder.toFixed(2)}장 기준)`;
            delScopeEl.title = itemsPerOrder === DEFAULT_ITEMS_PER_ORDER
                ? '주문건수 기록이 없어 기본값 1.2장/건으로 환산했습니다.'
                : '실제 기록(Σ배송량 ÷ Σ주문건수)에서 계산한 건당 상품수입니다.';
        } else {
            delScopeEl.textContent = `(${base} · 장수 기준)`;
            delScopeEl.title = '이 채널은 주문 건수 개념이 없어 장수(상품수)로만 표시합니다.';
        }
    }

    if (!result) {
        renderNoData(revenueCtx, "데이터가 부족하여 예측할 수 없습니다.");
        renderNoData(deliveryCtx, "데이터가 부족하여 예측할 수 없습니다.");
        updateKPICards(null, null, daysToPredict);
        return;
    }

    const { historical, prediction, trend } = result;

    const splitIndex = historical.labels.length;
    const allLabels = [...historical.labels, ...prediction.labels];

    // ✨ 범위(range) 데이터를 함께 넘겨주어 신뢰 구간을 그리도록 수정
    renderChart('revenue', revenueCtx, allLabels, historical.revenue, prediction.revenue, prediction.rangeRevenue, splitIndex, '매출 (원)', D.accentRgb);
    renderChart('delivery', deliveryCtx, allLabels, historical.delivery, prediction.delivery, prediction.rangeDelivery, splitIndex, '배송량 (장)', D.okRgb);

    updateKPICards(prediction, trend, daysToPredict);

    if (selectEl && !selectEl.dataset.listenerAttached) {
        selectEl.dataset.listenerAttached = 'true';
        selectEl.addEventListener('change', () => {
            renderPredictionTab(historyData); 
        });
    }
};

const updateKPICards = (prediction, trend, daysToPredict) => {
    // Today Monitoring UI
    const elTodayEstRev = document.getElementById('pred-today-est-rev');
    const elTodayActRev = document.getElementById('pred-today-act-rev');
    const elTodayRevBar = document.getElementById('pred-today-rev-bar');
    
    const elTodayEstDel = document.getElementById('pred-today-est-del');
    const elTodayActDel = document.getElementById('pred-today-act-del');
    const elTodayDelBar = document.getElementById('pred-today-del-bar');

    const elTodayEstOrd = document.getElementById('pred-today-est-ord');
    const elTodayActOrd = document.getElementById('pred-today-act-ord');
    const elTodayOrdBar = document.getElementById('pred-today-ord-bar');
    const elErrorText = document.getElementById('pred-error-rate-text');

    // Tomorrow & Period UI
    const elTomRev = document.getElementById('pred-tomorrow-revenue');
    const elTomDel = document.getElementById('pred-tomorrow-delivery');
    const elTomOrd = document.getElementById('pred-tomorrow-ordercount');
    const elPerAvgRev = document.getElementById('pred-period-avg-revenue');
    const elPerAvgDel = document.getElementById('pred-period-avg-delivery');
    const elPerAvgOrd = document.getElementById('pred-period-avg-ordercount');
    const elPeriodLabel = document.getElementById('pred-period-label');
    const elRevTrend = document.getElementById('pred-revenue-trend');
    const elDelTrend = document.getElementById('pred-delivery-trend');
    const elOrdTrend = document.getElementById('pred-ordercount-trend');

    if (!prediction) {
        [elTomRev, elTomDel, elTomOrd, elPerAvgRev, elPerAvgDel, elPerAvgOrd]
            .forEach(el => { if (el) el.textContent = '-'; });
        return;
    }

    const { today, tomorrow, revenue, delivery, orderCount } = prediction;

    // 1. 당일 실적 추적 모니터링 업데이트
    if (today) {
        if (elTodayEstRev) elTodayEstRev.textContent = today.predictedRev.toLocaleString();
        if (elTodayActRev) elTodayActRev.textContent = today.actualRev.toLocaleString();
        if (elTodayRevBar) {
            const revPct = today.predictedRev > 0 ? Math.min(100, (today.actualRev / today.predictedRev) * 100) : 0;
            elTodayRevBar.style.width = `${revPct}%`;
        }

        if (elTodayEstDel) elTodayEstDel.textContent = formatDelivery(today.predictedDel);
        if (elTodayActDel) elTodayActDel.textContent = formatDelivery(today.actualDel);
        if (elTodayDelBar) {
            const delPct = today.predictedDel > 0 ? Math.min(100, (today.actualDel / today.predictedDel) * 100) : 0;
            elTodayDelBar.style.width = `${delPct}%`;
        }

        if (elTodayEstOrd) elTodayEstOrd.textContent = `${(today.predictedOrd || 0).toLocaleString()}건`;
        if (elTodayActOrd) elTodayActOrd.textContent = `${(today.actualOrd || 0).toLocaleString()}건`;
        if (elTodayOrdBar) {
            const ordPct = today.predictedOrd > 0 ? Math.min(100, (today.actualOrd / today.predictedOrd) * 100) : 0;
            elTodayOrdBar.style.width = `${ordPct}%`;
        }

        if (elErrorText) {
            const revFactorPct = ((today.errorFactorRev - 1) * 100).toFixed(1);
            const delFactorPct = ((today.errorFactorDel - 1) * 100).toFixed(1);
            const revColor = revFactorPct >= 0 ? 'text-red-500' : 'text-blue-500';
            const delColor = delFactorPct >= 0 ? 'text-red-500' : 'text-blue-500';
            
            const shift = today.levelShiftDel;
            // 급변 감지(2026-12-10)면 배송은 14일 보정 대신 최근 2근무일 수준으로 예측한다 — 문구도 그걸 말한다
            const delPart = shift
                ? `배송은 최근 2근무일이 크게 <strong class="${shift.dir === 'down' ? 'text-blue-500' : 'text-red-500'}">${shift.dir === 'down' ? '줄어' : '늘어'}</strong> 최근 수준(요일 평균의 ${escapeHtml(String(Math.round(shift.factor * 100)))}%)으로 예측함.`
                : `배송 <strong class="${escapeHtml(delColor)}">${escapeHtml(delFactorPct > 0 ? '+'+delFactorPct : delFactorPct)}%</strong> 자동 보정 반영됨.`;
            elErrorText.innerHTML = `최근 14일 오차율을 분석하여 예측치에 <br/>매출 <strong class="${escapeHtml(revColor)}">${escapeHtml(revFactorPct > 0 ? '+'+revFactorPct : revFactorPct)}%</strong>${shift ? ' 자동 보정 반영됨.<br/>' : ', '}${delPart}`;
        }
    }

    // 2. 내일 예측 및 기간 평균 업데이트 (✨ 범위 텍스트 추가됨)
    const avgRev = revenue.reduce((a,b)=>a+b,0) / revenue.length;
    const avgDel = delivery.reduce((a,b)=>a+b,0) / delivery.length;
    const ordSeries = orderCount || [];
    const avgOrd = ordSeries.length ? ordSeries.reduce((a,b)=>a+b,0) / ordSeries.length : 0;

    if (elTomRev) {
        if (tomorrow.revenue > 0) {
            const minRev = prediction.rangeRevenue[0].min;
            const maxRev = prediction.rangeRevenue[0].max;
            elTomRev.innerHTML = `${escapeHtml(tomorrow.revenue.toLocaleString())} <span class="text-[11px] text-gray-500 font-normal ml-1">(최소 ${escapeHtml(minRev.toLocaleString())} ~ 최대 ${escapeHtml(maxRev.toLocaleString())})</span>`;
        } else {
            elTomRev.textContent = '휴무(0)';
        }
    }
    
    if (elTomDel) {
        if (tomorrow.delivery > 0) {
            const minDel = prediction.rangeDelivery[0].min;
            const maxDel = prediction.rangeDelivery[0].max;
            const rangeTxt = showDeliveryCases
                ? `(최소 ${toCases(minDel).toLocaleString()}건 ~ 최대 ${toCases(maxDel).toLocaleString()}건)`
                : `(최소 ${minDel.toLocaleString()}장 ~ 최대 ${maxDel.toLocaleString()}장)`;
            elTomDel.innerHTML = `${escapeHtml(formatDelivery(tomorrow.delivery))} <span class="text-[11px] text-gray-500 font-normal ml-1 mt-1 block md:inline">${escapeHtml(rangeTxt)}</span>`;
        } else {
            elTomDel.textContent = '휴무(0)';
        }
    }
    
    if (elTomOrd) {
        if (tomorrow.orderCount > 0) {
            const r = (prediction.rangeOrderCount && prediction.rangeOrderCount[0]) || { min: 0, max: 0 };
            elTomOrd.innerHTML = `${escapeHtml(tomorrow.orderCount.toLocaleString())}건 <span class="text-[11px] text-gray-500 font-normal ml-1">(최소 ${escapeHtml(r.min.toLocaleString())} ~ 최대 ${escapeHtml(r.max.toLocaleString())})</span>`;
        } else {
            elTomOrd.textContent = '휴무(0)';
        }
    }

    if (elPerAvgRev) elPerAvgRev.textContent = Math.round(avgRev).toLocaleString();
    if (elPerAvgDel) elPerAvgDel.textContent = formatDelivery(avgDel);
    if (elPerAvgOrd) elPerAvgOrd.textContent = `${Math.round(avgOrd).toLocaleString()}건`;
    if (elPeriodLabel) elPeriodLabel.textContent = `향후 ${daysToPredict}일 기준`;

    // 3. 장기 추세 안내 텍스트
    if (elRevTrend && trend) {
        const factor = trend.revenueFactor;
        let trendText = '보합세 유지 중', color = 'text-blue-500';
        if (factor > 1.05) { trendText = `최근 매출 꾸준한 상승세`; color = 'text-red-500'; }
        else if (factor < 0.95) { trendText = `최근 매출 하락세 주의`; color = 'text-blue-500'; }
        elRevTrend.innerHTML = `<span class="${escapeHtml(color)} font-bold">${escapeHtml(trendText)}</span>`;
    }

    if (elOrdTrend && trend) {
        const factor = trend.orderCountFactor || 1;
        let trendText = '보합세 유지 중', color = 'text-blue-500';
        if (factor > 1.05) { trendText = `최근 주문건수 증가 추세`; color = 'text-red-500'; }
        else if (factor < 0.95) { trendText = `최근 주문건수 감소 추세`; color = 'text-blue-500'; }
        elOrdTrend.innerHTML = `<span class="${escapeHtml(color)} font-bold">${escapeHtml(trendText)}</span>`;
    }

    if (elDelTrend && trend) {
        const factor = trend.deliveryFactor;
        const shift = trend.deliveryShift;
        let trendText = '보합세 유지 중', color = 'text-blue-500';
        if (shift) { trendText = shift.dir === 'down' ? '최근 배송량 급감 — 최근 수준으로 예측' : '최근 배송량 급증 — 최근 수준으로 예측'; color = shift.dir === 'down' ? 'text-blue-500' : 'text-red-500'; }
        else if (factor > 1.05) { trendText = `최근 배송량 증가 추세`; color = 'text-red-500'; }
        else if (factor < 0.95) { trendText = `최근 배송량 감소 추세`; color = 'text-blue-500'; }
        elDelTrend.innerHTML = `<span class="${escapeHtml(color)} font-bold">${escapeHtml(trendText)}</span>`;
    }
};

// ✨ 신뢰 구간 범위를 포함하여 렌더링하도록 수정
const renderChart = (key, ctx, labels, histData, predData, predRangeData, splitIndex, label, color) => {
    if (predictionCharts[key]) {
        predictionCharts[key].destroy();
    }

    // 1. 과거 실적 데이터
    const historicalDataset = histData.map((v, i) => i < splitIndex ? v : null);
    
    // 2. 예측 평균 데이터 (선이 이어지도록 스플릿 인덱스 처리)
    const predictionDataset = labels.map((_, i) => {
        if (i === splitIndex - 1) return histData[splitIndex - 1]; 
        if (i >= splitIndex) return predData[i - splitIndex];
        return null;
    });

    // 3. 예측 최대치 데이터 (신뢰 구간의 상단)
    const predictionMaxDataset = labels.map((_, i) => {
        if (i === splitIndex - 1) return histData[splitIndex - 1]; 
        if (i >= splitIndex) return predRangeData[i - splitIndex]?.max || predData[i - splitIndex];
        return null;
    });

    // 4. 예측 최소치 데이터 (신뢰 구간의 하단)
    const predictionMinDataset = labels.map((_, i) => {
        if (i === splitIndex - 1) return histData[splitIndex - 1]; 
        if (i >= splitIndex) return predRangeData[i - splitIndex]?.min || predData[i - splitIndex];
        return null;
    });

    predictionCharts[key] = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: '실적 (과거)',
                    data: historicalDataset,
                    borderColor: color,
                    backgroundColor: color.replace(')', ', 0.1)').replace('rgb', 'rgba'),
                    borderWidth: 2,
                    pointRadius: 2,
                    tension: 0.3,
                    fill: true
                },
                {
                    label: '예측 최대치',
                    data: predictionMaxDataset,
                    borderColor: 'transparent',
                    backgroundColor: color.replace(')', ', 0.15)').replace('rgb', 'rgba'), // 옅은 색상 영역
                    borderWidth: 0,
                    pointRadius: 0,
                    pointHoverRadius: 0,
                    tension: 0.3,
                    fill: '+1' // 하단(최소치) 라인까지 영역을 색칠함 (신뢰 구간 형성)
                },
                {
                    label: '예측 최소치',
                    data: predictionMinDataset,
                    borderColor: 'transparent',
                    backgroundColor: 'transparent',
                    borderWidth: 0,
                    pointRadius: 0,
                    pointHoverRadius: 0,
                    tension: 0.3,
                    fill: false
                },
                {
                    label: '예측 평균 (AI)',
                    data: predictionDataset,
                    borderColor: D.warn,
                    borderWidth: 2,
                    borderDash: [5, 5], 
                    pointRadius: 0,
                    pointHoverRadius: 4,
                    tension: 0.3,
                    fill: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: {
                    position: 'top',
                    align: 'end',
                    labels: { 
                        boxWidth: 12, 
                        usePointStyle: true,
                        // ✨ 범례가 지저분해지지 않도록 최대치/최소치 항목은 숨김
                        filter: function(item) {
                            return !item.text.includes('최대치') && !item.text.includes('최소치');
                        }
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            let label = context.dataset.label || '';
                            if (label) label += ': ';
                            if (context.parsed.y !== null) {
                                const val = Math.round(context.parsed.y);
                                if (key === 'delivery') {
                                    const cases = Math.round(val / 1.2);
                                    label += `${cases.toLocaleString()}건 / ${val.toLocaleString()}장`;
                                } else {
                                    label += val.toLocaleString();
                                }
                            }
                            return label;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { maxTicksLimit: 10, font: { size: 10 } }
                },
                y: {
                    beginAtZero: true,
                    grid: { borderDash: [2, 2] },
                    ticks: { font: { size: 10 } }
                }
            }
        }
    });
};

const renderNoData = (ctx, msg) => {
    const context = ctx.getContext('2d');
    context.clearRect(0, 0, ctx.width, ctx.height);
    context.font = "14px 'SUIT', 'Noto Sans KR'";
    context.fillStyle = D.text3;
    context.textAlign = "center";
    context.fillText(msg, ctx.width / 2, ctx.height / 2);
};