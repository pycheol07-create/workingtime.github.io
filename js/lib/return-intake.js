// === js/lib/return-intake.js — 교환반품 입고 스캔(return-intake.html, 2026-12-11 1차) 순수 함수 ===
// 반품 박스를 열 때 건(택배 한 개)마다 운송장 바코드(반품 송장번호)를 찍고, 든 상품을 바코드로 찍어 한 건으로 저장한다.
//   wb = 반품 송장번호(문서 이름·중복 기준), owb = 원운송장번호(택배사 반품 목록에서 찾음). 2026-12-23 전에는 라벨 사진 글자를 읽어 원운송장번호를 wb 에 적었다.
// 저장: ReturnParcels/{parcelIdOf(송장)} — 문서 이름에 송장번호를 넣지 않는다(16자리 hex). 한 건 = 송장 하나(같은 송장은 두 번 못 넣음).
//   칸 13개(PARCEL_KEYS) + owb·photos·fee·kd·slip(PARCEL_OPT_KEYS) — firestore.rules 'ReturnParcels' 의 rpShapeOk 와 같은 목록·모양(tests/return-intake.test.js · 규칙테스트.js).
//   보내는분은 가린 이름(maskName)만, 숫자는 넣지 않는다(전화번호가 섞이지 않게 — 규칙도 숫자를 막는다). 공급처·원가 칸은 없다.
//   expireAt(90일 뒤)는 TTL 정책용 — 콘솔에서 TTL 을 켜야 실제로 지워진다.
// 입고·불량을 합쳐 쓴 때(2026-12-21 오후 ~ 12-22, 앱 2026.12.21c~12.22)의 건은 v 2 — 줄마다 g 'n'(정상)|'d'(불량) + 불량 줄은 r 사유 id · rl 사유 이름 · m 메모 · rp 수선 · cl 분류.
//   2026-12-22 사용자 요청으로 다시 [입고]/[불량] 두 칸으로 나눴다 — 새 건은 v 1(g 없음). v 2 건은 읽기·지우기만 한다(입고 이력, 지울 때 불량 줄 defectPlan).
//   v 2 건을 입고 화면에서 고치면 불량 정보가 빠지므로 못 고친다(editableRow — 규칙도 v 를 못 내림).
import { fnv1a32 } from './product-bucket.js?v=842897a6efab-a72f5a26';
import { normBox, normCode, kstDate, DATE_RE, BOX_RE, CLS, REASON_ID_RE, LABEL_MAX, isRepair, normMemo, docOf as defectDocOf, lineDocIdOf } from './return-defect.js?v=5aabb4b09e8f-12214634';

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
export const SOURCES = Object.freeze(['scan', 'manual', 'ocr']);   // 줄을 어떻게 넣었나 — 카메라 바코드 / 입력·검색 / 반품서 글자(2026-12-23 전의 건에만)
export const PARCEL_KEYS = Object.freeze(['v', 'date', 'box', 'wb', 'sender', 'items', 'nItems', 'qty', 'createdAt', 'at', 'email', 'by', 'expireAt']);
// 있을 수도 없을 수도 있는 칸 — photos: 옛 건(2026-12-16 ~ 12-23)의 사진 이름(규칙이 새로 넣기·바꾸기를 막고 화면은 읽지 않는다)
//   owb: 원운송장번호(12자리, 모르면 ''). 새 건은 모를 때도 '' 로 꼭 넣는다 — 이 칸이 없으면 wb 에 원운송장번호를 적던 옛 건이다(2026-12-23 전)
export const PARCEL_OPT_KEYS = Object.freeze(['photos', 'owb', 'fee', 'kd', 'slip', 'ono']);
//   ono: 주문번호(2026-12-30) — 다른 택배사(타택배) 송장이라 택배사 목록으로 못 찾는 건에 사람이 적는다. 적은 건에만 있다(normOrderNo)
//   kd: 까대기불량으로 체크한 건(2026-12-29) — true 만 저장한다. 칸이 없음 = 아님(또는 이 기능 전의 건)
//   slip: 반품서가 들어 있는 건(2026-12-30) — kd 와 같은 방식(true 만). 엑셀은 이 칸으로 시트를 나눈다(return-intake-stats.js sheetsOf)
//   fee: 상자에 동봉된 교환반품비(원, 2026-12-29) — 칸이 없음 = 없거나 안 적음 · 0 = 동봉은 있는데 금액 모름 · 1~FEE_MAX = 금액. 화면·엑셀에는 0 을 내지 않는다(feeText)
export const FEE_MAX = 1000000;
export const ITEM_KEYS = Object.freeze(['c', 'n', 'o', 'q', 's']);

