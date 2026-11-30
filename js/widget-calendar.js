// === js/widget-calendar.js ===
// 🗓️ 대시보드 업무 캘린더
//  - 예정 근태(persistent_data/leaveSchedule), 예정 입고일정(구글시트 캐시),
//    그리고 직접 등록한 업무 일정을 한 달력에 모아 보여준다.
//  - 업무 일정과 근태는 이 달력에서 바로 등록·수정·삭제할 수 있다.
//  - 입고일정은 외부(구글시트)가 원본이라 읽기 전용으로만 표시한다.
//
// 저장 위치: artifacts/team-work-logger-v2/calendarEvents/{YYYY-MM-DD__rand}
//   문서 ID 앞에 날짜를 넣어, 보이는 달만 documentId 범위 조회로 읽는다(읽기 비용 절감).

import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { leaveTypeLabel, OTHER_LEAVE_TYPE, PERSISTENT_LEAVE_TYPES, LEGACY_LEAVE_TYPES, TIME_BASED_LEAVE_TYPES } from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { showToast, getTodayDateString, getCurrentTime, getRegularMembersForCount, getActiveTeamMembers, escapeHtml as esc, getHolidayName, showConfirm } from './utils.js?v=65bb3512764f-e315797c';
import { dailyLeaveRanges, pastRangeForMonth } from './lib/cal-daily-leave.js?v=d35c121d8fb8-5385a276';
import { getIncomingDetailsByDateFromCache } from './widget-incoming-schedule.js?v=98c211d9a608-237bc1dd';
import { notifyLeaveScheduleChanged, onLeaveScheduleChanged } from './leave-schedule-sync.js?v=152edbc1d09a-ab7817f6';
import { updateLeaveSchedule } from './config.js?v=f37aaf429f84-7da08469';
import { upsertById, removeByIds } from './lib/leave-ops.js?v=00d03912bc0d-1176096f';
import {
    REL_OPTIONS, MAX_REMINDERS, relOption, computeAt, buildReminders, buildRemindTo, eventOverAt,
    reminderSummary, shortAt, nowKst, newId
} from './lib/cal-reminder.js?v=f0374a1ad3ed-60c940e4';
import { desktopNotifyPermission, askDesktopNotifyPermission } from './desktop-noti.js?v=d70206b658ab-45c58629';
import { readCache, writeCache, removeCache, sessionStore } from './lib/session-cache.js?v=3811bcb62513-ce1e78c3';   // 같은 탭에서 다시 열 때(2026-11-30)
import {
    collection, doc, setDoc, deleteDoc, getDocs, getDoc,
    query, where, documentId
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const APP_PATH = ['artifacts', 'team-work-logger-v2'];
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

// 업무 일정 분류 — 색상은 달력 점/배지에 그대로 쓰인다.
export const EVENT_TYPES = [
    { id: 'general',   label: '일반',     color: '#2F62C9' },   // D안 accent
    { id: 'inbound',   label: '입고',     color: '#f59e0b' },
    { id: 'outbound',  label: '출고',     color: '#a855f7' },
    { id: 'inventory', label: '재고조사', color: '#14b8a6' },
    { id: 'meeting',   label: '회의',     color: '#6366f1' },
    { id: 'etc',       label: '기타',     color: '#A16207' }    // 갈색(2026-11-20 — 회색은 글자·테두리와 구분이 안 됐다)
];
const typeOf = (id) => EVENT_TYPES.find(t => t.id === id) || EVENT_TYPES[0];

// 캘린더에서 고를 수 있는 근태 종류.
// 기간형 종류(state.js)를 그대로 쓰되, 캘린더에만 있던 '반차'는 앞쪽에 유지한다.
const CAL_LEAVE_TYPES = ['연차', '반차', ...PERSISTENT_LEAVE_TYPES.filter(t => t !== '연차' && !LEGACY_LEAVE_TYPES.includes(t))];
// 근태는 초록(ok) — 빨강은 공휴일 차지다(달력 관습: 빨간 날 = 쉬는 날). 2026-10-07 에 빨강→초록으로 바꿈.
// 2026-10-13 D안 토큰으로: 근태 ok · 입고 warn · 공휴일 risk
const LEAVE_COLOR = '#5A9E96';
const INCOMING_COLOR = '#EA580C';   // 진한 주황(2026-11-20 — 옛 황토색이 기타(갈색)와 구분이 안 됐다)
const HOLIDAY_COLOR = '#C9808A';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addMonths = (d, n) => { const x = new Date(d); x.setDate(1); x.setMonth(x.getMonth() + n); return x; };

// ────────────────────────────────────────
// 상태
// ────────────────────────────────────────
let viewMonth = null;          // 보고 있는 달의 1일 Date
let eventsByDate = new Map();  // 'YYYY-MM-DD' → [event]  (날짜 조회용)
let eventList = [];            // 일정 원본 평면 목록 (기간 바 계산용)
let loadedRange = null;        // { from, to } — 현재 메모리에 올라온 범위
let selectedDate = null;
// 보기 모드: 'month' | 'list' — 모바일에서는 목록 보기가 기본
let viewMode = null;
const isNarrow = () => window.matchMedia('(max-width: 767px)').matches;
let userPickedView = false;  // 사용자가 직접 보기를 고르면 화면 폭 변화로 되돌리지 않는다
let isBound = false;
let loadFailToastShown = false;  // 일정 로드 실패 안내는 한 번만

const eventsColRef = () => collection(State.db, ...APP_PATH, 'calendarEvents');
const isAdmin = () => (State.appState?.currentUserRole === 'admin');

// ────────────────────────────────────────
// 데이터 로드 / 저장
// ────────────────────────────────────────
// 같은 탭에서 대시보드를 다시 열 때(다른 화면에 갔다 오면 모듈이 새로 뜬다) 다시 읽지 않게 sessionStorage 에 10분 둔다
//   (js/lib/session-cache.js — 날짜·계정이 같을 때만). 일정 저장·삭제(force) 때는 지우고 새로 읽는다. 로그아웃 때 js/lib/local-caches.js 가 지운다.
const EVENTS_SESSION_KEY = 'calendarEventsCache';
const PAST_LEAVES_SESSION_KEY = 'calendarPastLeavesCache';
const CAL_SESSION_TTL_MS = 10 * 60 * 1000;
const calCacheOpt = () => ({ day: getTodayDateString(), owner: State.auth?.currentUser?.uid || '' });

/** 읽어 온 일정 문서 [{id, data}] → 날짜 조회용 Map·평면 목록 */
function applyEventDocs(docs) {
    const map = new Map();
    docs.forEach(d => {
        const ev = { id: d.id, ...d.data };
        if (!ev.date) return;
        // 기간 일정은 시작~종료 사이 모든 날짜에 걸어둔다.
        const end = ev.endDate && ev.endDate >= ev.date ? ev.endDate : ev.date;
        for (let dt = new Date(ev.date + 'T00:00:00'); ymd(dt) <= end; dt.setDate(dt.getDate() + 1)) {
            const key = ymd(dt);
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(ev);
        }
    });
    eventsByDate = map;
    eventList = [];
    docs.forEach(d => {
        const ev = { id: d.id, ...d.data };
        if (ev.date) eventList.push(ev);
    });
}

/** 보이는 달 ±1개월 범위의 일정을 읽어온다. 같은 범위면 다시 읽지 않는다. */
async function loadEvents(monthDate, { force = false } = {}) {
    if (!State.db || !State.auth?.currentUser) return;

    const from = ymd(addMonths(monthDate, -1));
    const to = ymd(new Date(addMonths(monthDate, 2).getTime() - 86400000));
    if (!force && loadedRange && from >= loadedRange.from && to <= loadedRange.to) return;
    const ss = sessionStore();
    if (force) removeCache(ss, EVENTS_SESSION_KEY);
    else {
        const c = readCache(ss, EVENTS_SESSION_KEY, { ttlMs: CAL_SESSION_TTL_MS, ...calCacheOpt() });
        if (c && typeof c.from === 'string' && typeof c.to === 'string' && Array.isArray(c.docs) && from >= c.from && to <= c.to) {
            applyEventDocs(c.docs);
            loadedRange = { from: c.from, to: c.to };
            return;
        }
    }

    try {
        const q = query(eventsColRef(), where(documentId(), '>=', from), where(documentId(), '<=', to + ''));
        const snap = await getDocs(q);
        const docs = snap.docs.map(d => ({ id: d.id, data: d.data() || {} }));
        applyEventDocs(docs);
        loadedRange = { from, to };
        writeCache(ss, EVENTS_SESSION_KEY, { from, to, docs }, calCacheOpt());
    } catch (e) {
        removeCache(ss, EVENTS_SESSION_KEY);
        console.warn('[calendar] 일정 로드 실패:', e);
        if (!loadFailToastShown) {
            loadFailToastShown = true;
            showToast('업무 캘린더 일정을 불러오지 못했습니다(인터넷 연결 확인)', true);
        }
    }
}

async function saveEvent(ev) {
    const id = ev.id || `${ev.date}__${Math.random().toString(36).slice(2, 9)}`;
    const payload = {
        date: ev.date,
        endDate: ev.endDate || ev.date,
        title: ev.title,
        type: ev.type || 'general',
        time: ev.time || '',
        memo: ev.memo || '',
        members: Array.isArray(ev.members) ? ev.members : [],   // 담당 직원(선택, 2026-11-04) — 표시용. 알림 받는 사람(remindTo)과는 따로
        updatedBy: State.appState?.currentUser || 'unknown',
        updatedAt: new Date().toISOString(),
        // 미리 알림(js/lib/cal-reminder.js) — uid 는 시작일이 바뀌어 문서 ID 가 바뀌어도 그대로 넘긴다
        uid: ev.uid || newId('e')
    };
    if (ev.reminders && ev.reminders.length) {
        payload.reminders = ev.reminders;
        payload.remindTo = ev.remindTo;
        payload.remindHours = ev.remindHours;     // 서버(앱\캘린더알림)가 '지금 근처 몇 시간'만 이 칸으로 조회한다
        payload.remindLastAt = ev.remindLastAt;
    }
    // 시작일이 바뀌면 문서 ID(날짜 프리픽스)도 바뀌어야 하므로 새로 만들고 옛 문서를 지운다.
    const idPrefix = id.split('__')[0];
    if (ev.id && idPrefix !== ev.date) {
        await deleteDoc(doc(eventsColRef(), ev.id));
        await setDoc(doc(eventsColRef(), `${ev.date}__${Math.random().toString(36).slice(2, 9)}`), payload);
    } else {
        await setDoc(doc(eventsColRef(), id), payload);
    }
    await loadEvents(viewMonth, { force: true });
}

async function removeEvent(id) {
    await deleteDoc(doc(eventsColRef(), id));
    await loadEvents(viewMonth, { force: true });
}

// ── 당일 근태(외출·조퇴·지각) — 지난 날짜는 history/{날짜}.onLeaveMembers 를 읽기만 한다 ──
//   달마다 한 번(앞뒤 7일 포함, 어제까지) 읽고 같은 범위는 다시 읽지 않는다. 오늘 것은 실시간 값.
const pastDailyLeaves = {};      // 'YYYY-MM-DD' → onLeaveMembers[]
const loadedPastRanges = new Set();
async function loadPastDailyLeaves(monthDate) {
    if (!State.db || !State.auth?.currentUser) return false;
    const r = pastRangeForMonth(monthDate, getTodayDateString());
    if (!r) return false;
    const key = r.from + '~' + r.to;
    if (loadedPastRanges.has(key)) return false;
    loadedPastRanges.add(key);
    // 같은 탭에서 다시 열 때 — 같은 범위를 10분 안에 읽었으면 그 사본(고른 칸만 — pickTimeLeaves)으로
    const ss = sessionStore();
    const c = readCache(ss, PAST_LEAVES_SESSION_KEY, { ttlMs: CAL_SESSION_TTL_MS, ...calCacheOpt() });
    if (c && c.key === key && c.byDate && typeof c.byDate === 'object') {
        Object.keys(c.byDate).forEach(d => { if (Array.isArray(c.byDate[d])) pastDailyLeaves[d] = c.byDate[d]; });
        return true;
    }
    try {
        const q = query(collection(State.db, ...APP_PATH, 'history'),
            where(documentId(), '>=', r.from), where(documentId(), '<=', r.to));
        const snap = await getDocs(q);
        const byDate = {};
        snap.forEach(d => {
            const list = d.data()?.onLeaveMembers;
            pastDailyLeaves[d.id] = pickTimeLeaves(list);
            byDate[d.id] = pastDailyLeaves[d.id];
        });
        writeCache(ss, PAST_LEAVES_SESSION_KEY, { key, byDate }, calCacheOpt());
        return true;
    } catch (e) {
        removeCache(ss, PAST_LEAVES_SESSION_KEY);
        loadedPastRanges.delete(key);   // 다음에 다시 시도
        console.warn('[calendar] 지난 당일 근태 로드 실패:', e);
        return false;
    }
}
/** 달 이동 뒤 지난 당일 근태를 받아 오면 다시 그린다(달력은 먼저 그려 두고 기다리지 않는다) */
function loadPastDailyLeavesThenRender(monthDate) {
    loadPastDailyLeaves(monthDate).then(changed => { if (changed && viewMonth) renderCalendar(); });
}
// 실시간 값이 가리키는 날짜 — app-sync 가 구독 중인 날(자정이 지나도 새로고침 전까지는 어제다)
let liveDailyDate = null;
// 마감된 날의 당일 근태 — 마감하면 daily_data 가 지워져 실시간 값이 비므로 history/{그날}(closedAt 있음)에서 한 번 읽는다
const closedDayLeaves = {};      // 'YYYY-MM-DD' → onLeaveMembers[]
let lastLiveCount = -1;
const pickTimeLeaves = (list) => Array.isArray(list)
    ? list.filter(l => l && TIME_BASED_LEAVE_TYPES.includes(l.type)).map(l => ({ id: l.id, member: l.member, type: l.type, startTime: l.startTime, endTime: l.endTime, planEnd: l.planEnd }))
    : [];
/** 실시간 목록이 (처음이거나 비지 않았다가) 비면, 그날이 마감됐는지 보고 마감 기록의 당일 근태를 가져온다 */
async function checkClosedDay(date, count) {
    const becameEmpty = count === 0 && lastLiveCount !== 0;
    lastLiveCount = count;
    if (!becameEmpty || !date || !State.db || !State.auth?.currentUser) return;
    try {
        const s = await getDoc(doc(State.db, ...APP_PATH, 'history', date));
        const d = s.exists() ? s.data() : null;
        if (d && d.closedAt) { closedDayLeaves[date] = pickTimeLeaves(d.onLeaveMembers); refreshWorkCalendar(); }
    } catch (e) { console.warn('[calendar] 마감 기록 당일 근태 로드 실패:', e); }
}
function dailyLeaveItems() {
    const today = getTodayDateString();
    const liveDate = liveDailyDate || today;
    const live = State.appState?.dailyOnLeaveMembers || [];
    const byDate = { ...pastDailyLeaves };
    // 실시간 날짜는 실시간 값만(비었고 마감된 날이면 마감 기록)
    byDate[liveDate] = live.length ? live : (closedDayLeaves[liveDate] || []);
    return dailyLeaveRanges(byDate, TIME_BASED_LEAVE_TYPES, { today: liveDate, now: liveDate === today ? getCurrentTime() : '' })
        .map(it => ({ ...it, color: LEAVE_COLOR }));
}

// ── 근태(persistent_data/leaveSchedule) 읽기/쓰기 ──
//   쓰기는 config.updateLeaveSchedule(트랜잭션) — 동시에 저장해도 다른 사람 근태가 사라지지 않게.

function leavesForDate(dateStr) {
    return (State.persistentLeaveSchedule?.onLeaveMembers || []).filter(l => {
        if (!l || !l.startDate) return false;
        const end = l.endDate || l.startDate;
        return dateStr >= l.startDate && dateStr <= end;
    });
}

async function saveLeaveEntry(entry) {
    // id 는 트랜잭션 밖에서 정한다(재시도 때 mutate 가 다시 불려도 같은 id).
    const withId = { ...entry, id: entry.id || `leave-${Date.now()}` };
    const r = await updateLeaveSchedule(State.db, list => upsertById(list, withId));
    if (r.changed) {
        State.persistentLeaveSchedule.onLeaveMembers = r.list;
        notifyLeaveScheduleChanged('calendar-save');
    }
}

async function removeLeaveEntry(id) {
    const r = await updateLeaveSchedule(State.db, list => removeByIds(list, [id]));
    if (r.changed) {
        State.persistentLeaveSchedule.onLeaveMembers = r.list;
        notifyLeaveScheduleChanged('calendar-delete');
    }
}

// ────────────────────────────────────────
// 렌더
// ────────────────────────────────────────
/** 한 날짜의 모든 항목을 한 줄짜리 데이터로 모은다. (일정 → 근태 → 입고 순) */
// ────────────────────────────────────────
// 기간(start~end) 단위 아이템 — 노션식 기간 바를 그리기 위해 날짜별이 아니라 '구간'으로 다룬다.
// ────────────────────────────────────────
const KIND_TONE = {
    leave:    { bg: '#E5F0EE', fg: '#3D756F', bar: '#5A9E96', darkBg: 'rgba(90,158,150,.22)',  darkFg: '#8CC9C0' },
    holiday:  { bg: '#F4E3E5', fg: '#A0525C', bar: '#C9808A', darkBg: 'rgba(201,128,138,.22)', darkFg: '#E0A3AB' },
    incoming: { bg: '#FFE4CC', fg: '#C2410C', bar: '#EA580C', darkBg: 'rgba(234,88,12,.30)', darkFg: '#FDBA74' }
};

/** 업무 일정은 분류 색에서 톤을 만든다(배경은 옅게, 글자는 진하게). */
const hexToRgba = (hex, a) => {
    const h = String(hex).replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

function toneOf(item) {
    if (item.kind === 'leave' || item.kind === 'dleave') return KIND_TONE.leave;
    if (item.kind === 'holiday') return KIND_TONE.holiday;
    if (item.kind === 'incoming') return KIND_TONE.incoming;
    return {
        bg: hexToRgba(item.color, 0.14), fg: item.color, bar: item.color,
        darkBg: hexToRgba(item.color, 0.26), darkFg: item.color
    };
}

/** 보고 있는 달 앞뒤 한 달까지의 대한민국 공휴일 (utils.getHolidayName 표 — 대체공휴일 포함).
 *  월간 격자의 앞뒤 날짜·날짜 팝업이 이 범위 안에 든다. */
function holidayRanges() {
    const out = [];
    const from = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1);
    const to = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 2, 0);
    for (const d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
        const name = getHolidayName(d.getFullYear(), d.getMonth() + 1, d.getDate());
        if (!name) continue;
        const key = ymd(d);
        out.push({
            kind: 'holiday', id: 'hol-' + key, color: HOLIDAY_COLOR,
            label: name, sub: '공휴일', start: key, end: key, editable: false
        });
    }
    return out;
}

