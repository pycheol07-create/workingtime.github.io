// === js/lib/rework.js ===
// 상품재작업 매니저(1단계, 2026-12-03 사용자 결정)의 순수 함수 — import 는 같은 lib 의 task-ids.js 하나(node --test 대상: tests/rework.test.js).
//   화면·저장은 js/rework-logic.js, 분석 탭은 js/ui-history-rework.js. 규칙은 firestore.rules 'ReworkCases'.
// 한 건 = 상품 1옵션 × 사유 1개. 상태 reg(등록) → doing(진행 중) → done(완료), 삭제는 status 'deleted'(관리자만, 흔적 남김).
// ⚠️ 원가·공급처 이름·공급처상품명은 다루지 않는다(CLAUDE.md 3절) — 공급처는 코드(AA9999)만. 공급처상품명은 찾기에만 쓰고 저장하지 않는다.
// ⚠️ 칸 이름(CASE_KEYS)을 바꾸면 firestore.rules reworkShapeOk 도 같이 바꾼다(한쪽만 바꾸면 저장이 막힌다).

import { taskIdOf } from './task-ids.js?v=9c41e71742ef-83b1f46d';

const str = (v) => (v == null ? '' : String(v));
const trim = (v) => str(v).trim();
const norm = (v) => str(v).replace(/\s/g, '').toLowerCase();

/** 이 업무 이름으로 기본 업무를 찾는다(관리자가 [목록 설정]에서 다른 업무를 고를 수 있다). 고정 업무가 아니라 id 는 무작위(t_…). */
export const REWORK_TASK_NAME = '상품재작업';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const SUP_CODE_RE = /^[A-Z]{2}[0-9]{4}$/;   // js/lib/insp-packs.js 와 같은 모양
export const MEMO_MAX = 200;
export const PHOTO_MAX = 5;
export const QTY_MAX = 100000;
export const LIST_MAX = 40;          // 사유·원인 목록 최대(규칙과 같음)
export const LOG_CHANGES_MAX = 30;   // 이력 한 줄의 바뀐 칸 최대(규칙과 같음)
export const LOG_VALUE_MAX = 200;    // 이력 값 글자 수
export const NAME_MAX = 200;         // 상품명·옵션(규칙과 같음)
export const CODE_MAX = 60;          // 상품코드·상품 id(규칙과 같음)
// 사진 주소 — 운영 버킷(js/config.js storageBucket, 공개 설정값)의 검수 사진 폴더(inspection/images/ — js/inspection-media.js)만.
//   firestore.rules reworkPhotosOk 와 같은 글자(tests/rework.test.js 가 맞춰 본다). 에뮬레이터(?emu=1) 시험 때만 http://127.0.0.1:9199 같은 경로도 받는다.
export const PHOTO_PATH = '/v0/b/work-tool-e2943.firebasestorage.app/o/inspection%2Fimages%2F';
export const PHOTO_URL_RE = /^https:\/\/firebasestorage[.]googleapis[.]com\/v0\/b\/work-tool-e2943[.]firebasestorage[.]app\/o\/inspection%2Fimages%2F/;
export const EMU_PHOTO_URL_RE = /^http:\/\/127[.]0[.]0[.]1:9199\/v0\/b\/work-tool-e2943[.]firebasestorage[.]app\/o\/inspection%2Fimages%2F/;
export const PHOTO_URL_MAX = 2000;
/** 그리거나 저장해도 되는 사진 주소인가 — emu: 에뮬레이터로 연 탭인가 */
export const photoUrlOk = (u, { emu = false } = {}) => typeof u === 'string' && u.length <= PHOTO_URL_MAX
    && (PHOTO_URL_RE.test(u) || (emu && EMU_PHOTO_URL_RE.test(u)));
/** 목록에서 받아도 되는 주소만(최대 PHOTO_MAX 장) */
export const photoUrlsOf = (list, opts) => (Array.isArray(list) ? list : []).filter(u => photoUrlOk(u, opts)).slice(0, PHOTO_MAX);

