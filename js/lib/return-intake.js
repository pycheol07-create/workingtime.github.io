// === js/lib/return-intake.js — 교환반품 입고 스캔(return-intake.html, 2026-12-11 1차) 순수 함수 ===
// 반품 박스를 열 때 건(택배 한 개)마다 라벨을 찍어 송장번호·보내는분을 읽고, 든 상품을 바코드로 찍어 한 건으로 저장한다.
// 저장: ReturnParcels/{parcelIdOf(송장)} — 문서 이름에 송장번호를 넣지 않는다(16자리 hex). 한 건 = 송장 하나(같은 송장은 두 번 못 넣음).
//   칸 13개(PARCEL_KEYS) — firestore.rules 'ReturnParcels' 의 rpShapeOk 와 같은 목록·모양(tests/return-intake.test.js · 규칙테스트.js).
//   보내는분은 가린 이름(maskName)만, 숫자는 넣지 않는다(전화번호가 섞이지 않게 — 규칙도 숫자를 막는다). 공급처·원가 칸은 없다.
//   expireAt(90일 뒤)는 TTL 정책용 — 콘솔에서 TTL 을 켜야 실제로 지워진다.
// 반품서 OCR(3차) 자리: 반품서 사진 글자 → 상품 줄 후보(parseReturnSlip 같은 함수를 여기에 더한다). 그때 줄의 s = 'ocr'.
import { fnv1a32 } from './product-bucket.js?v=842897a6efab-a72f5a26';
import { normBox, normCode, kstDate, DATE_RE, BOX_RE } from './return-defect.js?v=74c524ba3ccd-6723f7de';

export { normBox, normCode, kstDate, DATE_RE, BOX_RE };

export const WB_RE = /^\d{12}$/;
export const SENDER_MAX = 20;
export const NAME_MAX = 200;
export const BY_MAX = 40;
export const ITEMS_MAX = 30;          // 한 건 상품 줄 수
export const ITEM_Q_MAX = 999;        // 한 줄 수량
export const QTY_MAX = 9999;          // 한 건 수량 합
export const EDIT_HOURS = 36;         // 처음 저장 뒤 고칠 수 있는 시간(규칙과 같은 값). 화면은 같은 날짜일 때만 [수정]
export const EXPIRE_DAYS = 90;        // expireAt = 처음 저장 + 90일
export const SOURCES = Object.freeze(['scan', 'manual', 'ocr']);   // 줄을 어떻게 넣었나 — 카메라 바코드 / 입력·검색 / 반품서 글자(3차)
export const PARCEL_KEYS = Object.freeze(['v', 'date', 'box', 'wb', 'sender', 'items', 'nItems', 'qty', 'createdAt', 'at', 'email', 'by', 'expireAt']);
export const ITEM_KEYS = Object.freeze(['c', 'n', 'o', 'q', 's']);
// 글자 인식 둘째 판(송장을 못 찾았을 때) — 숫자·하이픈·공백만
export const WB_WHITELIST = '0123456789- ';

const str = (v) => (v == null ? '' : String(v));
const oneLine = (v) => str(v).normalize('NFC').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

// ───────── 송장번호 ─────────
/** 송장번호 → 숫자 12자리(공백·하이픈 무시). 모양이 틀리면 '' */
export function normWaybill(v) {
    const s = str(v).replace(/[\s\-‐‑‒–—−]/g, '');
    return WB_RE.test(s) ? s : '';
}
/** 숫자 12자리 → '0000-0000-0000'. 12자리가 아니면 받은 글자 그대로 */
export function fmtWaybill(v) {
    const n = normWaybill(v);
    return n ? `${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8)}` : str(v);
}
/** 입력 중인 글자 → 숫자만 12자리까지 + 4자리마다 하이픈('12345' → '1234-5') */
export function fmtWaybillTyping(v) {
    const d = str(v).replace(/\D/g, '').slice(0, 12);
    return [d.slice(0, 4), d.slice(4, 8), d.slice(8, 12)].filter(Boolean).join('-');
}