const str = (v) => (v == null ? '' : String(v));
const oneLine = (v) => str(v).normalize('NFC').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

// ───────── 송장번호 ─────────
/** 송장번호 → 숫자 12자리(공백·하이픈 무시). 모양이 틀리면 '' */
export function normWaybill(v) {
    const s = str(v).replace(/[\s\-‐‑‒–—−]/g, '');
    return WB_RE.test(s) ? s : '';
}
/**
 * 다른 택배사(타택배) 송장번호 — 영문·숫자 9~20자에 숫자가 8개 넘게(공백·하이픈 무시, 대문자로). CJ 모양(12자리)·상품코드(S…)는 '' .
 *   상품 바코드(13자리)도 이 모양이라 화면이 상품인지 먼저 보고, 사람이 맞다고 눌러야 송장으로 쓴다(js/return-intake.js)
 */
export function normOtherWb(v) {
    const s = str(v).replace(/[\s\-‐‑‒–—−]/g, '').toUpperCase();
    return /^[A-Z0-9]{9,20}$/.test(s) && !WB_RE.test(s) && !/^S\d+$/.test(s) && s.replace(/\D/g, '').length >= 8 ? s : '';
}
/** 저장할 수 있는 송장번호 — CJ 12자리 또는 타택배 */
export const normAnyWb = (v) => normWaybill(v) || normOtherWb(v);
// 주문번호 — firestore.rules rpShapeOk 의 ono 와 같은 글자(시험이 맞춰 본다). 전화번호 모양(0 으로 시작하는 숫자 9~12개)은 받지 않는다
export const ORDER_SRC = '[A-Za-z0-9][A-Za-z0-9-]{3,29}', PHONE_SRC = '0[0-9-]{8,14}';
const ORDER_RE = new RegExp(`^(?:${ORDER_SRC})$`), PHONE_RE = new RegExp(`^(?:${PHONE_SRC})$`);
/** 사람이 적은 주문번호 → 저장할 글자, 못 쓰는 모양이면 ''. 찍힌 상품코드(S123456)도 받지 않는다 */
export function normOrderNo(v) {
    const s = str(v).normalize('NFKC').replace(/\s+/g, '').replace(/[‐‑‒–—−]/g, '-');
    return ORDER_RE.test(s) && !PHONE_RE.test(s) && !/^S\d{4,12}$/i.test(s) && /\d/.test(s) ? s : '';
}
/** 숫자 12자리 → '0000-0000-0000'. 12자리가 아니면 받은 글자 그대로 */
export function fmtWaybill(v) {
    const n = normWaybill(v);
    return n ? `${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8)}` : str(v);
}
/** 입력 중인 글자 → 4자리마다 하이픈('12345' → '1234-5'). 숫자·하이픈이 아니거나 12자리를 넘으면 그대로 — 송장 칸에 찍은 상품 바코드(13자리)를 잘라 송장번호로 만들지 않게 */
export function fmtWaybillTyping(v) {
    const d = str(v).replace(/[\s-]/g, '');
    if (!/^\d*$/.test(d)) return str(v);
    if (d.length > 12) return d;   // 치는 동안 넣은 하이픈은 뺀다(바코드로 찾을 수 있게)
    return [d.slice(0, 4), d.slice(4, 8), d.slice(8, 12)].filter(Boolean).join('-');
}

/** 송장번호(12자리 또는 타택배) → 문서 이름 16자리 hex(fnv1a32 두 번). 송장번호를 이름에 드러내지 않는다. 모양이 틀리면 '' */
export function parcelIdOf(wb) {
    const n = normAnyWb(wb);
    if (!n) return '';
    const h = (s) => fnv1a32(s).toString(16).padStart(8, '0');
    return h('rp1:' + n) + h('rp2:' + n);
}