export const STATUS = Object.freeze({ reg: '등록', doing: '진행 중', done: '완료', deleted: '삭제' });
export const STATUS_IDS = Object.freeze(['reg', 'doing', 'done', 'deleted']);
export const FOUND = Object.freeze([
    { id: 'inbound', label: '입고 검수' },
    { id: 'full', label: '전량 검수' },
    { id: 'preship', label: '출고 전' },
    { id: 'return', label: '반품' },
    { id: 'stocktake', label: '재고 실사' },
    { id: 'etc', label: '기타' },
]);
export const RESP = Object.freeze([
    { id: 'supplier', label: '업체' },
    { id: 'internal', label: '우리(물류)' },
    { id: 'customer', label: '고객' },
    { id: 'unknown', label: '불명' },
]);
export const WORKS = Object.freeze([
    { id: 'iron', label: '다림질' },
    { id: 'tag', label: '택·라벨 교체' },
    { id: 'repack', label: '재포장' },
    { id: 'repair', label: '수선' },
    { id: 'wash', label: '세탁·얼룩 제거' },
    { id: 'inspect', label: '재검수' },
]);
export const DEFAULT_REASONS = Object.freeze([
    { id: 'r_dirty', label: '오염', on: true },
    { id: 'r_seam', label: '실밥/봉제', on: true },
    { id: 'r_wrinkle', label: '구김', on: true },
    { id: 'r_tag', label: '택/라벨 오류', on: true },
    { id: 'r_size', label: '사이즈 표기 오류', on: true },
    { id: 'r_part', label: '부자재 누락', on: true },
    { id: 'r_pack', label: '포장 불량', on: true },
    { id: 'r_broken', label: '파손', on: true },
    { id: 'r_etc', label: '기타', on: true },
]);
export const DEFAULT_CAUSES = Object.freeze([
    { id: 'c_make', label: '업체 제작(봉제·원단·부자재)', on: true, resp: 'supplier' },
    { id: 'c_pack', label: '업체 포장·검품 누락', on: true, resp: 'supplier' },
    { id: 'c_inbound', label: '입고(운송·하차·박스 파손)', on: true, resp: 'internal' },
    { id: 'c_inspmiss', label: '입고 검수 누락', on: true, resp: 'internal' },
    { id: 'c_store', label: '보관(오염·습기·적재)', on: true, resp: 'internal' },
    { id: 'c_work', label: '물류 작업 중(피킹·포장)', on: true, resp: 'internal' },
    { id: 'c_return', label: '고객 반품', on: true, resp: 'customer' },
    { id: 'c_unknown', label: '불명', on: true, resp: 'unknown' },
]);

/** 저장 문서 칸 — 늘 있는 칸(REQ)과 있을 수도 있는 칸(OPT). firestore.rules reworkShapeOk 와 같은 목록 */
export const CASE_REQ_KEYS = Object.freeze(['v', 'date', 'status', 'code', 'pid', 'name', 'option', 'packNo', 'supCode', 'found',
    'reasonId', 'reasonLabel', 'memo', 'causeId', 'causeLabel', 'resp', 'respAuto', 'works', 'qty', 'photosBefore', 'photosAfter',
    'result', 'createdBy', 'createdEmail', 'createdAt', 'updatedBy', 'updatedEmail', 'updatedAt', 'rev', 'doneAt', 'doneDate', 'doneBy']);
export const CASE_OPT_KEYS = Object.freeze(['del', 'src']);

export const labelOf = (list, id) => { const x = (list || []).find(o => o && o.id === id); return x ? x.label : ''; };
export const statusLabel = (s) => STATUS[s] || '';
export const foundLabel = (id) => labelOf(FOUND, id);
export const respLabel = (id) => labelOf(RESP, id);
export const workLabels = (ids) => (Array.isArray(ids) ? ids : []).map(id => labelOf(WORKS, id)).filter(Boolean);
const isId = (list, id) => (list || []).some(o => o && o.id === id);

// ── 설정(ReworkSettings/main) ─────────────────────────────────────────
const cleanList = (list, isCause) => (Array.isArray(list) ? list : []).slice(0, LIST_MAX).map(o => {
    if (!o || typeof o !== 'object') return null;
    const id = trim(o.id).slice(0, 40), label = trim(o.label).slice(0, 60);
    if (!id || !label) return null;
    const out = { id, label, on: o.on !== false };
    if (isCause) out.resp = isId(RESP, o.resp) ? o.resp : 'unknown';
    return out;
}).filter(Boolean).filter((o, i, a) => a.findIndex(x => x.id === o.id) === i);