// 숫자 자리에서 헷갈리는 글자(글자 인식) — O→0 · I/l/|→1 · S→5 · B→8
const CONF = { O: '0', o: '0', I: '1', l: '1', '|': '1', S: '5', B: '8' };
const G = '[0-9OoIl|SB]{4}';
const SEP = '(?:[ \\t]*[-‐‑‒–—−][ \\t]*|[ \\t]{1,2})?';
const WB_FIND = new RegExp(`(${G})${SEP}(${G})${SEP}(${G})`, 'g');
const DASH_BEFORE = /[0-9][ \t]*[-‐‑‒–—−][ \t]*$/;
const DASH_AFTER = /^[ \t]*[-‐‑‒–—−][ \t]*[0-9]/;
const ALNUM = /[0-9A-Za-z]/;
const LABEL_NEAR = /운\s*송\s*장|송\s*장/;

/**
 * 글자 인식 결과 → 송장번호 후보 [{wb(숫자 12자리), text('0000-0000-0000'), fixed(고친 글자 수), score}] (점수 높은 순, 최대 max개)
 * 정규식 \d{4}[-\s]?\d{4}[-\s]?\d{4} 에 숫자 자리 헷갈림 보정. 앞뒤에 숫자·영문이 붙은 것(더 긴 번호의 일부)은 뺀다.
 * 고친 글자가 3개를 넘으면 버린다. '운송장'·'송장' 글자가 같은 줄·윗줄에 있으면 점수를 더 준다. 자동 확정은 화면이 하지 않는다.
 */
export function parseWaybill(text, max = 5) {
    const t = str(text).normalize('NFC');
    const lines = t.split(/\r?\n/);
    const lineAt = (idx) => { let n = 0, acc = 0; for (; n < lines.length; n++) { acc += lines[n].length + 1; if (acc > idx) break; } return n; };
    const best = new Map();
    const re = new RegExp(WB_FIND.source, 'g');
    let m;
    while ((m = re.exec(t))) {
        const start = m.index, end = start + m[0].length;
        const before = t.slice(Math.max(0, start - 4), start), after = t.slice(end, end + 4);
        if ((start > 0 && ALNUM.test(t[start - 1])) || (end < t.length && ALNUM.test(t[end]))
            || DASH_BEFORE.test(before) || DASH_AFTER.test(after)) { re.lastIndex = start + 1; continue; }
        const raw = m[1] + m[2] + m[3];
        let fixed = 0;
        const wb = raw.replace(/[^0-9]/g, (ch) => { fixed++; return CONF[ch] || ch; });
        if (fixed > 3 || !WB_RE.test(wb)) { re.lastIndex = start + 1; continue; }
        const dashes = (m[0].match(/[-‐‑‒–—−]/g) || []).length;
        const ln = lineAt(start);
        const near = LABEL_NEAR.test(lines[ln] || '') || (ln > 0 && LABEL_NEAR.test(lines[ln - 1] || ''));
        const score = 10 + (dashes >= 2 ? 5 : dashes) + (near ? 8 : 0) - fixed * 2;
        const was = best.get(wb);
        if (!was || was.score < score) best.set(wb, { wb, text: fmtWaybill(wb), fixed, score });
    }
    return [...best.values()].sort((a, b) => (b.score - a.score) || a.wb.localeCompare(b.wb)).slice(0, max);
}

/** 송장번호(숫자 12자리) → 문서 이름 16자리 hex(fnv1a32 두 번). 송장번호를 이름에 드러내지 않는다. 모양이 틀리면 '' */
export function parcelIdOf(wb) {
    const n = normWaybill(wb);
    if (!n) return '';
    const h = (s) => fnv1a32(s).toString(16).padStart(8, '0');
    return h('rp1:' + n) + h('rp2:' + n);
}

