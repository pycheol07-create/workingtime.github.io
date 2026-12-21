// === js/lib/supplies-receive.js ===
// 비품 [입고 확인] → 원장 입고 같이 기록(2026-12-21, 앱 기준 켜짐일 때) — 화면 js/supplies.js forecastReceive 가 쓴다.
//
// 두 번 들어가지 않게(설계 검토 2026-12-21):
//  - 묶음 번호를 발주마다 고정한다: 'rc-' + orderedAt(밀리초, 36진). 원장 기록 id = `${묶음}-0-${비품 id}`(js/supplies-ledger-store.js commitLines).
//    새로고침·다른 탭·다른 사람이 같은 발주를 다시 눌러도 같은 id 라 commitLines 가 'already'(같은 수량) 또는 'changed'(다른 수량)로 멈춘다.
//  - 묻기 전에 원장을 다시 읽어, 발주 뒤 되돌리지 않은 입고가 이미 있으면 기본값을 0(= 상태만)으로 둔다
//    (서버 앱\비품재고연동\예측규칙.py 원장입고확인 과 같은 기준: orderedAt 뒤 kind 'in', 되돌림 ref 로 지운 것 제외).
// 수량은 기본 단위(발주 수량과 같은 단위). 상한은 원장과 같은 MAX_QTY.

import { atMs } from './supplies-mode.js?v=5f016d6adc90-90c9a625';
import { MAX_QTY } from './supplies-ledger.js?v=44c94c8b86ad-92d65f68';

/** 발주 시각(ms) — orderedAt(ISO) → 없으면 orderedDate 한국 0시. 못 읽으면 NaN */
export function orderedMs(order) {
    if (!order) return NaN;
    const a = atMs(order.orderedAt);
    if (Number.isFinite(a)) return a;
    const d = String(order.orderedDate || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00+09:00`) : NaN;
}

/** 이 발주의 고정 묶음 번호 — 못 만들면 null(발주 시각을 모름 → 화면은 막는다) */
export function receiveBatchId(order) {
    const ms = orderedMs(order);
    return Number.isFinite(ms) && ms > 0 ? 'rc-' + Math.floor(ms).toString(36) : null;
}

/** 고정 묶음으로 쓴 원장 기록 id(commitLines 의 첫 덩어리) */
export const receiveEntryId = (batchId, itemId) => `${batchId}-0-${itemId}`;

/**
 * 발주 뒤 이 비품의 되돌리지 않은 원장 입고 — { count, qty, mine, mineReverted }
 * mine = 이 발주의 [입고 확인] 기록(고정 묶음)이 이미 있음 — { id, qty } 또는 null
 * mineReverted = 그 기록이 있었지만 되돌려짐 — 고정 묶음은 다시 쓸 수 없으니(같은 id) 화면은 재고 패널 [입고]로 안내한다
 * entries = 원장 최근 기록(js/supplies-ledger-store.js loadLedger) — 읽은 범위(최근 1개월) 안에서만 본다.
 */
export function inSinceOrder(entries, itemId, order) {
    const list = Array.isArray(entries) ? entries : [];
    const since = orderedMs(order);
    const bid = receiveBatchId(order);
    const mineId = bid ? receiveEntryId(bid, itemId) : '';
    const reverted = new Set(list.filter(e => e && e.kind === 'revert' && e.ref).map(e => String(e.ref)));
    let count = 0, qty = 0, mine = null;
    const mineReverted = !!mineId && reverted.has(mineId) && list.some(e => e && String(e.id) === mineId);
    for (const e of list) {
        if (!e || e.itemId !== itemId || e.kind !== 'in' || reverted.has(String(e.id))) continue;
        const at = atMs(e.at);
        // 방금 쓴 기록은 at 이 아직 지금 시각(Date) — 같이 센다. 시각을 못 읽으면 세지 않는다(서버와 같게)
        if (!Number.isFinite(at) || !Number.isFinite(since) || at < since) continue;
        count += 1;
        qty += Number(e.qty) || 0;
        if (String(e.id) === mineId) mine = { id: mineId, qty: Number(e.qty) || 0 };
    }
    return { count, qty, mine, mineReverted };
}

/** 입력 글 → 0 이상 정수(기본 단위) 또는 null. '1,200' 쉼표·공백 허용, 소수·음수·상한 초과는 null */
export function parseReceiveQty(raw) {
    const s = String(raw == null ? '' : raw).replace(/[,\s]/g, '');
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n <= MAX_QTY ? n : null;
}

const fmtN = (v) => Math.round(Number(v) || 0).toLocaleString('en-US');

/** 묻는 창 — { message, value } (value = 입력칸 기본값) */
export function receivePrompt(order, unit, info) {
    const u = unit || '개';
    const ordered = Math.max(0, Math.round(Number(order && order.qty) || 0));
    const lines = [`발주 수량 ${fmtN(ordered)}${u}${order && order.orderedDate ? ` (발주 ${order.orderedDate})` : ''}`];
    let value = String(ordered || '');
    if (info && info.mineReverted) {
        lines.push('', '⚠️ 이 발주로 [입고 확인]에서 넣은 입고는 되돌려졌습니다.',
            '다시 넣을 분량은 재고 패널 [입고]로 넣고, 여기서는 0(표시만)을 넣어 주세요.');
        value = '0';
    } else if (info && info.count > 0) {
        lines.push('', `⚠️ 발주한 뒤 입고가 이미 ${info.count}번(${fmtN(info.qty)}${u}) 기록돼 있습니다.`,
            '그 입고가 이 발주분이면 0 을 넣으세요 — 재고는 그대로 두고 입고됨으로만 표시합니다.');
        value = '0';
    }
    lines.push('', `실제 들어온 수량을 넣으면 재고에 입고로 기록되고 입고됨으로 바뀝니다(단위: ${u}).`,
        '0 을 넣으면 재고는 그대로 두고 표시만 바꿉니다. 나중에 더 들어오는 분량은 재고 패널 [입고]로 넣어 주세요.');
    return { message: lines.join('\n'), value };
}