/** 설정 문서 → { reasons, causes, taskId, fromDoc }. 없거나 목록이 비면 기본값. taskId 가 없으면 '상품재작업' 업무 id(taskIdNames 에서). */
export function settingsOf(data, taskIdNames) {
    const d = data && typeof data === 'object' ? data : {};
    const reasons = cleanList(d.reasons, false);
    const causes = cleanList(d.causes, true);
    const tid = trim(d.taskId);
    return {
        reasons: reasons.length ? reasons : DEFAULT_REASONS.map(o => ({ ...o })),
        causes: causes.length ? causes : DEFAULT_CAUSES.map(o => ({ ...o })),
        taskId: tid || taskIdOf(REWORK_TASK_NAME, taskIdNames),
        fromDoc: !!data,
    };
}

/** 설정 저장 모양(관리자) — 빈 줄은 버리고 id 가 겹치면 앞의 것. */
export function settingsDocOf({ reasons, causes, taskId } = {}) {
    return { v: 1, reasons: cleanList(reasons, false), causes: cleanList(causes, true), taskId: trim(taskId).slice(0, 60) };
}

/** 고를 수 있는 항목 — 켜진 것 + 지금 고른 것(꺼졌어도 고친 건을 열면 보이게) */
export const choicesOf = (list, keepId = '') => (list || []).filter(o => o && (o.on !== false || o.id === keepId));

/** 새 항목 id — 겹치지 않게(prefix r_ / c_) */
export function newListId(prefix, list, rand = Math.random) {
    const used = new Set((list || []).map(o => o && o.id));
    for (let i = 0; i < 50; i++) {
        const id = `${prefix}${rand().toString(36).slice(2, 8)}`;
        if (id.length > prefix.length && !used.has(id)) return id;
    }
    return `${prefix}${Date.now().toString(36)}`;
}

// ── 원인·책임 ────────────────────────────────────────────────────────
/** 원인의 기본 책임(모르는 원인이면 '') */
export const respDefaultOf = (causeId, causes) => { const c = (causes || []).find(o => o && o.id === causeId); return c ? (c.resp || 'unknown') : ''; };

/** 원인을 바꿨을 때 책임 — 비었거나 지금 책임이 이전 원인의 기본값이면 새 원인 기본값으로, 사람이 고친 책임이면 그대로. */
export function respAfterCause(prevCauseId, nextCauseId, curResp, causes) {
    const next = respDefaultOf(nextCauseId, causes);
    if (!next) return curResp || '';
    if (!curResp) return next;
    const prevDef = respDefaultOf(prevCauseId, causes);
    return (!prevDef || curResp === prevDef) ? next : curResp;
}

/** 저장 때 respAuto — 책임이 원인 기본값과 같은가 */
export const respAutoOf = (causeId, resp, causes) => !!resp && respDefaultOf(causeId, causes) === resp;

// ── 상태 ──────────────────────────────────────────────────────────────
/** 동작 → 다음 상태. 할 수 없으면 null. action: start | done | reopen | delete | restore */
export function nextStatus(cur, action) {
    const s = cur && cur.status;
    if (action === 'start') return s === 'reg' ? 'doing' : null;
    if (action === 'done') return (s === 'reg' || s === 'doing') ? 'done' : null;
    if (action === 'reopen') return s === 'done' ? 'doing' : null;
    if (action === 'delete') return (s && s !== 'deleted') ? 'deleted' : null;
    if (action === 'restore') {
        if (s !== 'deleted') return null;
        const p = cur.del && cur.del.prevStatus;
        return ['reg', 'doing', 'done'].includes(p) ? p : 'reg';
    }
    return null;
}

// ── 검사 ──────────────────────────────────────────────────────────────
const isInt = (n) => typeof n === 'number' && Number.isInteger(n);
export const resultSum = (r) => (Number(r && r.ok) || 0) + (Number(r && r.scrap) || 0) + (Number(r && r.back) || 0);