// ───────── 보내는분 ─────────
// 이름 뒤에 오는 전화번호·주소를 끊는다 — 숫자·괄호·'전화'·'주소'·'받는' 에서 자른다
const SENDER_CUT = /[0-9０-９(（]|tel|전\s*화|연\s*락|주\s*소|받\s*는|☎/i;
const SENDER_LABEL = /보\s*내\s*는\s*(?:분|사\s*람|이)\s*[:：.\-]?\s*/;
/** 보내는분 글자 정리 — 숫자부터 뒤는 버리고 한글·영문·* 만, 20자. 글자 사이 띄어쓰기만 있는 것(인식이 '테 * 트' 처럼 띄움)은 붙인다 */
export function cleanSender(v) {
    let s = oneLine(v);
    const cut = SENDER_CUT.exec(s);
    if (cut) s = s.slice(0, cut.index);
    s = s.replace(/＊/g, '*').replace(/[^가-힣A-Za-z* ]/g, ' ').replace(/\s+/g, ' ').trim();
    const toks = s.split(' ').filter(Boolean);
    if (toks.length > 1 && toks.every(x => Array.from(x).length <= 2)) s = toks.join('');
    return Array.from(s).slice(0, SENDER_MAX).join('');
}
/** 글자 인식 결과 → 보내는분('보내는분 / 보내는 분 / 보내는사람' 줄 뒤 글자, 그 줄이 비면 다음 줄). 없으면 '' */
export function parseSender(text) {
    const lines = str(text).normalize('NFC').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const m = SENDER_LABEL.exec(lines[i]);
        if (!m) continue;
        let s = cleanSender(lines[i].slice(m.index + m[0].length));
        if (!s) {
            const next = (lines.slice(i + 1).find(x => x.trim()) || '');
            if (!/받\s*는/.test(next)) s = cleanSender(next);
        }
        if (s) return s;
    }
    return '';
}
/**
 * 이름 가리기 — * 가 이미 있어도 같은 규칙(2026-12-11 리뷰: '가나다 *'·'가*나다라마' 처럼 * 가 하나만 있어도 실명이 남았다).
 * 공백을 빼고, 앞뒤 * 를 떼고, 첫 글자·끝 글자만 남기고 가운데를 모두 * 로. 1자는 그대로 · 2자 홍길→홍* · 3자 이상 홍길동→홍*동.
 * 결과 모양 = 규칙 SENDER_RE(빈칸 | 한 글자 | 첫 글자 + * | 첫 글자 + *1~18 + 끝 글자). 숫자는 cleanSender 가 먼저 뺀다.
 */
export function maskName(v) {
    const s = oneLine(v).replace(/＊/g, '*').replace(/\s+/g, '').replace(/^\*+/, '');
    if (/^[^*]\*+$/u.test(s)) return Array.from(s)[0] + '*';   // 이미 '홍*' 모양(두 글자 가림) — 다시 저장해도 그대로
    const ch = Array.from(s.replace(/\*+$/, '')).slice(0, SENDER_MAX);
    if (!ch.length) return '';
    if (ch.length === 1) return ch[0];
    if (ch.length === 2) return ch[0] + '*';
    return ch[0] + '*'.repeat(ch.length - 2) + ch[ch.length - 1];
}
// 가린 보내는분 모양 — firestore.rules rpShapeOk 의 sender 정규식과 같은 글자(시험이 맞춰 본다). 숫자(반각·전각)·공백·* 는 첫·끝 글자가 될 수 없다
const SN = '[^0-9０-９* ]';   // 역슬래시 없이(규칙 글자와 똑같이 쓰려고) — 공백은 maskName 이 미리 뺀다
export const SENDER_RE_SRC = `|${SN}|${SN}[*]|${SN}[*]{1,18}${SN}`;
export const SENDER_RE = new RegExp(`^(?:${SENDER_RE_SRC})$`, 'u');
/** 저장할 보내는분 = 정리 → 가림 */
export const normSender = (v) => maskName(cleanSender(v));