/** 달력에 그릴 모든 구간을 모은다. (공휴일 → 일정 → 근태 → 입고) */
function allRanges() {
    const out = holidayRanges();

    eventList.forEach(ev => {
        const t = typeOf(ev.type);
        out.push({
            kind: 'event', id: ev.id, color: t.color,
            label: `${ev.time ? ev.time + ' ' : ''}${ev.title}`,
            sub: `${t.label}${membersOf(ev).length ? ' · 담당 ' + membersOf(ev).join(', ') : ''}${ev.memo ? ' · ' + ev.memo : ''}`,
            start: ev.date,
            end: (ev.endDate && ev.endDate >= ev.date) ? ev.endDate : ev.date,
            editable: true,
            bell: reminderSummary(ev)   // 미리 알림이 걸려 있으면 '알림 2개 · 팀 전체' — 팝업·목록에 🔔
        });
    });

    (State.persistentLeaveSchedule?.onLeaveMembers || []).forEach(l => {
        if (!l || !l.startDate) return;
        out.push({
            kind: 'leave', id: l.id, color: LEAVE_COLOR,
            label: `${l.member} ${leaveTypeLabel(l)}`,
            sub: '근태 예정',
            start: l.startDate,
            end: l.endDate && l.endDate >= l.startDate ? l.endDate : l.startDate,
            editable: true
        });
    });

    out.push(...dailyLeaveItems());   // 당일 근태(외출·조퇴·지각) — 읽기 전용

    const incoming = getIncomingDetailsByDateFromCache();
    Object.keys(incoming).forEach(date => {
        const inc = incoming[date];
        out.push({
            kind: 'incoming', id: 'inc-' + date, color: INCOMING_COLOR,
            label: `입고 ${inc.qty.toLocaleString()}개`,
            sub: `${inc.entries.map(e => e.packDateText + ' 패킹').join(', ')}`
                 + (inc.boxes > 0 ? ` · ${inc.boxes.toLocaleString()}박스` : '')
                 + ' — 입고 시트 연동(읽기 전용)',
            start: date, end: date, editable: false
        });
    });

    // 시작 이른 것 → 기간 긴 것 → 종류(공휴일·일정·근태·입고) 순으로 두면 레인 배치가 안정적이다.
    // (같은 날·같은 길이에서 항상 -1 을 돌려주던 비교는 정렬 기준이 일관되지 않아 순서가 흔들렸다)
    const KIND_ORDER = { holiday: 0, event: 1, leave: 2, dleave: 2, incoming: 3 };
    return out.sort((a, b) =>
        a.start.localeCompare(b.start) ||
        (dayDiff(b.start, b.end) - dayDiff(a.start, a.end)) ||
        ((KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9))
    );
}

