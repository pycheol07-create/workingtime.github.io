// === js/lib/return-defect.js — 교환반품 불량 기록(return-defect.html, 2026-12-10) 순수 함수 ===
// 휴대폰으로 불량 상품 바코드를 찍고 박스번호·분류·사유·수선 여부를 골라 기록 → 하루치를 지금 쓰는 엑셀과 같은 8열 + '수선' 열로 받는다.
// 저장: ReturnDefects/{date}_{code}_{8자리 hex} — 한 줄 = 날짜·박스·분류·사유·메모·수선 여부·상품코드가 같은 것. qty 는 increment(±1).
//   칸 14개(DOC_KEYS) + 수선 여부 repair(OPT_KEYS, 2026-12-11 2단계 — 'ok' 수선가능 | 'no' 수선불가) = 15칸.
//   옛 화면·옛 기록은 repair 칸이 없다(14칸 — 엑셀·이력에선 빈칸). firestore.rules rdShapeOk 가 14칸·15칸 둘 다 받는다(tests/return-defect.test.js · 규칙테스트.js).
//   입고·불량을 합쳐 쓴 때(2026-12-21 오후 ~ 12-22)의 줄은 입고 건을 저장할 때 같이 썼다 — 칸 p(건 문서 id) 를 더한 16칸, 문서 이름 lineDocIdOf, qty = 그 건 그 줄 수량.
//   다시 두 칸으로 나눈 뒤로는 새로 만들지 않는다(읽기·건 지울 때만). 새 줄은 [불량] 칸의 ±1 줄.
// 거래처 칸은 저장하지 않는다. 엑셀 받기를 관리자가 할 때만 원가 정보의 공급처(코드 AA9999 모양만)를 채운다 — 이름 모양 값은 넣지 않는다(CLAUDE.md 3절).
import { fnv1a32 } from './product-bucket.js?v=842897a6efab-a72f5a26';
import { isCodeLike, normHeader } from './sensitive-cols.js?v=e134acbb436b-50d4f3cd';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const CODE_RE = /^[A-Za-z0-9-]{1,40}$/;       // 문서 이름에 들어간다 — 규칙과 같은 글자
export const BOX_RE = /^[A-Za-z0-9-]{1,20}$/;
export const BOX_NONE = '박스번호 없음';   // 박스번호를 비우고 적은 불량 줄(box '')
export const BOX_BAD = '박스번호는 영문·숫자·하이픈 20자까지입니다(예: 10-4). 고치거나 비워 주세요.';
export const REASON_ID_RE = /^[a-z0-9_]{1,30}$/;
export const SUP_CODE_RE = /^[A-Z]{2}[0-9]{4}$/;    // js/lib/rework.js 와 같은 모양
export const MEMO_MAX = 60;
export const LABEL_MAX = 60;
export const NAME_MAX = 200;
export const BY_MAX = 40;
export const QTY_MAX = 9999;
export const REASONS_MAX = 30;
export const DOC_KEYS = Object.freeze(['v', 'date', 'code', 'box', 'cls', 'reasonId', 'reasonLabel', 'memo', 'name', 'option', 'qty', 'at', 'email', 'by']);
export const OPT_KEYS = Object.freeze(['repair']);   // 값이 있을 때만 들어가는 칸(옛 기록엔 없음)