// ───────── 상품 줄 ─────────
const clampQ = (q) => { const n = Math.trunc(Number(q)); return Number.isFinite(n) ? Math.min(Math.max(n, 1), ITEM_Q_MAX) : 1; };
/** 상품 줄 하나 정리 → {c,n,o,q,s}. 상품코드 모양이 틀리면 null */
export function normItem(x) {
    if (!x || typeof x !== 'object') return null;
    const c = normCode(x.c);
    if (!c) return null;
    return {
        c,
        n: oneLine(x.n).slice(0, NAME_MAX),
        o: oneLine(x.o).slice(0, NAME_MAX),
        q: clampQ(x.q == null ? 1 : x.q),
        s: SOURCES.includes(x.s) ? x.s : 'manual',
    };
}
/** 줄 더하기 — 같은 상품코드가 있으면 수량 +1(넣은 방법은 처음 것 그대로). → { items(새 목록), ok, why } */
export function addItem(items, x) {
    const list = (Array.isArray(items) ? items : []).map(it => ({ ...it }));
    const it = normItem({ ...x, q: 1 });
    if (!it) return { items: list, ok: false, why: '상품코드 모양이 이상합니다.' };
    const same = list.find(y => y.c === it.c);
    if (same) {
        if (same.q >= ITEM_Q_MAX) return { items: list, ok: false, why: `한 줄 수량은 ${ITEM_Q_MAX}개까지입니다.` };
        same.q += 1;
        return { items: list, ok: true, why: '' };
    }
    if (list.length >= ITEMS_MAX) return { items: list, ok: false, why: `한 건에 상품은 ${ITEMS_MAX}줄까지입니다.` };
    list.push(it);
    return { items: list, ok: true, why: '' };
}
/** 줄 수량 ± (1 아래·999 위로는 안 감) → 새 목록 */
export function bumpItem(items, idx, delta) {
    const list = (Array.isArray(items) ? items : []).map(it => ({ ...it }));
    if (list[idx]) list[idx].q = clampQ(list[idx].q + Number(delta || 0));
    return list;
}
/** 줄 빼기 → 새 목록 */
export const removeItem = (items, idx) => (Array.isArray(items) ? items : []).filter((_, i) => i !== idx).map(it => ({ ...it }));
/** 줄 수량 합 */
export const itemsQty = (items) => (Array.isArray(items) ? items : []).reduce((s, it) => s + (Number(it && it.q) || 0), 0);

// ───────── 한 건 ─────────
/** 저장 전 검사 → 오류 글(없으면 '') */
export function checkParcel(x) {
    if (!x || typeof x !== 'object') return '입력이 없습니다.';
    if (!DATE_RE.test(str(x.date))) return '날짜가 이상합니다.';
    if (!BOX_RE.test(str(x.box))) return '박스번호를 먼저 적어 주세요(예: 10-4).';
    if (!normWaybill(x.wb)) return '송장번호 12자리를 넣어 주세요(0000-0000-0000).';
    const items = Array.isArray(x.items) ? x.items : [];
    if (!items.length) return '상품을 하나 이상 넣어 주세요.';
    if (items.length > ITEMS_MAX) return `한 건에 상품은 ${ITEMS_MAX}줄까지입니다.`;
    for (const it of items) {
        const n = normItem(it);
        if (!n) return '상품코드 모양이 이상한 줄이 있습니다.';
        if (!Number.isInteger(it.q) || it.q < 1 || it.q > ITEM_Q_MAX) return `한 줄 수량은 1~${ITEM_Q_MAX}개입니다.`;
    }
    if (new Set(items.map(it => normCode(it.c))).size !== items.length) return '같은 상품이 두 줄 있습니다.';
    if (itemsQty(items) > QTY_MAX) return `한 건 수량은 ${QTY_MAX}개까지입니다.`;
    return '';
}
/**
 * 저장할 칸(createdAt·at·expireAt 제외 — 화면이 serverTimestamp·Timestamp 를 넣는다). PARCEL_KEYS 중 10개.
 * 검사(checkParcel)에 걸리면 Error 를 던진다 — 틀린 문서를 만들지 않게.
 */
export function parcelDocOf(x, { by = '', email = '' } = {}) {
    const err = checkParcel(x);
    if (err) throw new Error(err);
    const items = x.items.map(normItem);
    return {
        v: 1,
        date: str(x.date),
        box: str(x.box),
        wb: normWaybill(x.wb),
        sender: normSender(x.sender),
        items,
        nItems: items.length,
        qty: itemsQty(items),
        email: str(email).toLowerCase(),
        by: oneLine(by).slice(0, BY_MAX),
    };
}
/** expireAt 시각(ms) = 기준 + 90일 */
export const expireAtMs = (ms = Date.now()) => Number(ms) + EXPIRE_DAYS * 86400000;