/** 일정의 담당 직원 이름 목록(없으면 []) */
function membersOf(ev) {
    return Array.isArray(ev && ev.members) ? ev.members.filter(n => typeof n === 'string' && n.trim()) : [];
}

const dayDiff = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
const mdLabel = (ds) => { const p = String(ds).split('-'); return `${Number(p[1])}/${Number(p[2])}`; };

/** 특정 날짜에 걸치는 항목들 (날짜 팝업·목록 보기에서 사용) */
function itemsForDate(dateStr) {
    return allRanges().filter(r => dateStr >= r.start && dateStr <= r.end);
}

// ────────────────────────────────────────
// 월간 보기 — 주 단위로 잘라 기간 바를 배치
// ────────────────────────────────────────
const BAR_H = 18, BAR_GAP = 2, HEAD_H = 22, WEEK_PAD = 6;
// 일정이 없는 주도 달력 칸이 납작해지지 않도록 최소 높이를 둔다.
// (좁은 화면에서는 월간 격자가 더 촘촘해도 되므로 조금 낮게)
const MIN_WEEK_H_DESKTOP = 96, MIN_WEEK_H_NARROW = 68;

/** 한 주(7일)에 놓일 바들을 레인(겹치지 않는 줄)에 배치 */
function layoutWeek(ranges, weekStart, weekEnd) {
    const segs = [];
    ranges.forEach(r => {
        if (r.end < weekStart || r.start > weekEnd) return;
        const c1 = Math.max(0, dayDiff(weekStart, r.start));
        const c2 = Math.min(6, dayDiff(weekStart, r.end));
        segs.push({
            ref: r, c1, c2,
            cutLeft: r.start < weekStart,
            cutRight: r.end > weekEnd
        });
    });

    const lanes = [];
    segs.forEach(seg => {
        let li = lanes.findIndex(lane => lane.every(x => seg.c2 < x.c1 || seg.c1 > x.c2));
        if (li === -1) { lanes.push([]); li = lanes.length - 1; }
        lanes[li].push(seg);
        seg.lane = li;
    });

    return { segs, laneCount: lanes.length };
}

function barHtml(seg) {
    const r = seg.ref;
    const t = toneOf(r);
    const multi = r.start !== r.end;
    const rangeTxt = multi ? ` (${mdLabel(r.start)}~${mdLabel(r.end)})` : '';
    const radius = `${seg.cutLeft ? '0' : '5px'} ${seg.cutRight ? '0' : '5px'} ${seg.cutRight ? '0' : '5px'} ${seg.cutLeft ? '0' : '5px'}`;

    return `<div class="cal-bar ${r.editable ? '' : 'cal-bar-ro'}"
        data-cal-item-kind="${esc(r.kind)}" data-cal-item-id="${esc(r.id)}" data-cal-item-start="${esc(r.start)}"
        style="grid-column: ${esc(seg.c1 + 1)} / span ${esc(seg.c2 - seg.c1 + 1)}; grid-row: ${esc(seg.lane + 1)};
               --bg:${esc(t.bg)}; --fg:${esc(t.fg)}; --bar:${esc(t.bar)}; --dbg:${t.darkBg}; --dfg:${esc(t.darkFg)};
               border-radius:${esc(radius)};
               ${seg.cutLeft ? 'border-left:0;' : ''}"
        title="${esc(r.label)}${esc(rangeTxt)} — ${esc(r.sub)}">
        <span class="cal-bar-text">${seg.cutLeft ? '↪ ' : ''}${esc(r.label)}${esc(rangeTxt)}</span>
    </div>`;
}

function renderMonthView(root, today) {
    const ranges = allRanges();
    const first = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
    const gridStart = new Date(first);
    gridStart.setDate(gridStart.getDate() - first.getDay());

    const weekCount = (() => {
        const last = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0);
        return Math.ceil((first.getDay() + last.getDate()) / 7);
    })();

    const weeks = [];
    for (let w = 0; w < weekCount; w++) {
        const wStart = new Date(gridStart);
        wStart.setDate(wStart.getDate() + w * 7);
        const wEnd = new Date(wStart);
        wEnd.setDate(wEnd.getDate() + 6);
        const wsKey = ymd(wStart), weKey = ymd(wEnd);

        const { segs, laneCount } = layoutWeek(ranges, wsKey, weKey);
        const minH = isNarrow() ? MIN_WEEK_H_NARROW : MIN_WEEK_H_DESKTOP;
        const height = Math.max(minH, HEAD_H + laneCount * (BAR_H + BAR_GAP) + WEEK_PAD);

        const cells = [];
        for (let i = 0; i < 7; i++) {
            const d = new Date(wStart);
            d.setDate(d.getDate() + i);
            const key = ymd(d);
            const inMonth = d.getMonth() === viewMonth.getMonth();
            const isToday = key === today;
            const dow = d.getDay();
            const holiday = getHolidayName(d.getFullYear(), d.getMonth() + 1, d.getDate());
            // 색은 css/dash-d.css 의 t-* (일·공휴일 risk, 토 accent)
            const tone = !inMonth ? 't-4'
                : ((dow === 0 || holiday) ? 't-risk' : (dow === 6 ? 't-accent' : 't-1'));

            cells.push(`
                <div class="cal-daycell ${inMonth ? '' : 'cal-daycell-out'} ${isToday ? 'cal-daycell-today' : ''}"
                     data-cal-date="${esc(key)}" role="button" tabindex="0"
                     title="${esc(key)} — 클릭하면 일정을 등록·수정·삭제할 수 있습니다">
                    <span class="cal-daynum ${tone} ${isToday ? 'cal-today' : ''}">${esc(d.getDate())}</span>
                    <span class="cal-add" data-cal-add="${esc(key)}" title="이 날짜에 일정 추가">＋</span>
                </div>`);
        }

        weeks.push(`
            <div class="cal-week" style="height:${esc(height)}px">
                <div class="cal-week-days">${cells.join('')}</div>
                <div class="cal-bars" style="grid-auto-rows:${esc(BAR_H)}px; row-gap:${esc(BAR_GAP)}px; padding-top:${esc(HEAD_H)}px">
                    ${segs.map(barHtml).join('')}
                </div>
            </div>`);
    }

    root.innerHTML = `
        <div class="cal-dowrow">${DOW.map((w, i) => `<div class="${esc(i === 0 ? 't-risk' : (i === 6 ? 't-accent' : 't-3'))}">${esc(w)}</div>`).join('')}</div>
        <div class="cal-monthgrid">${weeks.join('')}</div>`;
}