/** 저장 전 검사 — f: 저장할 모양(사진은 장 수만 봐도 된다: nBefore·nAfter 를 주면 그걸로). 돌려주는 값 { ok, errors[] } */
export function validate(f, { nBefore, nAfter } = {}) {
    const e = [];
    const x = f || {};
    if (!trim(x.code) || !trim(x.name)) e.push('상품을 고르세요.');
    else if (str(x.code).length > CODE_MAX || str(x.pid).length > CODE_MAX || str(x.name).length > NAME_MAX || str(x.option).length > NAME_MAX)
        e.push(`상품 정보가 너무 깁니다(상품코드 ${CODE_MAX}자·상품명·옵션 ${NAME_MAX}자까지) — 상품 관리에서 확인해 주세요.`);
    if (!DATE_RE.test(str(x.date))) e.push('발견일을 넣으세요.');
    if (!isId(FOUND, x.found)) e.push('발견 단계를 고르세요.');
    if (!trim(x.reasonId)) e.push('사유를 고르세요.');
    if (!trim(x.causeId)) e.push('문제 원인을 고르세요(모르면 불명).');
    if (!isId(RESP, x.resp)) e.push('책임을 고르세요.');
    if (!isInt(x.qty) || x.qty < 1 || x.qty > QTY_MAX) e.push('수량은 1 이상 정수로 넣으세요.');
    if (str(x.memo).length > MEMO_MAX) e.push(`메모는 ${MEMO_MAX}자까지입니다.`);
    if (x.supCode && !SUP_CODE_RE.test(str(x.supCode))) e.push('공급처 코드는 영문 대문자 2자 + 숫자 4자(예: AB1234)입니다.');
    if (str(x.packNo).length > 40) e.push('패킹No 가 너무 깁니다.');
    const nb = nBefore != null ? nBefore : (Array.isArray(x.photosBefore) ? x.photosBefore.length : 0);
    const na = nAfter != null ? nAfter : (Array.isArray(x.photosAfter) ? x.photosAfter.length : 0);
    if (nb < 1) e.push('작업 전 사진을 1장 이상 붙이세요.');
    if (nb > PHOTO_MAX || na > PHOTO_MAX) e.push(`사진은 칸마다 ${PHOTO_MAX}장까지입니다.`);
    const r = x.result || {};
    if (!['ok', 'scrap', 'back'].every(k => isInt(Number(r[k] == null ? 0 : r[k])) && Number(r[k] || 0) >= 0)) e.push('결과 수량은 0 이상 정수로 넣으세요.');
    else if (x.status === 'done' && resultSum(r) !== x.qty) e.push(`완료하려면 정상화·폐기·반송 합계(${resultSum(r)})가 수량(${isInt(x.qty) ? x.qty : '-'})과 같아야 합니다.`);
    return { ok: e.length === 0, errors: e };
}

// ── 이력(ReworkCaseLog) ───────────────────────────────────────────────
const LOG_FIELDS = [
    ['date', '발견일'], ['code', '상품코드'], ['name', '상품명'], ['option', '옵션'], ['packNo', '패킹No'], ['supCode', '공급처 코드'],
    ['found', '발견 단계'], ['reasonLabel', '사유'], ['memo', '메모'], ['causeLabel', '문제 원인'], ['resp', '책임'], ['works', '작업'],
    ['qty', '수량'], ['photosBefore', '작업 전 사진'], ['photosAfter', '작업 후 사진'], ['result', '결과'], ['status', '상태'],
];
const logVal = (k, v) => {
    let s;
    if (k === 'photosBefore' || k === 'photosAfter') s = `${Array.isArray(v) ? v.length : 0}장`;
    else if (k === 'works') s = workLabels(v).join('·');
    else if (k === 'result') s = v ? `정상화 ${Number(v.ok) || 0}·폐기 ${Number(v.scrap) || 0}·반송 ${Number(v.back) || 0}` : '';
    else if (k === 'resp') s = respLabel(v) || str(v);
    else if (k === 'found') s = foundLabel(v) || str(v);
    else if (k === 'status') s = statusLabel(v) || str(v);
    else s = str(v);
    return s.slice(0, LOG_VALUE_MAX);
};
const sameVal = (k, a, b) => {
    if (k === 'photosBefore' || k === 'photosAfter' || k === 'works') return JSON.stringify(a || []) === JSON.stringify(b || []);
    if (k === 'result') return resultKey(a) === resultKey(b);
    return str(a) === str(b);
};
const resultKey = (r) => `${Number(r && r.ok) || 0}/${Number(r && r.scrap) || 0}/${Number(r && r.back) || 0}`;

/** 바뀐 칸 → [{ k(칸 이름 글자), from, to }] (최대 LOG_CHANGES_MAX). prev 가 없으면(새 건) 빈 값에서. */
export function diffForLog(prev, next) {
    const p = prev || {}, n = next || {};
    const out = [];
    for (const [k, label] of LOG_FIELDS) {
        if (sameVal(k, p[k], n[k])) continue;
        out.push({ k: label, from: prev ? logVal(k, p[k]) : '', to: logVal(k, n[k]) });
        if (out.length >= LOG_CHANGES_MAX) break;
    }
    return out;
}
export const LOG_ACTIONS = Object.freeze({ create: '등록', edit: '수정', status: '진행 시작', done: '완료', reopen: '다시 진행', delete: '삭제', restore: '되살림' });