const tsMs = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));
/** 문서 → 화면 줄(모양이 틀리면 null) */
export function parcelRowOf(id, d) {
    if (!d || typeof d !== 'object') return null;
    const wb = normWaybill(d.wb);
    if (!wb || !Array.isArray(d.items)) return null;
    const items = d.items.map(normItem).filter(Boolean);
    return {
        id: str(id), date: str(d.date), box: str(d.box), wb, sender: str(d.sender),
        items, nItems: items.length, qty: itemsQty(items),
        email: str(d.email), by: str(d.by),
        createdMs: tsMs(d.createdAt), atMs: tsMs(d.at),
    };
}
/** 고칠 수 있는 줄인가 — 같은 한국 날짜 + 처음 저장 뒤 36시간 안(저장 시각을 아직 모르면 같은 날짜만) */
export function editableRow(row, nowMs = Date.now()) {
    if (!row || row.date !== kstDate(nowMs)) return false;
    return !row.createdMs || nowMs - row.createdMs < EDIT_HOURS * 3600000;
}

// 박스번호 자연순 — '10-4' < '10-12' < '11-1' (js/lib/return-defect.js 와 같은 비교)
const boxCmp = (a, b) => str(a).localeCompare(str(b), 'ko', { numeric: true });
const byTime = (a, b) => (a.createdMs || Infinity) - (b.createdMs || Infinity) || a.wb.localeCompare(b.wb);
/** 박스별 묶음 [{box, parcels(저장 순), n(건수), qty(상품수)}] (박스 자연순) */
export function groupByBox(rows) {
    const m = new Map();
    for (const r of (Array.isArray(rows) ? rows : [])) {
        if (!r) continue;
        const g = m.get(r.box) || { box: r.box, parcels: [], n: 0, qty: 0 };
        g.parcels.push(r); g.n += 1; g.qty += r.qty;
        m.set(r.box, g);
    }
    const out = [...m.values()].sort((a, b) => boxCmp(a.box, b.box));
    out.forEach(g => g.parcels.sort(byTime));
    return out;
}
/** 하루 합계 { boxes(박스 수), parcels(건수), qty(상품 수량 합), lines(상품 줄 수) } */
export function dayTotals(rows) {
    const list = (Array.isArray(rows) ? rows : []).filter(Boolean);
    return {
        boxes: new Set(list.map(r => r.box)).size,
        parcels: list.length,
        qty: list.reduce((s, r) => s + r.qty, 0),
        lines: list.reduce((s, r) => s + r.items.length, 0),
    };
}

/** 상품정보 칸 — '상품명 [옵션] ×수량'(이름이 없으면 상품코드) */
export function itemText(it) {
    const name = str(it && it.n) || str(it && it.c);
    const o = str(it && it.o);
    return `${name}${o ? ` [${o}]` : ''} ×${Number(it && it.q) || 0}`;
}

export const EXPORT_HEAD = Object.freeze(['박스번호', '구분', '송장번호', '상품정보', '상품코드', '총 박스수량', '총 건수', '총 상품수']);
/**
 * 엑셀 표(머리 + 상품마다 한 줄). 한 건에 상품이 여럿이면 A~C(박스·보내는분·송장)를 줄마다 되풀이.
 * F~H(박스 수·건수·상품 수량 합)는 하루 합계 — 첫 줄에만. 순서 = 박스 자연순 → 저장 순 → 넣은 순.
 */
export function exportAoa(rows) {
    const out = [EXPORT_HEAD.slice()];
    const t = dayTotals(rows);
    for (const g of groupByBox(rows)) {
        for (const r of g.parcels) {
            for (const it of r.items) {
                const first = out.length === 1;
                out.push([r.box, r.sender, fmtWaybill(r.wb), itemText(it), it.c,
                    first ? t.boxes : '', first ? t.parcels : '', first ? t.qty : '']);
            }
        }
    }
    return out;
}
/** 파일 이름 */
export const exportFileName = (date) => `교환반품입고_${str(date)}.xlsx`;