// 수선 여부(2026-12-11 사용자 결정) — 사유를 누른 뒤 둘 중 하나를 눌러야 1개 기록된다
export const REPAIR = Object.freeze([
    Object.freeze({ id: 'ok', label: '수선가능' }),
    Object.freeze({ id: 'no', label: '수선불가' }),
]);
export const isRepair = (id) => REPAIR.some(r => r.id === id);
export const repairLabel = (id) => { const r = REPAIR.find(x => x.id === id); return r ? r.label : ''; };
// 수선 진행(2026-12-14 사용자 요청) — 수선가능 줄만. 칸 fix 가 없으면 '수선 전'. 데이터 관리 교환반품 이력에서 바꾼다(규칙: fix·at·email·by 만 바뀌는 update)
export const FIX = Object.freeze([
    Object.freeze({ id: 'todo', label: '수선 전' }),
    Object.freeze({ id: 'doing', label: '수선중' }),
    Object.freeze({ id: 'done', label: '수선완료' }),
]);
export const fixOf = (v) => (FIX.some(x => x.id === v) ? v : 'todo');
export const fixLabelOf = (id) => { const f = FIX.find(x => x.id === id); return f ? f.label : ''; };

export const CLS = Object.freeze([
    { id: 'ddm', label: '동대문' },
    { id: 'make', label: '제작(폐기)' },
]);
export const clsLabel = (id) => { const c = CLS.find(x => x.id === id); return c ? c.label : ''; };

// 사유 기본 목록 — 2026-11-30·12-01 불량파일(56줄)에 실제로 적힌 사유를 묶은 것. 관리자가 ReturnDefectSettings/main 으로 바꾼다(끄기만, 지우지 않음)
export const DEFAULT_REASONS = Object.freeze([
    { id: 'r_dirty', label: '오염', on: true },
    { id: 'r_pull', label: '올나감', on: true },
    { id: 'r_stain', label: '얼룩·이염', on: true },
    { id: 'r_size', label: '실측 불량', on: true },
    { id: 'r_sew', label: '봉제 불량', on: true },
    { id: 'r_hole', label: '구멍', on: true },
    { id: 'r_fabric', label: '원단 불량', on: true },
    { id: 'r_closure', label: '단추·지퍼 불량', on: true },
    { id: 'r_wash', label: '워싱 불량', on: true },
    { id: 'r_asym', label: '양쪽 길이·너비 다름', on: true },
    { id: 'r_etc', label: '기타', on: true },
].map(o => Object.freeze(o)));
export const ETC_ID = 'r_etc';

const str = (v) => (v == null ? '' : String(v));
const oneLine = (v) => str(v).normalize('NFC').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/** 설정 문서 → 사유 목록. 모양이 틀린 항목은 버리고, 쓸 만한 것이 없으면 기본값 */
export function settingsOf(data) {
    const raw = data && Array.isArray(data.reasons) ? data.reasons : null;
    if (!raw) return { reasons: DEFAULT_REASONS.map(o => ({ ...o })) };
    const seen = new Set();
    const out = [];
    for (const r of raw) {
        if (!r || typeof r !== 'object') continue;
        const id = str(r.id), label = oneLine(r.label).slice(0, LABEL_MAX);
        if (!REASON_ID_RE.test(id) || !label || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, label, on: r.on !== false });
        if (out.length >= REASONS_MAX) break;
    }
    return { reasons: out.length ? out : DEFAULT_REASONS.map(o => ({ ...o })) };
}

/** 박스번호 — 앞뒤 공백·가운데 공백 없앰, 영문은 대문자, 긴 줄표·물결은 '-'. 모양이 틀리면 '' */
export function normBox(v) {
    const s = oneLine(v).replace(/\s+/g, '').replace(/[‐-―−~～_]/g, '-').toUpperCase();
    return BOX_RE.test(s) ? s : '';
}
/** 메모 — 한 줄, MEMO_MAX 자 */
export const normMemo = (v) => oneLine(v).slice(0, MEMO_MAX);
/** 상품코드 — 공백 없앰, 대문자. 모양이 틀리면 '' */
export function normCode(v) {
    const s = oneLine(v).replace(/\s+/g, '').toUpperCase();
    return CODE_RE.test(s) ? s : '';
}