// ── 목록 ──────────────────────────────────────────────────────────────
const STATUS_ORDER = { doing: 0, reg: 1, done: 2, deleted: 3 };
/** 목록 정렬 — 진행 중 → 등록 → 완료, 같은 상태는 발견일 최근 → 상품명 */
export function sortRows(rows) {
    return [...(rows || [])].sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)
        || str(b.status === 'done' ? b.doneDate : b.date).localeCompare(str(a.status === 'done' ? a.doneDate : a.date))
        || str(a.name).localeCompare(str(b.name), 'ko'));
}
/** 찾기칸 — 상품명·옵션·코드·패킹No·공급처 코드·사유·원인 (공백·대소문자 무시) */
export function filterRows(rows, term) {
    const q = norm(term);
    const list = (rows || []).filter(r => r && r.status !== 'deleted');
    if (!q) return list;
    return list.filter(r => [r.name, r.option, r.code, r.packNo, r.supCode, r.reasonLabel, r.causeLabel].some(v => norm(v).includes(q)));
}
/** 같은 id 는 한 번(앞 목록 우선) */
export const mergeRows = (...lists) => { const seen = new Set(); return lists.flat().filter(r => r && r.id && !seen.has(r.id) && seen.add(r.id)); };

/** 공급처상품명으로 찾기 — names: Map(상품코드 → 공급처상품명). 글자가 들어 있는 코드들(최대 limit). 이름은 돌려주지 않는다(저장하지 않게). */
export function findBySupName(names, term, { limit = 50 } = {}) {
    const q = norm(term);
    if (!q || q.length < 2 || !names || typeof names.forEach !== 'function') return [];
    const out = [];
    names.forEach((v, k) => { if (out.length < limit && norm(v).includes(q)) out.push(str(k)); });
    return out;
}

/** 패킹No → 공급처 코드. packs = parseInspPacks(...).packs. 그 패킹에서 이 상품코드 줄의 코드, 없으면 패킹의 코드가 하나뿐일 때 그것, 아니면 ''. */
export function supCodeFromPack(packs, packNo, code) {
    const no = trim(packNo);
    if (!no) return '';
    const p = (packs || []).find(x => x && trim(x.no) === no);
    if (!p) return '';
    const items = Array.isArray(p.items) ? p.items : [];
    const hit = items.find(it => it && trim(it.code) === trim(code) && SUP_CODE_RE.test(str(it.supCode)));
    if (hit) return hit.supCode;
    const codes = [...new Set(items.map(it => it && it.supCode).filter(c => SUP_CODE_RE.test(str(c))))];
    return codes.length === 1 ? codes[0] : '';
}

// ── 분석 ──────────────────────────────────────────────────────────────
export const liveRows = (rows) => (rows || []).filter(r => r && r.status !== 'deleted');
const KEY_OF = {
    day: (r) => [str(r.date), str(r.date)],
    product: (r) => [str(r.code) || str(r.name), [str(r.name), str(r.option)].filter(Boolean).join(' / ') || str(r.code)],
    reason: (r) => [str(r.reasonId) || str(r.reasonLabel), str(r.reasonLabel) || '(없음)'],
    cause: (r) => [str(r.causeId) || str(r.causeLabel), str(r.causeLabel) || '(없음)'],
    resp: (r) => [str(r.resp), respLabel(r.resp) || '(없음)'],
    sup: (r) => [str(r.supCode), str(r.supCode) || '(코드 없음)'],
};
/** 묶어 세기 — by: day|product|reason|cause|resp|sup. 결과 수량(정상화·폐기·반송)은 완료 건만, 폐기율 = 폐기 ÷ 완료 대상 수량.
 *  @returns [{ key, label, count, qty, doneCount, doneQty, ok, scrap, back, scrapRate(0~1|null) }] — 일자는 날짜 최근 순, 나머지는 건수·수량 많은 순 */