// ───────── 보내는분 ─────────
// 이름 뒤에 오는 전화번호·주소를 끊는다 — 숫자·괄호·'전화'·'주소'·'받는' 에서 자른다
// 표 칸 옆 다른 칸 글자(운송장·번호·주문)가 같은 줄에 이어 읽혀도 끊는다(2026-12-11)
const SENDER_CUT = /[0-9０-９(（]|tel|전\s*화|연\s*락|주\s*소|받\s*는|☎|[원윈웜월]?\s*운\s*송|송\s*장|번\s*호|주\s*문/i;
/** 보내는분 글자 정리 — 숫자부터 뒤는 버리고 한글·영문·* 만, 20자. 글자 사이 띄어쓰기만 있는 것(인식이 '테 * 트' 처럼 띄움)은 붙인다 */
export function cleanSender(v) {
    let s = oneLine(v);
    const cut = SENDER_CUT.exec(s);
    if (cut) s = s.slice(0, cut.index);
    s = s.replace(/＊/g, '*').replace(/[^가-힣A-Za-z* ]/g, ' ').replace(/\s+/g, ' ').trim();
    let toks = s.split(' ').filter(Boolean);
    // 표 칸 경계선(|)이 영문 I·l 로 읽혀 이름 앞뒤에 붙은 것 — 한글 이름이 있을 때만 뗀다
    if (toks.some(x => /[가-힣]/.test(x))) { toks = toks.filter(x => !/^[Il]+$/.test(x)); s = toks.join(' '); }
    if (toks.length > 1 && toks.every(x => Array.from(x).length <= 2)) s = toks.join('');
    return Array.from(s).slice(0, SENDER_MAX).join('');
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
/**
 * 사람이 직접 넣은 보내는분 — * 없이 딱 두 글자(홍동)면 첫·끝 글자로 보고 가운데에 *(홍*동). 그 밖은 normSender 그대로(2026-12-14 사용자 요청).
 *   글자 인식이 채운 값은 늘 * 가 있거나(홍*·홍*동) 한 글자라 이 규칙에 걸리지 않는다. 결과 모양은 규칙 SENDER_RE 안(첫 글자 + * + 끝 글자).
 */
export function typedSender(v) {
    const s = cleanSender(v).replace(/\s+/g, '');
    const ch = Array.from(s);
    if (ch.length === 2 && !s.includes('*')) return ch[0] + '*' + ch[1];
    return normSender(v);
}

// ───────── 상품 줄 ─────────
const clampQ = (q) => { const n = Math.trunc(Number(q)); return Number.isFinite(n) ? Math.min(Math.max(n, 1), ITEM_Q_MAX) : 1; };
/** 불량 칸(사유·수선·분류)이 쓸 만한가 — v 2 건의 불량 줄 읽기용 */
const defectOk = (x) => REASON_ID_RE.test(str(x.r)) && isRepair(x.rp) && CLS.some(c => c.id === x.cl);
/** 상품 줄 하나 정리 → {c,n,o,q,s}(+ v 2 건의 줄이면 g, 불량 줄은 r·rl·m·rp·cl). 상품코드 모양이 틀리면 null */
export function normItem(x) {
    if (!x || typeof x !== 'object') return null;
    const c = normCode(x.c);
    if (!c) return null;
    const it = {
        c,
        n: oneLine(x.n).slice(0, NAME_MAX),
        o: oneLine(x.o).slice(0, NAME_MAX),
        q: clampQ(x.q == null ? 1 : x.q),
        s: SOURCES.includes(x.s) ? x.s : 'manual',
    };
    if (x.g === 'n') it.g = 'n';
    else if (x.g === 'd' && defectOk(x)) {
        Object.assign(it, { g: 'd', r: str(x.r), rl: oneLine(x.rl).slice(0, LABEL_MAX) || '-', m: normMemo(x.m), rp: x.rp, cl: x.cl });
    }
    return it;
}
const stripGrade = ({ g, r, rl, m, rp, cl, ...rest }) => rest;   // 저장본(v 1)에는 정상·불량 칸을 넣지 않는다
/**
 * 줄 더하기 — 같은 상품코드가 있으면 수량 +1(넣은 방법은 처음 것 그대로). → { items(새 목록), ok, why }
 */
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
// ───────── 동봉(교환반품비) ─────────
const feeOk = (v) => Number.isInteger(v) && v >= 0 && v <= FEE_MAX;
/** 사람이 적은 금액 → 1~FEE_MAX 정수, 아니면 null. 숫자와 쉼표(끝의 '원')만 — 글자를 빼고 읽으면 찍힌 상품코드(S123456)가 금액이 된다 */
export function parseFee(v) {
    const t = str(v).normalize('NFKC').replace(/\s+/g, '').replace(/원$/, '');
    if (!/^[\d,]+$/.test(t)) return null;
    const n = Number(t.replace(/,/g, ''));
    return n >= 1 && feeOk(n) ? n : null;
}
/** 동봉 글자 — 없음(null) '' · 0 '금액 모름' · '5,000원' */
export const feeText = (fee) => (!feeOk(fee) ? '' : fee === 0 ? '금액 모름' : `${fee.toLocaleString('en-US')}원`);
/** 건 목록의 동봉 → { n(건수), sum(아는 금액 합), unknown(금액 모름 건수) } */
export function feeTotals(rows) {
    const t = { n: 0, sum: 0, unknown: 0 };
    for (const r of (Array.isArray(rows) ? rows : [])) if (r && feeOk(r.fee)) { t.n++; t.sum += r.fee; if (!r.fee) t.unknown++; }
    return t;
}
/** 상품 줄 비교용 글자 — 고치는 사이 다른 곳에서 상품을 바꿨는지(스캔 화면·데이터 관리 수정 창) */
export const itemsKey = (items) => JSON.stringify(items.map(x => [x.c, x.n, x.o, x.q, x.s]));
/** 줄 수량 합 */
export const itemsQty = (items) => (Array.isArray(items) ? items : []).reduce((s, it) => s + (Number(it && it.q) || 0), 0);

// ───────── 한 건 ─────────
export const ORDER_BAD = '주문번호는 영문·숫자·하이픈 4~30자로 적거나 비워 두세요(전화번호는 넣지 않습니다).';
/** 저장 전 검사 → 오류 글(없으면 '') */
export function checkParcel(x) {
    if (!x || typeof x !== 'object') return '입력이 없습니다.';
    if (!DATE_RE.test(str(x.date))) return '날짜가 이상합니다.';
    if (!BOX_RE.test(str(x.box))) return '박스번호를 먼저 적어 주세요(예: 10-4).';
    if (!normAnyWb(x.wb)) return '반품 송장번호 12자리를 넣어 주세요(0000-0000-0000).';
    if (str(x.owb).trim() && !normWaybill(x.owb)) return '원운송장번호는 12자리로 넣거나 비워 두세요.';
    if (str(x.ono).trim() && !normOrderNo(x.ono)) return ORDER_BAD;
    if (x.fee != null && !feeOk(x.fee)) return `동봉 금액은 1원부터 ${FEE_MAX.toLocaleString('en-US')}원까지입니다.`;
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
 * 저장할 칸(createdAt·at·expireAt 제외 — 화면이 serverTimestamp·Timestamp 를 넣는다). PARCEL_KEYS 중 10개 + owb(+ 동봉이 있으면 fee · 까대기불량이면 kd · 반품서가 있으면 slip · 주문번호를 적었으면 ono).
 * 검사(checkParcel)에 걸리면 Error 를 던진다 — 틀린 문서를 만들지 않게.
 */
export function parcelDocOf(x, { by = '', email = '' } = {}) {
    const err = checkParcel(x);
    if (err) throw new Error(err);
    const items = x.items.map(it => stripGrade(normItem(it)));
    return {
        v: 1,
        date: str(x.date),
        box: str(x.box),
        wb: normAnyWb(x.wb),
        owb: normWaybill(x.owb),
        sender: normSender(x.sender),
        items,
        nItems: items.length,
        qty: itemsQty(items),
        email: str(email).toLowerCase(),
        by: oneLine(by).slice(0, BY_MAX),
        ...(x.fee != null ? { fee: x.fee } : {}),
        ...(x.kd === true ? { kd: true } : {}),
        ...(x.slip === true ? { slip: true } : {}),
        ...(normOrderNo(x.ono) ? { ono: normOrderNo(x.ono) } : {}),
    };
}
/**
 * v 2 건(입고·불량을 합쳐 쓴 때)의 ReturnDefects 건 연결 줄 — 지금은 건을 지울 때만 쓴다(js/return-parcel-delete.js, newItems = []) → [{ id, data, qty }] — 수량이 바뀐 줄만(안 바뀐 줄은 쓰지 않는다).
 *   oldItems = 저장돼 있던 줄(새 건이면 []), newItems = 저장할 줄. 둘 다 불량 줄(g 'd')만 본다. 빠진 줄은 qty 0(이력은 0 줄을 숨김).
 *   ctx = { date, box, p(건 문서 id), by, email }. 건을 고쳐도 날짜·박스는 그대로다(화면 startEdit·규칙 — 박스는 줄 문서에서 못 바꿈).
 *   data = js/lib/return-defect.js docOf 칸 + p (qty·at 은 화면이 넣는다). 문서 이름은 lineDocIdOf.
 */
export function defectPlan(oldItems, newItems, ctx = {}) {
    const date = str(ctx.date), p = str(ctx.p), box = str(ctx.box);
    const keyed = (items) => {
        const m = new Map();
        for (const raw of (Array.isArray(items) ? items : [])) {
            const it = normItem(raw);
            if (!it || it.g !== 'd') continue;
            const id = lineDocIdOf({ date, code: it.c, p, cls: it.cl, reasonId: it.r, memo: it.m, repair: it.rp });
            const was = m.get(id);
            if (was) was.qty += it.q; else m.set(id, { id, it, qty: it.q });
        }
        return m;
    };
    const before = keyed(oldItems), after = keyed(newItems);
    const out = [];
    for (const id of new Set([...before.keys(), ...after.keys()])) {
        const a = before.get(id), b = after.get(id);
        const qty = b ? Math.min(b.qty, ITEM_Q_MAX) : 0;
        if (a && b && a.qty === qty) continue;
        const it = (b || a).it;
        const data = defectDocOf({ date, code: it.c, box, cls: it.cl, reasonId: it.r, reasonLabel: it.rl, memo: it.m, name: it.n, option: it.o, repair: it.rp },
            { by: ctx.by, email: ctx.email });
        out.push({ id, data: { ...data, p }, qty });
    }
    return out;
}
/** expireAt 시각(ms) = 기준 + 90일 */
export const expireAtMs = (ms = Date.now()) => Number(ms) + EXPIRE_DAYS * 86400000;

const tsMs = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));
/** 문서 → 화면 줄(모양이 틀리면 null). ret = 반품 송장번호 · orig = 원운송장번호(모르면 '') · old = wb 에 원운송장번호를 적던 옛 건(ret '') */
export function parcelRowOf(id, d) {
    if (!d || typeof d !== 'object') return null;
    const wb = normAnyWb(d.wb);
    if (!wb || !Array.isArray(d.items)) return null;
    const items = d.items.map(normItem).filter(Boolean);
    const old = d.owb === undefined;
    return {
        id: str(id), v: Number(d.v) || 1, date: str(d.date), box: str(d.box), wb, old, ret: old ? '' : wb, orig: old ? wb : normWaybill(d.owb), sender: str(d.sender),   // v 2 = 입고·불량을 합쳐 쓴 때의 건(줄에 g)
        items, nItems: items.length, qty: itemsQty(items), fee: feeOk(d.fee) ? d.fee : null, kd: d.kd === true, slip: d.slip === true, ono: normOrderNo(d.ono),
        email: str(d.email), by: str(d.by),
        createdMs: tsMs(d.createdAt), atMs: tsMs(d.at),
    };
}
/** 두 번호를 한 줄로(타택배는 '타택배 …') — '반품 0000-0000-0000 · 원 0000-0000-0000'(모르는 번호는 뺀다) */
export const wbPairText = (r) => [r && r.ret ? `${normOtherWb(r.ret) ? '타택배' : '반품'} ${fmtWaybill(r.ret)}` : '', r && r.orig ? `원 ${fmtWaybill(r.orig)}` : ''].filter(Boolean).join(' · ');
/** 고칠 수 있는 줄인가 — 같은 한국 날짜 + 처음 저장 뒤 36시간 안(저장 시각을 아직 모르면 같은 날짜만) */
export function editableRow(row, nowMs = Date.now()) {
    if (!row || row.date !== kstDate(nowMs) || Number(row.v) >= 2) return false;   // v 2(합친 화면에서 저장)는 불량 정보가 있어 여기서 못 고친다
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