// ────────────────────────────────────────
// 목록 보기 (모바일 기본) — 날짜별로 묶어서 세로로 나열
// ────────────────────────────────────────
function renderListView(root, today) {
    const ranges = allRanges();
    const monthStart = ymd(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1));
    const monthEnd = ymd(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0));

    // 이 달에 걸치는 날짜만, 항목이 있는 날짜만 추린다.
    const byDate = new Map();
    ranges.forEach(r => {
        const from = r.start > monthStart ? r.start : monthStart;
        const to = r.end < monthEnd ? r.end : monthEnd;
        if (from > to) return;
        for (let d = new Date(from + 'T00:00:00'); ymd(d) <= to; d.setDate(d.getDate() + 1)) {
            const key = ymd(d);
            if (!byDate.has(key)) byDate.set(key, []);
            byDate.get(key).push(r);
        }
    });

    const dates = [...byDate.keys()].sort();
    if (dates.length === 0) {
        root.innerHTML = `<div class="py-10 text-center text-xs t-3 italic">
            이 달에 등록된 일정이 없습니다.<br>날짜를 눌러 추가하세요.</div>
            ${listAddBarHtml(today)}`;
        return;
    }

    const rows = dates.map(key => {
        const d = new Date(key + 'T00:00:00');
        const isToday = key === today;
        const items = byDate.get(key).map(r => {
            const t = toneOf(r);
            const multi = r.start !== r.end;
            const rangeTxt = multi ? ` (${mdLabel(r.start)}~${mdLabel(r.end)})` : '';
            return `<span class="cal-listchip" data-cal-item-kind="${esc(r.kind)}" data-cal-item-id="${esc(r.id)}"
                style="--bg:${esc(t.bg)}; --fg:${esc(t.fg)}; --bar:${esc(t.bar)}; --dbg:${t.darkBg}; --dfg:${esc(t.darkFg)}"${r.bell ? ` title="${esc(r.bell)}"` : ''}>
                ${r.bell ? '🔔 ' : ''}${esc(r.label)}${esc(rangeTxt)}
            </span>`;
        }).join('');

        return `<div class="cal-listrow ${isToday ? 'cal-listrow-today' : ''}" data-cal-date="${esc(key)}" role="button" tabindex="0">
            <div class="cal-listdate">
                <span class="cal-listdd ${isToday ? 'cal-today' : ''}">${esc(d.getDate())}</span>
                <span class="cal-listdow">${esc(DOW[d.getDay()])}</span>
            </div>
            <div class="cal-listitems">${items}</div>
        </div>`;
    }).join('');

    root.innerHTML = `<div class="cal-list">${rows}</div>${listAddBarHtml(today)}`;
}

const listAddBarHtml = (today) => `
    <div class="pt-3 mt-2 border-t d-line flex gap-2">
        <button type="button" data-cal-add="${esc(today)}"
            class="flex-1 d-btn d-btn-accent">＋ 오늘 일정 추가</button>
        <button type="button" id="cal-list-pick"
            class="flex-1 d-btn">날짜 선택</button>
    </div>`;

/** 헤더의 [월간|목록] 버튼 상태를 현재 모드에 맞춘다. */
function syncViewToggle() {
    document.querySelectorAll('[data-cal-view]').forEach(b => {
        const on = b.dataset.calView === viewMode;
        b.className = `cal-viewbtn ${on ? 'cal-viewbtn-on' : ''}`;
    });
}

// ────────────────────────────────────────
function renderCalendar() {
    const root = document.getElementById('work-calendar-body');
    const label = document.getElementById('work-calendar-label');
    if (!root || !viewMonth) return;

    const today = getTodayDateString();
    if (label) label.textContent = `${viewMonth.getFullYear()}년 ${viewMonth.getMonth() + 1}월`;

    syncViewToggle();
    if (viewMode === 'list') renderListView(root, today);
    else renderMonthView(root, today);

    // 날짜 관리 팝업이 열려 있으면 목록도 같이 갱신
    if (isDayModalOpen() && selectedDate) renderDayModalList(selectedDate);
}

const requireAdmin = () => {
    if (isAdmin()) return true;
    showToast('일정 등록·수정·삭제는 관리자만 가능합니다.', true);
    return false;
};