export function aggregate(rows, by) {
    const keyOf = KEY_OF[by];
    if (!keyOf) throw new Error('모르는 묶음: ' + by);
    const m = new Map();
    for (const r of liveRows(rows)) {
        const [key, label] = keyOf(r);
        let g = m.get(key);
        if (!g) { g = { key, label, count: 0, qty: 0, doneCount: 0, doneQty: 0, ok: 0, scrap: 0, back: 0, scrapRate: null }; m.set(key, g); }
        const q = Number(r.qty) || 0;
        g.count++; g.qty += q;
        if (r.status === 'done') {
            g.doneCount++; g.doneQty += q;
            g.ok += Number(r.result && r.result.ok) || 0;
            g.scrap += Number(r.result && r.result.scrap) || 0;
            g.back += Number(r.result && r.result.back) || 0;
        }
    }
    const out = [...m.values()];
    out.forEach(g => { g.scrapRate = g.doneQty > 0 ? g.scrap / g.doneQty : null; });
    if (by === 'day') out.sort((a, b) => b.key.localeCompare(a.key));
    else out.sort((a, b) => b.count - a.count || b.qty - a.qty || a.label.localeCompare(b.label, 'ko'));
    return out;
}
/** 전체 합계(같은 계산) */
export function totals(rows) {
    const t = { count: 0, qty: 0, doneCount: 0, doneQty: 0, ok: 0, scrap: 0, back: 0, scrapRate: null };
    for (const g of aggregate(rows, 'resp')) for (const k of Object.keys(t)) if (k !== 'scrapRate') t[k] += g[k];
    t.scrapRate = t.doneQty > 0 ? t.scrap / t.doneQty : null;
    return t;
}
/** 교차표 — 줄(a) × 칸(b) 건수. a·b: KEY_OF 의 이름. @returns { rows:[{key,label}], cols:[{key,label}], cell(rk,ck) → 건수 } */
export function crossTab(rows, a = 'cause', b = 'resp') {
    const ra = KEY_OF[a], rb = KEY_OF[b];
    const rmap = new Map(), cmap = new Map(), cells = new Map();
    for (const r of liveRows(rows)) {
        const [rk, rl] = ra(r), [ck, cl] = rb(r);
        if (!rmap.has(rk)) rmap.set(rk, rl);
        if (!cmap.has(ck)) cmap.set(ck, cl);
        cells.set(rk + '\u0000' + ck, (cells.get(rk + '\u0000' + ck) || 0) + 1);
    }
    const cols = b === 'resp'
        ? RESP.filter(o => cmap.has(o.id)).map(o => ({ key: o.id, label: o.label })).concat([...cmap.keys()].filter(k => !isId(RESP, k)).map(k => ({ key: k, label: cmap.get(k) })))
        : [...cmap].map(([key, label]) => ({ key, label }));
    const rowsOut = [...rmap].map(([key, label]) => ({ key, label }))
        .sort((x, y) => cols.reduce((s, c) => s + (cells.get(y.key + '\u0000' + c.key) || 0), 0) - cols.reduce((s, c) => s + (cells.get(x.key + '\u0000' + c.key) || 0), 0));
    return { rows: rowsOut, cols, cell: (rk, ck) => cells.get(rk + '\u0000' + ck) || 0 };
}
/** 원인별 기본 책임을 사람이 고친 비율 — respAuto false 인 건 ÷ 그 원인 건수 */
export function respOverride(rows) {
    const m = new Map();
    for (const r of liveRows(rows)) {
        const [key, label] = KEY_OF.cause(r);
        let g = m.get(key);
        if (!g) { g = { key, label, count: 0, manual: 0, rate: 0 }; m.set(key, g); }
        g.count++;
        if (r.respAuto === false) g.manual++;
    }
    const out = [...m.values()];
    out.forEach(g => { g.rate = g.count ? g.manual / g.count : 0; });
    return out.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));
}
/** 같은 날 업무 시간(분) — days: [{ id(날짜), workRecords:[{ task, member, duration }] }], isTarget(업무 이름) → bool.
 *  wage: { 이름: 시급 } 을 주면 인건비(원)도. @returns Map(날짜 → { minutes, cost }) */
export function taskMinutesByDay(days, isTarget, wage = null) {
    const out = new Map();
    for (const d of (days || [])) {
        if (!d || !d.id) continue;
        let minutes = 0, cost = 0;
        for (const r of (Array.isArray(d.workRecords) ? d.workRecords : [])) {
            if (!r || !isTarget(r.task)) continue;
            const m = Number(r.duration) || 0;
            minutes += m;
            if (wage) cost += (m / 60) * (Number(wage[r.member]) || 0);
        }
        if (minutes > 0) out.set(str(d.id), { minutes, cost: Math.round(cost) });
    }
    return out;
}
export const pct = (x) => (x == null ? '-' : `${(Math.round(x * 1000) / 10).toFixed(1)}%`);