/** 한국 날짜 YYYY-MM-DD (ms 기준) */
export function kstDate(ms = Date.now()) {
    const d = new Date(Number(ms) + 9 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
}

/** 한 줄의 문서 이름 — 날짜·상품코드가 보이고, 박스·분류·사유·메모(·수선 여부)는 해시 8자리.
 *  수선 여부는 값이 있을 때만 해시에 넣는다 — 없으면 옛 이름과 같다(옛 줄 ±1 이 그대로 같은 문서로, tests 고정값) */
export function docIdOf({ date, code, box, cls, reasonId, memo, repair }) {
    const parts = [box, cls, reasonId, memo].map(str);
    if (isRepair(repair)) parts.push(repair);
    const h = fnv1a32(parts.join('\u0001')).toString(16).padStart(8, '0');
    return `${date}_${code}_${h}`;
}

// 건 연결 줄(2026-12-21 입고·불량 합치기) — 입고 건(ReturnParcels) 안 불량 줄마다 한 문서. 칸 p = 그 건 문서 id(parcelIdOf, 16자리 hex).
//   qty 는 그 건 그 줄 수량 그대로(increment 아님 — 건을 저장할 때 같은 transaction 에서 씀). 송장번호·보내는분은 복사하지 않는다(p 로 이어 읽음).
export const PARCEL_ID_RE = /^[0-9a-f]{16}$/;
/** 건 연결 줄의 문서 이름 — 날짜·상품코드 + 해시('p1'·건 id·분류·사유·메모·수선 여부). 박스는 넣지 않는다(건 박스를 고쳐도 같은 문서) */
export function lineDocIdOf({ date, code, p, cls, reasonId, memo, repair }) {
    const h = fnv1a32(['p1', p, cls, reasonId, normMemo(memo), repair].map(str).join('\u0001')).toString(16).padStart(8, '0');
    return `${date}_${code}_${h}`;
}

/** 기록 입력 검사 → 오류 글(없으면 ''). needRepair = 수선 여부까지 골라야 함(기록 직전).
 *  사유를 누른 순간(수선 여부 묻기 전)은 needRepair 없이 — 박스·분류·메모가 틀리면 묻지 않고 바로 안내 */
export function checkEntry(x, { needRepair = false } = {}) {
    if (!DATE_RE.test(str(x && x.date))) return '날짜가 이상합니다.';
    if (!CODE_RE.test(str(x.code))) return '상품코드 모양이 이상합니다(영문·숫자·하이픈 40자까지).';
    if (str(x.box) && !BOX_RE.test(str(x.box))) return BOX_BAD;   // 비워도 된다(2026-12-29 사용자 요청) — 입고는 필수(lib/return-intake.js checkParcel)
    if (!CLS.some(c => c.id === x.cls)) return '분류(동대문/제작)를 골라 주세요.';
    if (!REASON_ID_RE.test(str(x.reasonId))) return '사유를 골라 주세요.';
    if (x.reasonId === ETC_ID && !normMemo(x.memo)) return '기타는 메모에 사유를 적어 주세요.';
    if (needRepair ? !isRepair(x.repair) : (x.repair != null && x.repair !== '' && !isRepair(x.repair))) return '수선 여부(수선가능/수선불가)를 골라 주세요.';
    return '';
}

/** 저장할 칸(qty·at 제외 — 화면이 increment·serverTimestamp 를 넣는다). DOC_KEYS 중 12개 + 수선 여부(ok|no 일 때만).
 *  repair 가 없으면 칸을 만들지 않는다 — 옛 14칸 줄을 ±1(merge) 해도 빈 repair 칸이 생기지 않게 */
export function docOf(x, { by = '', email = '' } = {}) {
    const d = {
        v: 1,
        date: str(x.date),
        code: str(x.code),
        box: str(x.box),
        cls: str(x.cls),
        reasonId: str(x.reasonId),
        reasonLabel: oneLine(x.reasonLabel).slice(0, LABEL_MAX) || '-',
        memo: normMemo(x.memo),
        name: oneLine(x.name).slice(0, NAME_MAX),
        option: oneLine(x.option).slice(0, NAME_MAX),
        email: str(email).toLowerCase(),
        by: oneLine(by).slice(0, BY_MAX),
    };
    if (isRepair(x.repair)) d.repair = x.repair;
    return d;
}

/** 문서 데이터 → 화면 줄(모양이 틀리면 null) */
export function rowOf(id, d) {
    if (!d || typeof d !== 'object') return null;
    const qty = Number(d.qty);
    if (!Number.isInteger(qty)) return null;
    return {
        id: str(id), date: str(d.date), code: str(d.code), box: str(d.box), cls: str(d.cls),
        reasonId: str(d.reasonId), reasonLabel: str(d.reasonLabel), memo: str(d.memo),
        name: str(d.name), option: str(d.option), qty, email: str(d.email), by: str(d.by),
        repair: isRepair(d.repair) ? d.repair : '',   // 옛 기록·이상값은 빈칸
        fix: d.repair === 'ok' ? fixOf(d.fix) : '',   // 수선 진행(2026-12-14 — 수선가능 줄만 todo·doing·done, 칸이 없으면 todo)
        p: PARCEL_ID_RE.test(str(d.p)) ? str(d.p) : '',   // 입고 건 연결(2026-12-21) — 옛 줄은 빈칸
        atMs: d.at && typeof d.at.toMillis === 'function' ? d.at.toMillis() : 0,
    };
}

/** 수량 0 인 줄(되돌린 것)은 숨긴다 */
export const visibleRows = (rows) => (rows || []).filter(r => r && r.qty > 0);

// 박스번호 자연순 — '10-4' < '10-12' < '11-1'
const boxCmp = (a, b) => str(a).localeCompare(str(b), 'ko', { numeric: true });
/** 엑셀 순서: 박스 → 분류(동대문 먼저) → 상품명 → 옵션 → 사유 → 수선(가능·불가·빈칸) */
export function sortRows(rows) {
    const ci = (id) => { const i = CLS.findIndex(c => c.id === id); return i < 0 ? 9 : i; };
    const ri = (id) => { const i = REPAIR.findIndex(c => c.id === id); return i < 0 ? 9 : i; };
    return [...(rows || [])].sort((a, b) => boxCmp(a.box, b.box) || ci(a.cls) - ci(b.cls)
        || a.name.localeCompare(b.name, 'ko') || a.option.localeCompare(b.option, 'ko')
        || a.reasonLabel.localeCompare(b.reasonLabel, 'ko') || ri(a.repair) - ri(b.repair) || a.code.localeCompare(b.code));
}

/** 상세 사유 — '사유' 또는 '사유 / 메모'(기타는 메모만) */
export function detailText(r) {
    const memo = str(r && r.memo);
    if (r && r.reasonId === ETC_ID) return memo || str(r.reasonLabel);
    return memo ? `${str(r.reasonLabel)} / ${memo}` : str(r && r.reasonLabel);
}

/** 옵션 칸 — 지금 엑셀처럼 [옵션]. 이미 [ ] 로 싸여 있으면 그대로 */
export const optionCell = (o) => { const s = str(o).trim(); return !s ? '' : (/^\[.*\]$/.test(s) ? s : `[${s}]`); };

// 앞 8열은 지금 쓰는 불량파일 그대로, 수선 여부는 맨 끝 9번째(2026-12-11 사용자 결정 — 옛 기록은 빈칸)
export const EXPORT_HEAD =Object.freeze(['분류', '거래처', '상품명', '옵션', '상품코드', '수량', '박스번호', '상세 사유', '수선']);

/** 엑셀 표(머리 + 줄). supOf(code) → 공급처 코드 또는 '' (관리자가 아니면 null — 거래처 빈칸). 코드 모양(AA9999)이 아니면 넣지 않는다 */
export function exportAoa(rows, supOf = null) {
    const out = [EXPORT_HEAD.slice()];
    for (const r of sortRows(visibleRows(rows))) {
        let sup = '';
        if (typeof supOf === 'function') {
            const s = str(supOf(r.code)).trim();
            if (SUP_CODE_RE.test(s)) sup = s;
        }
        out.push([clsLabel(r.cls), sup, r.name, optionCell(r.option), r.code, r.qty, r.box, detailText(r), repairLabel(r.repair)]);
    }
    return out;
}

/** 파일 이름 */
export const exportFileName = (date) => `교환반품불량_${str(date)}.xlsx`;

/** 오늘 목록 요약 — 박스별 수량 합 [{box, qty, lines}] (박스 자연순) */
export function boxSummary(rows) {
    const m = new Map();
    for (const r of visibleRows(rows)) {
        const x = m.get(r.box) || { box: r.box, qty: 0, lines: 0 };
        x.qty += r.qty; x.lines += 1;
        m.set(r.box, x);
    }
    return [...m.values()].sort((a, b) => boxCmp(a.box, b.box));
}

// ───────── 박스번호 겹침(2026-12-21 사용자 요청) ─────────
// 입고(ReturnParcels 줄)·불량(ReturnDefects 줄) 둘 다 쓴다 — 오늘 줄 중 같은 박스에 다른 계정(email)이 넣은 것.
//   입고 줄은 건마다 qty ≥ 1, 불량 줄은 qty 0(되돌림)이면 뺀다. 불량 줄의 email 은 마지막에 고친 사람(merge)이다.
//   key = 다른 계정 목록 — 새 사람이 같은 박스에 들어오면 key 가 바뀌어 다시 묻는다. 이메일은 화면에 내지 않는다(이름만).
export function othersInBox(rows, box, myEmail) {
    const b = str(box), me = str(myEmail).trim().toLowerCase();
    if (!b || !me) return null;
    const names = [], emails = new Set();
    let n = 0, qty = 0;
    for (const r of (Array.isArray(rows) ? rows : [])) {
        if (!r || str(r.box) !== b) continue;
        const em = str(r.email).trim().toLowerCase();
        const q = Number(r.qty);
        if (!em || em === me || !Number.isInteger(q) || q <= 0) continue;
        n += 1; qty += q;
        if (!emails.has(em)) { emails.add(em); names.push(oneLine(r.by).slice(0, BY_MAX) || '이름 없는 계정'); }
    }
    return n ? { names, n, qty, key: [...emails].sort().join(',') } : null;
}
/** 묻는 글 — kind 'intake'(건) | 'defect'(불량 개수) */
export function boxShareText(box, o, kind) {
    if (!o) return '';
    const who = o.names.length > 3 ? `${o.names.slice(0, 3).join('·')} 외 ${o.names.length - 3}명` : o.names.join('·');
    const what = kind === 'intake' ? `${o.n}건(상품 ${o.qty}개)을 넣었습니다` : `불량 ${o.qty}개를 기록했습니다`;
    return `${str(box)} 박스에 오늘 ${who}님이 이미 ${what}.\n같은 박스를 나눠 작업하는 거면 [같은 박스 맞음], 다른 박스면 [박스번호 바꾸기]를 눌러 주세요.`;
}

/**
 * 박스 묻기 — 같은 날·같은 박스·같은 다른 계정 목록이면 한 번만 묻는다([같은 박스 맞음]을 기억). 화면이 confirm(글 → Promise<bool>)을 넘긴다.
 * 묻는 중에 또 부르면(박스 칸 바꿈 + 저장) 창을 하나만 띄운다. 반환: ask(box) → Promise<bool>(true = 그대로 진행)
 */
export function boxGate({ rows, me, date, kind, confirm }) {
    const ok = new Set();
    let pending = null;
    const ask = (box) => {
        const o = othersInBox(rows(), box, me());
        if (!o) return Promise.resolve(true);
        const k = `${str(date())}|${str(box)}|${o.key}`;
        if (ok.has(k)) return Promise.resolve(true);
        if (pending) return pending.k === k ? pending.p : pending.p.then(() => ask(box));
        const p = Promise.resolve().then(() => confirm(boxShareText(box, o, kind)))
            .then((yes) => { if (yes) ok.add(k); return !!yes; }, () => false)
            .finally(() => { if (pending && pending.p === p) pending = null; });
        pending = { k, p };
        return p;
    };
    return ask;
}

// ───────── 분류 자동 고르기(2026-12-11 사용자 결정) ─────────
// 로케이션관리(Locations ZONE_*) 자리의 엑셀 '공급처' 열로 정한다 — 공급처 코드 모양(AA9999, SUP_CODE_RE)이면 제작,
//   코드 같지만 그 모양이 아닌 것(숫자 섞인 영숫자, sensitive-cols isCodeLike — 이름일 수도 있음)은 모름,
//   그 밖의 글자(동대문 거래처 이름 — 저장 때 뒤쪽 절반이 * 로 가려져 있음)면 동대문. 빈칸·열 없음은 모름('').
//   그 자리 엑셀 행의 '바코드'(= 상품코드) 가 자리 code 와 다르면 그 행은 쓰지 않는다 — 선지정 해제 뒤 옛 행이 남은 자리(rawDataStr 은 안 지워짐).
//   값은 분류 판정에만 쓰고 화면·저장·엑셀에 내지 않는다(CLAUDE.md 3절). 한 코드가 자리마다 다르게 나오면 모름.
/** 자리 한 칸의 엑셀 행(rawData) → 'make' | 'ddm' | '' */
export function clsOfRaw(rd) {
    if (!rd || typeof rd !== 'object') return '';
    for (const [k, v] of Object.entries(rd)) {
        if (normHeader(k) !== '공급처') continue;
        const s = str(v).trim();
        if (!s) return '';
        if (SUP_CODE_RE.test(s)) return 'make';
        return isCodeLike(s) ? '' : 'ddm';
    }
    return '';
}

const MIXED = '?';
/** ZONE_* 문서 data 목록 → Map(상품코드 → 'make'|'ddm'|'?'(자리마다 다름)). more(한 자리 여러 상품) 줄은 엑셀 행이 없어 건너뛴다 */
export function clsMapFromZones(zoneDatas) {
    const m = new Map();
    for (const z of (Array.isArray(zoneDatas) ? zoneDatas : [])) {
        if (!z || typeof z !== 'object') continue;
        for (const id in z) {
            const o = z[id];
            if (!o || typeof o !== 'object') continue;
            const code = str(o.code).trim();
            if (!code || code === id) continue;           // 빈 자리(코드 칸에 자리 id)
            let rd = o.rawData;
            if (typeof o.rawDataStr === 'string' && o.rawDataStr) { try { rd = JSON.parse(o.rawDataStr); } catch (_) { rd = null; } }
            const bc = rd && typeof rd === 'object' ? str(rd['바코드']).trim() : '';
            if (bc && bc !== code) continue;              // 다른 상품의 옛 행
            const c = clsOfRaw(rd);
            if (!c) continue;
            const was = m.get(code);
            m.set(code, !was || was === c ? c : MIXED);
        }
    }
    return m;
}

/** 고른 상품의 분류 — 그 옵션 코드로 먼저, 없으면 같은 상품 다른 옵션들(sibs)이 모두 같은 분류일 때 그것. 모르면 '' */
export function clsForCode(map, code, sibs = []) {
    if (!map || typeof map.get !== 'function') return '';
    const own = map.get(str(code));
    if (own) return own === MIXED ? '' : own;
    const set = new Set();
    for (const s of (Array.isArray(sibs) ? sibs : [])) { const c = map.get(str(s)); if (c) set.add(c); }
    return set.size === 1 && !set.has(MIXED) ? [...set][0] : '';
}