// ────────────────────────────────────────
// 날짜 클릭 → 그 날짜의 일정 관리 팝업 (목록 + 추가/수정/삭제)
// ────────────────────────────────────────
function ensureDayModal() {
    if (document.getElementById('cal-day-modal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div id="cal-day-modal" class="fixed inset-0 bg-gray-900/70 hidden items-center justify-center z-[68] p-4">
        <div class="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col">
            <div class="p-4 md:p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center gap-2">
                <h3 id="cal-day-title" class="text-base font-bold text-gray-900 dark:text-white"></h3>
                <button type="button" id="cal-day-close" class="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
            </div>
            <div id="cal-day-list" class="p-4 md:p-5 overflow-y-auto flex-1"></div>
            <div class="p-4 bg-gray-50 dark:bg-gray-900/40 rounded-b-2xl flex flex-wrap gap-2 justify-end">
                <button type="button" id="cal-day-add-event" class="px-3 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">＋ 업무 일정</button>
                <button type="button" id="cal-day-add-leave" class="px-3 py-2 text-xs font-bold rounded-lg bg-green-600 hover:bg-green-700 text-white">＋ 근태</button>
            </div>
        </div>
    </div>`;
    document.body.appendChild(wrap.firstElementChild);

    document.getElementById('cal-day-close').addEventListener('click', closeDayModal);
    document.getElementById('cal-day-modal').addEventListener('click', (e) => {
        if (e.target.id === 'cal-day-modal') closeDayModal();
    });
    document.getElementById('cal-day-add-event').addEventListener('click', () => {
        if (!requireAdmin()) return;
        openModal('event', selectedDate || getTodayDateString());
    });
    document.getElementById('cal-day-add-leave').addEventListener('click', () => {
        if (!requireAdmin()) return;
        openModal('leave', selectedDate || getTodayDateString());
    });
}

function closeDayModal() {
    const m = document.getElementById('cal-day-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

function isDayModalOpen() {
    const m = document.getElementById('cal-day-modal');
    return !!m && !m.classList.contains('hidden');
}

function openDayModal(dateStr) {
    ensureDayModal();
    selectedDate = dateStr;

    const d = new Date(dateStr + 'T00:00:00');
    document.getElementById('cal-day-title').textContent =
        `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`;

    renderDayModalList(dateStr);

    const m = document.getElementById('cal-day-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
}

function renderDayModalList(dateStr) {
    const host = document.getElementById('cal-day-list');
    if (!host) return;

    const items = itemsForDate(dateStr);
    if (items.length === 0) {
        host.innerHTML = `<div class="py-8 text-center text-xs text-gray-400 italic">
            등록된 일정이 없습니다.<br>아래 버튼으로 추가하세요.</div>`;
        return;
    }

    host.innerHTML = `<ul class="space-y-1">${items.map(it => {
        const btns = it.editable
            ? `<div class="flex gap-1 shrink-0">
                   <button type="button" data-day-edit-kind="${esc(it.kind)}" data-day-edit-id="${esc(it.id)}"
                       class="text-[11px] px-2 py-1 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200">수정</button>
                   <button type="button" data-day-del-kind="${esc(it.kind)}" data-day-del-id="${esc(it.id)}"
                       class="text-[11px] px-2 py-1 rounded bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100">삭제</button>
               </div>`
            : `<span class="text-[11px] text-gray-400 shrink-0">읽기전용</span>`;
        return `
        <li class="flex items-start gap-2 py-2 border-b border-gray-100 dark:border-gray-700/50 last:border-0">
            <span class="mt-1.5 w-2 h-2 rounded-full shrink-0" style="background:${esc(it.color)}"></span>
            <div class="min-w-0 flex-1">
                <div class="text-[13px] font-bold text-gray-800 dark:text-gray-100 break-words">${esc(it.label)}</div>
                ${it.bell ? `<div class="text-[11px] text-blue-600 dark:text-blue-400 break-words">🔔 ${esc(it.bell)}</div>` : ''}
                <div class="text-[11px] text-gray-500 dark:text-gray-400 break-words">
                    ${esc(it.sub)}${it.span ? ` <span class="text-gray-400">(${esc(it.span)})</span>` : ''}
                </div>
            </div>
            ${btns}
        </li>`;
    }).join('')}</ul>`;
}

// ────────────────────────────────────────
// 일정 보기 팝업 — 바·칩을 누르면 먼저 내용만 보여 주고 [수정]을 눌러야 고친다(2026-11-04)
// ────────────────────────────────────────
function ensureViewModal() {
    if (document.getElementById('cal-view-modal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div id="cal-view-modal" class="fixed inset-0 bg-gray-900/70 hidden items-center justify-center z-[69] p-4">
        <div class="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col">
            <div class="p-4 md:p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-start gap-2">
                <div class="min-w-0 flex items-start gap-2">
                    <span id="cal-view-dot" class="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0"></span>
                    <h3 id="cal-view-title" class="text-base font-bold text-gray-900 dark:text-white break-words"></h3>
                </div>
                <button type="button" id="cal-view-close" class="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
            </div>
            <dl id="cal-view-body" class="p-4 md:p-5 overflow-y-auto flex-1 grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-2 text-sm"></dl>
            <div class="p-4 bg-gray-50 dark:bg-gray-900/40 rounded-b-2xl flex justify-end gap-2">
                <button type="button" id="cal-view-del" class="hidden px-3 py-2 text-xs font-bold rounded-lg bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100">삭제</button>
                <button type="button" id="cal-view-edit" class="hidden px-4 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">수정</button>
                <button type="button" id="cal-view-ok" class="px-4 py-2 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200">닫기</button>
            </div>
        </div>
    </div>`;
    document.body.appendChild(wrap.firstElementChild);
    document.getElementById('cal-view-close').addEventListener('click', closeViewModal);
    document.getElementById('cal-view-ok').addEventListener('click', closeViewModal);
    document.getElementById('cal-view-modal').addEventListener('click', (e) => {
        if (e.target.id === 'cal-view-modal') closeViewModal();
    });
}
function closeViewModal() {
    const m = document.getElementById('cal-view-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}
// 저장 시각(ISO, UTC) → 이 PC 시각 'YYYY-MM-DD HH:MM'. 못 읽으면 ''
const localStamp = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : `${ymd(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fullDate = (ds) => { const d = new Date(ds + 'T00:00:00'); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`; };
const rangeText = (a, b) => (b && b > a ? `${fullDate(a)} ~ ${fullDate(b)}` : fullDate(a));   // 끝이 시작보다 이르면(옛 자료) 하루로
function findEvent(id) {
    let hit = null;
    eventsByDate.forEach(list => { const x = list.find(e => e.id === id); if (x) hit = x; });
    return hit;
}
/** 보기 팝업 열기 — kind 'event' | 'leave'. 못 찾으면 false */
function openViewModal(kind, id) {
    const row = (label, value, cls = '') => value
        ? `<dt class="text-xs font-bold text-gray-500 dark:text-gray-400 pt-0.5">${label}</dt><dd class="text-gray-800 dark:text-gray-100 break-words ${cls}">${value}</dd>`
        : '';
    let title = '', color = '', body = '';
    if (kind === 'event') {
        const ev = findEvent(id);
        if (!ev) return false;
        const t = typeOf(ev.type);
        const members = membersOf(ev);
        title = ev.title; color = t.color;
        body = row('분류', esc(t.label))
            + row('날짜', esc(rangeText(ev.date, ev.endDate)))
            + row('시간', esc(ev.time || ''))
            + row('담당', members.length ? members.map(n => `<span class="inline-block px-2 py-0.5 mr-1 mb-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-xs font-bold">${esc(n)}</span>`).join('') : '<span class="text-gray-400 text-xs">지정 안 함</span>')
            + row('메모', esc(ev.memo || ''), 'whitespace-pre-wrap')
            + row('알림', reminderSummary(ev) ? '🔔 ' + esc(reminderSummary(ev)) : '')
            + row('수정', ev.updatedBy ? esc(`${ev.updatedBy}${ev.updatedAt ? ' · ' + localStamp(ev.updatedAt) : ''}`) : '', 'text-xs text-gray-500');
    } else if (kind === 'leave') {
        const l = (State.persistentLeaveSchedule?.onLeaveMembers || []).find(x => x.id === id);
        if (!l) return false;
        title = `${l.member} ${leaveTypeLabel(l)}`; color = LEAVE_COLOR;
        body = row('대상자', esc(l.member)) + row('근태', esc(leaveTypeLabel(l))) + row('날짜', esc(rangeText(l.startDate, l.endDate)));
    } else return false;

    ensureViewModal();
    document.getElementById('cal-view-title').textContent = title;
    document.getElementById('cal-view-dot').style.background = color;
    document.getElementById('cal-view-body').innerHTML = body;
    const admin = isAdmin();
    ['cal-view-edit', 'cal-view-del'].forEach(bid => {
        const b = document.getElementById(bid);
        b.classList.toggle('hidden', !admin);
        b.dataset.kind = kind;
        b.dataset.id = id;
    });
    const m = document.getElementById('cal-view-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    return true;
}

// ────────────────────────────────────────
// 등록/수정 모달
// ────────────────────────────────────────
function ensureModal() {
    if (document.getElementById('cal-event-modal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div id="cal-event-modal" class="fixed inset-0 bg-gray-900/70 hidden items-center justify-center z-[70] p-4">
        <div class="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center shrink-0">
                <h3 id="cal-modal-title" class="text-lg font-bold text-gray-900 dark:text-white">일정 등록</h3>
                <button type="button" id="cal-modal-close" class="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
            </div>
            <div class="p-5 space-y-3 overflow-y-auto overscroll-contain flex-1 min-h-0">
                <div id="cal-form-event" class="space-y-3">
                    <div>
                        <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">제목</label>
                        <input type="text" id="cal-f-title" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white" placeholder="예: 재고조사, 설비 점검">
                    </div>
                    <div class="grid grid-cols-2 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">분류</label>
                            <select id="cal-f-type" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                                ${EVENT_TYPES.map(t => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}
                            </select>
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">시간 (선택)</label>
                            <input type="time" id="cal-f-time" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                        </div>
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">메모 (선택)</label>
                        <input type="text" id="cal-f-memo" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                    </div>
                    <div>
                        <div class="flex items-center justify-between mb-1">
                            <label class="block text-xs font-bold text-gray-600 dark:text-gray-400">담당 직원 (선택)</label>
                            <span id="cal-f-members-count" class="text-[11px] text-gray-500 dark:text-gray-400"></span>
                        </div>
                        <div id="cal-f-members" class="max-h-28 overflow-y-auto grid grid-cols-3 gap-1 text-xs text-gray-700 dark:text-gray-200 p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40"></div>
                    </div>
                    <div class="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-2">
                        <div class="flex items-center justify-between">
                            <span class="text-xs font-bold text-gray-600 dark:text-gray-400">🔔 미리 알림 (선택)</span>
                            <button type="button" id="cal-rem-add" class="text-[11px] px-2 py-1 rounded bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-bold hover:bg-blue-100">＋ 알림 추가</button>
                        </div>
                        <div id="cal-rem-rows" class="space-y-1.5"></div>
                        <div id="cal-rem-who" class="hidden space-y-1.5">
                            <div class="text-[11px] font-bold text-gray-600 dark:text-gray-400">받는 사람</div>
                            <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-700 dark:text-gray-200">
                                <label class="inline-flex items-center gap-1"><input type="radio" name="cal-rem-to" value="me" checked> <span id="cal-rem-me-label">나만</span></label>
                                <label class="inline-flex items-center gap-1"><input type="radio" name="cal-rem-to" value="team"> 팀 전체</label>
                                <label class="inline-flex items-center gap-1"><input type="radio" name="cal-rem-to" value="pick"> 사람 지정</label>
                            </div>
                            <div id="cal-rem-pick" class="hidden max-h-28 overflow-y-auto grid grid-cols-3 gap-1 text-xs text-gray-700 dark:text-gray-200 p-2 rounded bg-gray-50 dark:bg-gray-900/40"></div>
                            <p class="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">정한 시각에 앱 알림(종)과 슬랙 '물류팀-업무관리앱' 채널로 갑니다. 슬랙에는 제목·시각만 나가고 메모·받는 사람 이름은 나가지 않습니다.</p>
                            <p id="cal-rem-desk" class="text-[11px] text-gray-500 dark:text-gray-400 leading-snug"></p>
                        </div>
                    </div>
                </div>

                <div id="cal-form-leave" class="space-y-3 hidden">
                    <div class="grid grid-cols-2 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">대상자</label>
                            <select id="cal-f-member" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white"></select>
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">근태 유형</label>
                            <select id="cal-f-leavetype" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                                ${CAL_LEAVE_TYPES.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                    <div id="cal-f-other-wrap" class="hidden">
                        <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">항목명 직접 입력 <span class="text-red-500">*</span></label>
                        <input type="text" id="cal-f-otherlabel" maxlength="20" placeholder="예: 교육, 예비군, 경조사"
                            class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                    </div>
                </div>

                <div class="grid grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">시작일</label>
                        <input type="date" id="cal-f-start" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">종료일</label>
                        <input type="date" id="cal-f-end" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white">
                    </div>
                </div>
                <p id="cal-modal-error" class="hidden text-xs text-red-600 font-bold"></p>
            </div>
            <div class="p-4 bg-gray-50 dark:bg-gray-900/40 rounded-b-2xl flex justify-end gap-2 shrink-0">
                <button type="button" id="cal-modal-cancel" class="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 font-bold">취소</button>
                <button type="button" id="cal-modal-save" class="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold">저장</button>
            </div>
        </div>
    </div>`;
    document.body.appendChild(wrap.firstElementChild);

    // '기타' 선택 시 항목명 입력칸 노출
    const typeSel = document.getElementById('cal-f-leavetype');
    const toggleOther = () => {
        const wrap = document.getElementById('cal-f-other-wrap');
        if (wrap) wrap.classList.toggle('hidden', typeSel.value !== OTHER_LEAVE_TYPE);
    };
    if (typeSel) typeSel.addEventListener('change', toggleOther);

    // 미리 알림 — 줄 추가·빼기, 보기·시각·받는 사람이 바뀌면 미리보기 다시 계산
    document.getElementById('cal-rem-add').addEventListener('click', () => {
        if (document.querySelectorAll('#cal-rem-rows .cal-rem-row').length >= MAX_REMINDERS) return;
        const time = document.getElementById('cal-f-time').value;
        const date = document.getElementById('cal-f-start').value;
        addRemRow({ rel: time ? 'B30' : 'D0@09:00', at: date ? `${date} 09:00` : '' });
        refreshRemUi();
    });
    document.getElementById('cal-rem-rows').addEventListener('click', (e) => {
        const del = e.target.closest('.cal-rem-del');
        if (!del) return;
        del.closest('.cal-rem-row')?.remove();
        refreshRemUi();
    });
    document.getElementById('cal-rem-rows').addEventListener('change', (e) => {
        const row = e.target.closest('.cal-rem-row');
        const abs = row?.querySelector('.cal-rem-abs');
        // 직접 지정으로 바꾸면 일정 날짜 09:00 을 먼저 넣어 둔다
        if (e.target.classList.contains('cal-rem-rel') && e.target.value === 'ABS' && abs && !abs.value) {
            const date = document.getElementById('cal-f-start').value;
            if (date) abs.value = `${date}T09:00`;
        }
        refreshRemUi();
    });
    ['cal-f-time', 'cal-f-start', 'cal-f-end'].forEach(id => document.getElementById(id).addEventListener('input', refreshRemUi));
    document.querySelectorAll('input[name="cal-rem-to"]').forEach(r => r.addEventListener('change', refreshRemUi));

    document.getElementById('cal-f-members').addEventListener('change', refreshMembersCount);
    document.getElementById('cal-modal-close').addEventListener('click', closeModal);
    document.getElementById('cal-modal-cancel').addEventListener('click', closeModal);
    document.getElementById('cal-modal-save').addEventListener('click', submitModal);
}

let modalMode = 'event';   // 'event' | 'leave'
let editingId = null;
let editingUid = null;     // 일정 고유값(미리 알림 발송 기록 키) — 수정 때 그대로 넘긴다
let remPrev = [];          // 열 때 저장돼 있던 reminders — 이미 지난 옛 줄은 그대로 둔다
let remPrevTo = null;      // 열 때 저장돼 있던 remindTo

// ── 미리 알림 줄 ──
function remRowHtml(row) {
    const opts = REL_OPTIONS.map(o => `<option value="${esc(o.rel)}">${esc(o.label)}</option>`).join('');
    return `<div class="cal-rem-row flex flex-wrap items-center gap-1.5" data-rid="${esc(row.rid || '')}">
        <select class="cal-rem-rel flex-1 min-w-[8rem] p-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded dark:bg-gray-700 dark:text-white">${opts}</select>
        <input type="datetime-local" class="cal-rem-abs hidden p-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded dark:bg-gray-700 dark:text-white">
        <span class="cal-rem-at text-[11px] text-gray-500 dark:text-gray-400"></span>
        <button type="button" class="cal-rem-del text-gray-400 hover:text-red-500 text-base leading-none px-1" title="알림 빼기">&times;</button>
    </div>`;
}

function addRemRow(row) {
    const host = document.getElementById('cal-rem-rows');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', remRowHtml(row));
    const el = host.lastElementChild;
    el.querySelector('.cal-rem-rel').value = row.rel;
    if (row.rel === 'ABS') el.querySelector('.cal-rem-abs').value = String(row.at || '').replace(' ', 'T');
}

function readRemRows() {
    return [...document.querySelectorAll('#cal-rem-rows .cal-rem-row')].map(el => ({
        rid: el.dataset.rid || '',
        rel: el.querySelector('.cal-rem-rel').value,
        abs: el.querySelector('.cal-rem-abs').value
    }));
}

/** 줄마다 계산된 시각 미리보기·시간 필요한 보기 막기·받는 사람 구역 표시 */
function refreshRemUi() {
    const date = document.getElementById('cal-f-start')?.value || '';
    const time = document.getElementById('cal-f-time')?.value || '';
    const now = nowKst();
    const prevAt = new Map(remPrev.map(r => [r.rid, r.at]));
    const rows = [...document.querySelectorAll('#cal-rem-rows .cal-rem-row')];
    rows.forEach(el => {
        const sel = el.querySelector('.cal-rem-rel');
        [...sel.options].forEach(o => { o.disabled = !!relOption(o.value)?.needTime && !time && o.value !== sel.value; });
        const abs = el.querySelector('.cal-rem-abs');
        abs.classList.toggle('hidden', sel.value !== 'ABS');
        const at = sel.value === 'ABS' ? String(abs.value || '').replace('T', ' ') : computeAt(sel.value, date, time);
        const out = el.querySelector('.cal-rem-at');
        out.classList.remove('text-red-600', 'text-gray-400');
        if (!at) {
            out.textContent = sel.value === 'ABS' ? '' : '시간 필요';
            if (sel.value !== 'ABS') out.classList.add('text-red-600');
        } else if (at > eventOverAt({ date, endDate: document.getElementById('cal-f-end')?.value || date, time })
                   && !(el.dataset.rid && prevAt.get(el.dataset.rid) === at)) {
            out.textContent = `${shortAt(at)} · 일정 ${time ? '시작' : '끝난'} 뒤`;
            out.classList.add('text-red-600');
        } else if (at <= now) {
            const kept = el.dataset.rid && prevAt.get(el.dataset.rid) === at;
            out.textContent = kept ? `${shortAt(at)} · 지남` : `${shortAt(at)} · 이미 지난 시각`;
            out.classList.add(kept ? 'text-gray-400' : 'text-red-600');
        } else {
            out.textContent = sel.value === 'ABS' ? '' : `→ ${shortAt(at)}`;
        }
    });
    document.getElementById('cal-rem-who')?.classList.toggle('hidden', rows.length === 0);
    const addBtn = document.getElementById('cal-rem-add');
    if (addBtn) addBtn.disabled = rows.length >= MAX_REMINDERS;
    const mode = document.querySelector('input[name="cal-rem-to"]:checked')?.value || 'me';
    document.getElementById('cal-rem-pick')?.classList.toggle('hidden', mode !== 'pick');
    const desk = document.getElementById('cal-rem-desk');
    if (desk) {
        const p = desktopNotifyPermission();
        desk.textContent = p === 'granted' ? '이 PC 에서는 앱이 뒤에 있을 때 Windows 알림으로도 뜹니다.'
            : p === 'denied' ? 'Windows 알림이 막혀 있습니다(브라우저 주소창 왼쪽 자물쇠 → 알림 허용으로 바꿀 수 있습니다).'
            : p === 'default' ? '저장할 때 Windows 알림 허용을 물으면 [허용]을 누르면 앱이 뒤에 있어도 알림이 뜹니다.'
            : '';
    }
}

/** 담당 직원 칸 채우기 — 지금 직원 + 저장돼 있던 이름(퇴사 등으로 목록에 없어도 지워지지 않게) */
function fillMembersSection(existing) {
    const saved = membersOf(existing);
    const picked = new Set(saved);
    const names = [...new Set([...getActiveTeamMembers(State.appConfig), ...saved])].sort((a, b) => a.localeCompare(b, 'ko'));
    const host = document.getElementById('cal-f-members');
    if (host) host.innerHTML = names.length
        ? names.map(n => `<label class="inline-flex items-center gap-1 truncate">
            <input type="checkbox" class="cal-member-name" value="${esc(n)}" ${picked.has(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')
        : '<span class="col-span-3 text-gray-400">직원 목록이 없습니다.</span>';
    refreshMembersCount();
}
function readMembers() {
    return [...document.querySelectorAll('#cal-f-members .cal-member-name:checked')].map(x => x.value);
}
function refreshMembersCount() {
    const el = document.getElementById('cal-f-members-count');
    if (el) { const n = readMembers().length; el.textContent = n ? `${n}명 선택` : '없음'; }
}

/** 모달을 열 때 알림 구역 채우기 */
function fillRemSection(existing) {
    remPrev = Array.isArray(existing?.reminders) ? existing.reminders : [];
    remPrevTo = existing?.remindTo || null;
    const host = document.getElementById('cal-rem-rows');
    if (host) host.innerHTML = '';
    remPrev.forEach(r => addRemRow(r));

    const me = State.appState?.currentUser || '';
    const mode = remPrevTo?.mode || 'me';
    const meName = mode === 'me' && remPrevTo?.names?.[0] ? remPrevTo.names[0] : me;
    const meLabel = document.getElementById('cal-rem-me-label');
    if (meLabel) meLabel.textContent = meName ? `나만 (${meName})` : '나만';
    document.querySelectorAll('input[name="cal-rem-to"]').forEach(r => { r.checked = r.value === mode; });

    const picked = new Set(mode === 'pick' ? (remPrevTo?.names || []) : []);
    const names = [...new Set([...getActiveTeamMembers(State.appConfig), ...picked])].sort((a, b) => a.localeCompare(b, 'ko'));
    const pick = document.getElementById('cal-rem-pick');
    if (pick) pick.innerHTML = names.map(n => `<label class="inline-flex items-center gap-1 truncate">
        <input type="checkbox" class="cal-rem-name" value="${esc(n)}" ${picked.has(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('');
    refreshRemUi();
}

/** 저장할 알림 칸 — { reminders, remindTo, remindLastAt } 또는 { error } */
function collectReminders(startDate, endDate, time) {
    const r = buildReminders(readRemRows(), { date: startDate, endDate, time }, remPrev);
    if (r.errors.length) return { error: r.errors[0] };
    if (!r.reminders.length) return { reminders: [] };
    const mode = document.querySelector('input[name="cal-rem-to"]:checked')?.value || 'me';
    const picked = [...document.querySelectorAll('#cal-rem-pick .cal-rem-name:checked')].map(x => x.value);
    let remindTo;
    // '나만'을 그대로 두면 처음 등록한 사람을 유지한다(다른 사람이 고쳐도 받는 사람이 바뀌지 않게)
    if (mode === 'me' && remPrevTo?.mode === 'me' && remPrevTo.names?.length) remindTo = { mode: 'me', names: remPrevTo.names };
    else remindTo = buildRemindTo(mode, picked, State.appState?.currentUser || '');
    if (!remindTo.names.length && remindTo.mode !== 'team') {
        return { error: mode === 'pick' ? '알림 받을 사람을 한 명 이상 고르세요.' : '로그인한 사용자를 알 수 없어 알림을 걸 수 없습니다.' };
    }
    return { reminders: r.reminders, remindTo, remindLastAt: r.remindLastAt, remindHours: r.remindHours };
}

function closeModal() {
    const m = document.getElementById('cal-event-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
    editingId = null;
    editingUid = null;
}

function showModalError(msg) {
    const el = document.getElementById('cal-modal-error');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
}

function openModal(mode, dateStr, existing = null) {
    ensureModal();
    modalMode = mode;
    editingId = existing ? existing.id : null;
    showModalError('');

    document.getElementById('cal-modal-title').textContent =
        `${mode === 'leave' ? '근태' : '업무 일정'} ${existing ? '수정' : '등록'}`;
    document.getElementById('cal-form-event').classList.toggle('hidden', mode !== 'event');
    document.getElementById('cal-form-leave').classList.toggle('hidden', mode !== 'leave');

    const start = document.getElementById('cal-f-start');
    const end = document.getElementById('cal-f-end');

    if (mode === 'event') {
        document.getElementById('cal-f-title').value = existing?.title || '';
        document.getElementById('cal-f-type').value = existing?.type || 'general';
        document.getElementById('cal-f-time').value = existing?.time || '';
        document.getElementById('cal-f-memo').value = existing?.memo || '';
        start.value = existing?.date || dateStr;
        end.value = existing?.endDate || existing?.date || dateStr;
        editingUid = existing?.uid || null;
        fillMembersSection(existing);
        fillRemSection(existing);
    } else {
        const sel = document.getElementById('cal-f-member');
        const members = Array.from(getRegularMembersForCount(State.appConfig, dateStr) || []).sort();
        sel.innerHTML = members.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
        if (existing?.member) sel.value = existing.member;
        document.getElementById('cal-f-leavetype').value = existing?.type || '연차';
        const otherInput = document.getElementById('cal-f-otherlabel');
        const otherWrap = document.getElementById('cal-f-other-wrap');
        if (otherInput) otherInput.value = existing?.customLabel || '';
        if (otherWrap) otherWrap.classList.toggle('hidden', (existing?.type || '연차') !== OTHER_LEAVE_TYPE);
        start.value = existing?.startDate || dateStr;
        end.value = existing?.endDate || existing?.startDate || dateStr;
    }

    const m = document.getElementById('cal-event-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    setTimeout(() => document.getElementById(mode === 'event' ? 'cal-f-title' : 'cal-f-member')?.focus(), 30);
}

async function submitModal() {
    const btn = document.getElementById('cal-modal-save');
    const startDate = document.getElementById('cal-f-start').value;
    const endDate = document.getElementById('cal-f-end').value || startDate;

    if (!startDate) return showModalError('시작일을 선택해주세요.');
    if (endDate < startDate) return showModalError('종료일은 시작일보다 빠를 수 없습니다.');

    let payload;
    if (modalMode === 'event') {
        const title = document.getElementById('cal-f-title').value.trim();
        if (!title) return showModalError('제목을 입력해주세요.');
        const time = document.getElementById('cal-f-time').value;
        const rem = collectReminders(startDate, endDate, time);
        if (rem.error) return showModalError(rem.error);
        // 알림을 걸면 Windows 알림 허용을 묻는다(클릭 처리 안이어야 브라우저가 묻는다). 결과는 기다리지 않는다.
        if (rem.reminders.length) askDesktopNotifyPermission();
        payload = {
            id: editingId,
            uid: editingUid,
            date: startDate,
            endDate,
            title,
            type: document.getElementById('cal-f-type').value,
            time,
            memo: document.getElementById('cal-f-memo').value.trim(),
            members: readMembers(),
            ...rem
        };
    } else {
        const member = document.getElementById('cal-f-member').value;
        if (!member) return showModalError('대상자를 선택해주세요.');
        const leaveType = document.getElementById('cal-f-leavetype').value;
        if (leaveType === OTHER_LEAVE_TYPE && !(document.getElementById('cal-f-otherlabel')?.value || '').trim()) {
            return showModalError('기타 항목명을 입력해주세요.');
        }
        payload = {
            id: editingId,
            member,
            type: document.getElementById('cal-f-leavetype').value,
            customLabel: (document.getElementById('cal-f-otherlabel')?.value || '').trim(),
            startDate,
            endDate
        };
    }

    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = '저장 중...';
    try {
        if (modalMode === 'event') await saveEvent(payload);
        else await saveLeaveEntry(payload);

        selectedDate = startDate;
        // 저장한 일정이 다른 달이면 그 달로 이동
        const target = new Date(startDate + 'T00:00:00');
        if (target.getMonth() !== viewMonth.getMonth() || target.getFullYear() !== viewMonth.getFullYear()) {
            viewMonth = new Date(target.getFullYear(), target.getMonth(), 1);
            await loadEvents(viewMonth, { force: true });
            loadPastDailyLeavesThenRender(viewMonth);
        }
        renderCalendar();
        closeModal();
        showToast(`${modalMode === 'leave' ? '근태' : '일정'}이 저장되었습니다.`);
    } catch (e) {
        console.error('[calendar] 저장 실패:', e);
        showModalError('저장 중 오류가 발생했습니다: ' + (e.message || e));
    } finally {
        btn.disabled = false;
        btn.textContent = original;
    }
}

// ────────────────────────────────────────
// 이벤트 바인딩
// ────────────────────────────────────────
function bind() {
    if (isBound) return;
    const host = document.getElementById('work-calendar-widget');
    if (!host) return;
    isBound = true;

    // 항목(일정/근태) 편집 — 날짜칸 안의 줄, 또는 날짜 팝업의 [수정] 버튼에서 공통으로 쓴다.
    const editItem = (kind, id) => {
        if (kind === 'event') {
            const target = findEvent(id);
            if (target) openModal('event', target.date, target);
            return;
        }
        if (kind === 'leave') {
            const l = (State.persistentLeaveSchedule?.onLeaveMembers || []).find(x => x.id === id);
            if (l) openModal('leave', l.startDate, l);
        }
    };

    // 지웠으면 true(취소·실패면 false) — 보기 팝업은 지운 뒤에만 닫는다
    const deleteItem = async (kind, id) => {
        if (kind === 'event') {
            if (!(await showConfirm('', { title: '이 일정을 삭제할까요?', okText: '삭제하기', danger: true }))) return false;
            try {
                await removeEvent(id);
                renderCalendar();
                showToast('일정이 삭제되었습니다.');
                return true;
            } catch (err) { showToast('삭제 실패: ' + (err.message || err), true); return false; }
        }
        if (kind === 'leave') {
            if (!(await showConfirm('', { title: '이 근태 예정을 삭제할까요?', okText: '삭제하기', danger: true }))) return false;
            try {
                await removeLeaveEntry(id);
                renderCalendar();
                showToast('근태 예정이 삭제되었습니다.');
                return true;
            } catch (err) { showToast('삭제 실패: ' + (err.message || err), true); return false; }
        }
        return false;
    };

    host.addEventListener('click', async (e) => {
        // 보기 전환 (월간 / 목록)
        const viewBtn = e.target.closest('[data-cal-view]');
        if (viewBtn) {
            viewMode = viewBtn.dataset.calView;
            userPickedView = true;
            renderCalendar();
            return;
        }

        // 목록 보기의 [날짜 선택] → 날짜를 골라 그 날짜 팝업 열기
        const pickBtn = e.target.closest('#cal-list-pick');
        if (pickBtn) {
            // 임시 날짜 입력칸을 버튼 자리에 띄워 달력으로 고르게 한다(고르면 지움, 벗어나면 잠시 뒤 지움)
            const r = pickBtn.getBoundingClientRect();
            const inp = document.createElement('input');
            inp.type = 'date';
            // 값은 비워 둔다 — 오늘이 미리 들어 있으면 오늘을 골랐을 때 change 가 안 난다
            inp.style.cssText = `position:fixed;left:${r.left}px;top:${r.bottom}px;width:1px;height:1px;opacity:0;border:0;padding:0;`;
            let blurTimer = null;
            const cleanup = () => { clearTimeout(blurTimer); if (inp.isConnected) inp.remove(); };
            inp.addEventListener('change', () => {
                const picked = inp.value;
                cleanup();
                if (/^\d{4}-\d{2}-\d{2}$/.test(picked)) openDayModal(picked);
            });
            // 휴대폰은 날짜 선택창이 떠 있는 동안 포커스를 잃는다 — blur 로 지우면 고른 날짜의 change 를 놓친다.
            // 그래서 blur 로는 지우지 않고, 고르면(change) 지우고, 안 고르면 넉넉한 상한(60초) 뒤나 다음 [날짜 선택] 때 지운다
            document.querySelectorAll('input[data-cal-pick]').forEach(el => el.remove());
            inp.setAttribute('data-cal-pick', '');
            blurTimer = setTimeout(cleanup, 60000);
            document.body.appendChild(inp);
            inp.focus();
            if (typeof inp.showPicker === 'function') {
                try { inp.showPicker(); } catch (_) { /* 지원 안 하는 환경 — 포커스만 */ }
            }
            return;
        }

        // 월 이동 / 오늘
        const prev = e.target.closest('#work-calendar-prev');
        const next = e.target.closest('#work-calendar-next');
        const todayBtn = e.target.closest('#work-calendar-today');
        if (prev || next || todayBtn) {
            if (todayBtn) {
                const t = new Date();
                viewMonth = new Date(t.getFullYear(), t.getMonth(), 1);
                selectedDate = getTodayDateString();
            } else {
                viewMonth = addMonths(viewMonth, prev ? -1 : 1);
            }
            await loadEvents(viewMonth);
            renderCalendar();
            loadPastDailyLeavesThenRender(viewMonth);
            return;
        }

        // 날짜칸의 ＋ 버튼 → 바로 일정 추가
        const addBtn = e.target.closest('[data-cal-add]');
        if (addBtn) {
            e.stopPropagation();
            if (!requireAdmin()) return;
            selectedDate = addBtn.dataset.calAdd;
            openModal('event', selectedDate);
            return;
        }

        // 기간 바 / 목록 칩 클릭 → 먼저 보기 팝업(고치려면 [수정]) — 입고·공휴일은 읽기전용이라 날짜 팝업으로
        const itemEl = e.target.closest('[data-cal-item-id]');
        if (itemEl) {
            e.stopPropagation();
            const kind = itemEl.dataset.calItemKind;
            const cellEl = itemEl.closest('[data-cal-date]');
            selectedDate = itemEl.dataset.calItemStart
                || (cellEl ? cellEl.dataset.calDate : getTodayDateString());
            if (kind === 'incoming' || kind === 'holiday' || kind === 'dleave') { openDayModal(selectedDate); return; }   // 읽기전용
            if (!openViewModal(kind, itemEl.dataset.calItemId)) openDayModal(selectedDate);
            return;
        }

        // 날짜칸 클릭 → 그 날짜 일정 관리 팝업
        const cell = e.target.closest('[data-cal-date]');
        if (cell) {
            openDayModal(cell.dataset.calDate);
            return;
        }
    });

    // 키보드 접근성: 날짜칸에서 Enter/Space → 팝업 열기
    host.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const cell = e.target.closest('[data-cal-date]');
        if (!cell) return;
        e.preventDefault();
        openDayModal(cell.dataset.calDate);
    });

    // 날짜 관리 팝업의 [수정]/[삭제] — 팝업은 body 직속이라 별도 위임
    document.addEventListener('click', async (e) => {
        // 보기 팝업의 [수정]/[삭제]
        const vEdit = e.target.closest('#cal-view-edit');
        if (vEdit) {
            if (!requireAdmin()) return;
            closeViewModal();
            editItem(vEdit.dataset.kind, vEdit.dataset.id);
            return;
        }
        const vDel = e.target.closest('#cal-view-del');
        if (vDel) {
            if (!requireAdmin()) return;
            const { kind, id } = vDel.dataset;
            if (await deleteItem(kind, id)) closeViewModal();
            return;
        }
        const ed = e.target.closest('[data-day-edit-id]');
        if (ed) {
            if (!requireAdmin()) return;
            editItem(ed.dataset.dayEditKind, ed.dataset.dayEditId);
            return;
        }
        const dl = e.target.closest('[data-day-del-id]');
        if (dl) {
            if (!requireAdmin()) return;
            await deleteItem(dl.dataset.dayDelKind, dl.dataset.dayDelId);
        }
    });
}

// ────────────────────────────────────────
// 초기화
// ────────────────────────────────────────
export async function initWorkCalendarWidget() {
    const host = document.getElementById('work-calendar-widget');
    if (!host) return;

    const t = new Date();
    viewMonth = new Date(t.getFullYear(), t.getMonth(), 1);
    selectedDate = getTodayDateString();
    if (viewMode === null) viewMode = isNarrow() ? 'list' : 'month';

    bind();

    // 화면 폭이 바뀌면(회전 등) 사용자가 직접 고르지 않은 경우에만 기본 보기를 따라간다.
    if (!window.__calResizeBound) {
        window.__calResizeBound = true;
        let lastNarrow = isNarrow();
        window.addEventListener('resize', () => {
            const now = isNarrow();
            if (now === lastNarrow) return;
            lastNarrow = now;
            if (!userPickedView) { viewMode = now ? 'list' : 'month'; renderCalendar(); }
        });
    }

    // 입고일정은 구글시트에서 비동기로 들어오므로, 도착하면 달력을 다시 그린다.
    if (!document.__calIncomingBound) {
        document.__calIncomingBound = true;
        document.addEventListener('incoming-schedule-updated', () => refreshWorkCalendar());
    }

    // 🔗 근태가 다른 화면에서 바뀌어도 달력에 즉시 반영
    onLeaveScheduleChanged('calendar', () => refreshWorkCalendar());
    // 오늘 당일 근태(외출·조퇴·지각)가 실시간으로 바뀌면 다시 그린다(js/app-sync.js 가 알림)
    if (!document.__calDailyLeaveBound) {
        document.__calDailyLeaveBound = true;
        document.addEventListener('daily-leaves-updated', (e) => {
            const det = (e && e.detail) || {};
            if (det.date) liveDailyDate = det.date;
            refreshWorkCalendar();
            checkClosedDay(det.date || getTodayDateString(), Number(det.count) || 0);
        });
    }

    await loadEvents(viewMonth);
    renderCalendar();
    loadPastDailyLeavesThenRender(viewMonth);
    // 첫 실시간 알림이 달력보다 먼저 왔을 수 있다 — 마감 뒤에 연 화면도 오늘 기록이 보이게 한 번 본다
    if (lastLiveCount === -1) checkClosedDay(liveDailyDate || getTodayDateString(), (State.appState?.dailyOnLeaveMembers || []).length);
}

/** 외부(근태 저장 등)에서 달력을 다시 그리고 싶을 때 */
export function refreshWorkCalendar() {
    if (viewMonth) renderCalendar();
}
