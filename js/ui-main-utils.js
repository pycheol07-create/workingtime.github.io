// === js/ui-main-utils.js ===
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { getTodayDateString } from './utils.js?v=65bb3512764f-e315797c';
import { leaveSummary, legacyOptsFor } from './lib/leave-entitle.js?v=6c068e565bbc-e8da5e9a';

// 대시보드 '연차N' 표시 — 몇 번째는 계산된 이번 연차 기간 시작부터 센다(js/lib/leave-entitle.js, 내 연차관리와 같은 계산).
export const getLeaveDisplayLabel = (member, leaveEntry) => {
    if (leaveEntry.type !== '연차') return leaveEntry.type;
    const settings = State.appConfig.memberLeaveSettings?.[member] || {};
    const asOf = getTodayDateString();
    const { usage } = leaveSummary(settings, State.persistentLeaveSchedule.onLeaveMembers || [], member, asOf, legacyOptsFor(asOf));

    for (const block of usage.history) {
        if (!block.days) continue;
        const isIdMatch = leaveEntry.id && block.ids.includes(leaveEntry.id);
        const isDateMatch = (leaveEntry.startDate >= block.startDate &&
                             (leaveEntry.endDate || leaveEntry.startDate) <= block.endDate);
        if (isIdMatch || isDateMatch) return `연차${String(block.nth).replace('~', '-')}`;
    }
    return '연차';
};