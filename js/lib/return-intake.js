// === js/lib/return-intake.js — 교환반품 입고 스캔(return-intake.html, 2026-12-11 1차) 순수 함수 ===
// 반품 박스를 열 때 건(택배 한 개)마다 라벨을 찍어 송장번호·보내는분을 읽고, 든 상품을 바코드로 찍어 한 건으로 저장한다.
// 저장: ReturnParcels/{parcelIdOf(송장)} — 문서 이름에 송장번호를 넣지 않는다(16자리 hex). 한 건 = 송장 하나(같은 송장은 두 번 못 넣음).
//   칸 13개(PARCEL_KEYS) + 선택 칸 photos(2026-12-16) — firestore.rules 'ReturnParcels' 의 rpShapeOk 와 같은 목록·모양(tests/return-intake.test.js · 규칙테스트.js).
//   보내는분은 가린 이름(maskName)만, 숫자는 넣지 않는다(전화번호가 섞이지 않게 — 규칙도 숫자를 막는다). 공급처·원가 칸은 없다.
//   expireAt(90일 뒤)는 TTL 정책용 — 콘솔에서 TTL 을 켜야 실제로 지워진다.
// 사진(2026-12-16): photos = 다 올라간 사진의 파일 이름 목록(['l_…jpg', 's_…jpg'], 앞 글자 l 송장 · s 반품서). 파일은 Storage returnParcels/{문서 id}/ 에
//   원본(긴 변 3200 까지)과 작은 사본(이름 끝 _t) — 이름·경로에 송장번호·보내는분을 넣지 않는다. 올리기·받기는 js/return-photos.js.
//   파일은 저절로 지워지지 않는다 — 버킷 수명주기 규칙(returnParcels/ 90일)을 콘솔에서 켜야 실제로 지워진다(2026-12-16 현재 안 켬).
// 반품서(교환반품서) 사진 글자 → 상품 줄(parseSlipLines, 2026-12-11). 그 줄의 s = 'ocr'. 상품 DB 에 있는 코드만, 이름·옵션은 DB 값.
// 입고·불량 합치기(2026-12-21 사용자 결정): 줄마다 g 'n'(정상)|'d'(불량) — 불량 줄은 r 사유 id · rl 사유 이름 · m 메모 · rp 수선 'ok'|'no' · cl 분류 'ddm'|'make'.
//   저장본은 모든 줄에 g 가 있다(작성 중 '사유 미선택' 줄만 없음 — 저장을 막는다). 이 기능 전 저장된 건(g 없음)은 정상으로 읽는다(parcelRowOf).
//   한 건 안 같은 상품이라도 정상·불량·사유가 다르면 줄을 나눈다(줄 키 lineKey). 불량 줄은 건을 저장하는 transaction 에서 ReturnDefects 건 연결 줄로도 쓴다(defectPlan).
import { fnv1a32 } from './product-bucket.js?v=842897a6efab-a72f5a26';
import { normBox, normCode, kstDate, DATE_RE, BOX_RE, CLS, REASON_ID_RE, ETC_ID, LABEL_MAX, isRepair, normMemo, docOf as defectDocOf, lineDocIdOf } from './return-defect.js?v=ff3355ae6eed-bbbeca0d';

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
export const PARCEL_OPT_KEYS = Object.freeze(['photos']);   // 있어도 되고 없어도 되는 칸 — 만들 때는 넣지 않고 사진이 다 올라간 뒤 화면이 이름을 더한다
export const ITEM_KEYS = Object.freeze(['c', 'n', 'o', 'q', 's', 'g']);          // 저장본 정상 줄의 칸
export const ITEM_DEFECT_KEYS = Object.freeze(['r', 'rl', 'm', 'rp', 'cl']);     // 불량 줄에만 더 붙는 칸
export const GRADES = Object.freeze(['n', 'd']);
// 건 문서 판(2026-12-21 리뷰) — 2 = 줄마다 g(정상/불량) 칸이 있는 판. 규칙이 v 를 내리지 못하게 하고, v 2 건은 첫 줄에 g 가 있어야 받는다
//   (배포 전에 연 옛 탭은 g 를 떼고 v 를 안 보내므로 v 2 건을 고치지 못한다 — 불량 줄이 사라져 이력에 고칠 수 없는 줄이 남지 않게).
export const PARCEL_V = 2;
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
// '원운송장번호' 라벨(2026-12-11 사용자 실사 — 메인 송장이 아니라 라벨 오른쪽에 작게 있는 원운송장번호를 넣는다).
//   글자 인식이 헷갈리는 모양도 받는다: 원/윈/웜/월 + (운)송장·운장, 글자 사이 띄어쓰기('원 운 송 장', '원송장', '윈운송장', '원운장')
//   앞에 한글·숫자·쉼표가 붙은 '원' 은 라벨이 아니다(3,000원 운송장번호 · 수원\n운송장 — 2026-12-11 리뷰). 숫자 뒤 띄어쓰기 하나(3,000 원)도 같다.
//   글자 사이에 줄바꿈은 안 받는다.
const ORIG_LABEL = /(?<![가-힣0-9,])(?<![0-9,][ \t])[원윈웜월][ \t]*(?:운[ \t]*[송솜숑]?|[송솜숑])[ \t]*장/g;
export const ORIG_BONUS = 30;

/**
 * 글자 인식 결과 → 송장번호 후보 [{wb(숫자 12자리), text('0000-0000-0000'), fixed(고친 글자 수), score, orig}] (점수 높은 순, 최대 max개)
 * 정규식 \d{4}[-\s]?\d{4}[-\s]?\d{4} 에 숫자 자리 헷갈림 보정. 앞뒤에 숫자·영문이 붙은 것(더 긴 번호의 일부)은 뺀다.
 * 고친 글자가 3개를 넘으면 버린다. '운송장'·'송장' 글자가 같은 줄·윗줄에 있으면 점수를 더 준다.
 * orig = '원운송장(번호)' 라벨 바로 뒤의 번호 — 같은 줄 라벨 뒤, 또는 라벨 바로 다음 줄(빈 줄은 건너뜀)의 첫 번호(라벨 하나가 번호 하나만 가진다).
 *   그 번호 앞(같은 줄)에 메인 '운송장(번호)' 라벨이 따로 있으면 메인 송장이라 orig 가 아니다(원운송장 번호를 못 읽었을 때 메인이 가져가지 않게).
 *   orig 는 ORIG_BONUS 만큼 점수를 더 받는다. 자동으로 칸에 넣는 것은 pickWaybill 이 정한다(orig 일 때만).
 */
export function parseWaybill(text, max = 5) {
    const t = str(text).normalize('NFC');
    const lines = t.split(/\r?\n/);
    const lineAt = (idx) => { let n = 0, acc = 0; for (; n < lines.length; n++) { acc += lines[n].length + 1; if (acc > idx) break; } return n; };
    const found = [];   // 받은 번호 {wb, fixed, score, start, ln}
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
        let up = ln - 1;   // 바로 윗줄 — 빈 줄은 건너뜀(psm 11 은 낱말 사이에 빈 줄을 넣는다, 12/14 리뷰)
        while (up >= 0 && !lines[up].trim()) up--;
        const near = LABEL_NEAR.test(lines[ln] || '') || (up >= 0 && LABEL_NEAR.test(lines[up] || ''));
        const score = 10 + (dashes >= 2 ? 5 : dashes) + (near ? 8 : 0) - fixed * 2;
        found.push({ wb, fixed, score, start, ln, orig: false, near, d: dashes, n: 1 });
    }
    // 원운송장 라벨마다 그 뒤 첫 번호(같은 줄 또는 바로 다음 줄)를 orig 로
    const ore = new RegExp(ORIG_LABEL.source, 'g');
    const lineStart = (n) => { let acc = 0; for (let i = 0; i < n; i++) acc += lines[i].length + 1; return acc; };
    const mainBefore = (x, from) => {   // 번호 앞 글자(같은 줄이면 원운송장 라벨 뒤부터)에 원운송장이 아닌 '운송장'·'송장' 라벨이 있나
        const pre = t.slice(from, x.start).replace(new RegExp(ORIG_LABEL.source, 'g'), ' ');
        return LABEL_NEAR.test(pre);
    };
    let o;
    while ((o = ore.exec(t))) {
        const end = o.index + o[0].length, ln = lineAt(o.index);
        let next = ln + 1;
        while (next < lines.length && !lines[next].trim()) next++;
        const f = found.find(x => x.start >= end && (x.ln === ln || x.ln === next));
        if (f && !f.orig && !mainBefore(f, f.ln === ln ? end : lineStart(f.ln))) { f.orig = true; f.score += ORIG_BONUS; }
    }
    const cnt = new Map();
    for (const x of found) cnt.set(x.wb, (cnt.get(x.wb) || 0) + 1);
    for (const x of found) x.n = cnt.get(x.wb);
    return mergeWaybill(found, [], max);
}

/**
 * 원운송장 라벨 글자를 못 읽었을 때 오른쪽 확대 판의 후보로 원운송장번호 짐작(2026-12-14 실사 — 라벨 글자 '원운송장번호' 는 아주 작아 자주 못 읽는다).
 * right = 라벨 오른쪽 판 후보, others = 다른 판 후보. 라벨 오른쪽에는 원운송장번호가 두 번(라벨 아래·바코드 옆) 찍히고 메인 송장번호는 왼쪽 위에 있다.
 *   오른쪽 판에서 하이픈 모양(0000-0000-0000)으로 두 번 이상 읽힌 번호가 딱 하나면 그것. 한 번만 읽힌 번호는 짐작하지 않는다
 *   (12/14 시험: 라벨 영역을 좁게 잡으면 오른쪽 판에 메인 송장번호가 한 번 들어와 그걸 넣었다).
 *   다른 판에서 읽힌 번호·메인 '운송장' 라벨 옆에서 읽힌 번호(near)는 뺀다. 이미 orig 가 있으면 그대로. → 고른 번호를 orig 로 표시한 right 사본
 */
export function guessOrig(right, others = []) {
    const list = (Array.isArray(right) ? right : []).map(x => ({ ...x }));
    if (list.some(x => x.orig) || (others || []).some(x => x && x.orig)) return list;
    // 다른 판(전체 판)에서 읽힌 번호는 모두 뺀다 — 원운송장은 글씨가 작아 전체 판에서 거의 안 읽히고, 거기서 읽힌 번호는 대개 큰 메인 송장번호다
    //   (12/14 리뷰: 라벨 글자 '운송장번호' 가 다른 줄에 떨어져 near 가 안 붙으면 메인 번호가 짐작으로 자동 입력됐다)
    const main = new Set((others || []).filter(Boolean).map(x => x.wb));
    const ok = list.filter(x => (x.d || 0) >= 2 && !x.near && !main.has(x.wb));
    const rep = ok.filter(x => (x.n || 1) >= 2);
    const one = rep.length === 1 ? rep[0] : null;
    if (one) { one.orig = true; one.score += ORIG_BONUS; one.guess = true; }
    return list;
}

/** 후보 목록 둘 합치기(판마다 읽은 것) — 같은 번호는 하나로(점수 높은 것, orig 는 어느 쪽이든 있으면) → 점수 높은 순 max개 */
export function mergeWaybill(a, b = [], max = 5) {
    const best = new Map();
    for (const x of [...(a || []), ...(b || [])]) {
        if (!x || !WB_RE.test(str(x.wb))) continue;
        const was = best.get(x.wb);
        const orig = !!(x.orig || (was && was.orig));
        const pick = !was || was.score < x.score ? x : was;
        // n = 읽힌 횟수(같은 판 안 — 판끼리는 큰 값), d = 하이픈 수(큰 값), near = 메인 '운송장' 라벨 옆에서 읽힌 적 있음
        const n = Math.max(Number(x.n) || 1, was ? was.n : 0, 1), d = Math.max(Number(x.d) || 0, was ? was.d : 0), near = !!(x.near || (was && was.near));
        best.set(x.wb, { wb: x.wb, text: fmtWaybill(x.wb), fixed: pick.fixed || 0, score: Math.max(pick.score, orig && !pick.orig ? pick.score + ORIG_BONUS : pick.score), orig, n, d, near,
            guess: orig && !(x.orig && !x.guess) && !(was && was.orig && !was.guess) });   // guess = 라벨 글자 없이 짐작한 orig(guessOrig)
    }
    return [...best.values()].sort((p, q) => (q.score - p.score) || p.wb.localeCompare(q.wb)).slice(0, max);
}

/**
 * 칸에 자동으로 넣을 번호 고르기 → { auto: 후보|null, list: 단추로 보일 후보 }
 * 원운송장번호(orig)가 하나면 그것을 넣는다. orig 가 없으면(메인 송장만 읽힘 등) 1개라도 자동으로 넣지 않고 단추만.
 * 서로 다른 orig 가 여럿이면 넣지 않고 orig 들만 단추로.
 */
export function pickWaybill(cands) {
    const list = Array.isArray(cands) ? cands.filter(x => x && WB_RE.test(str(x.wb))) : [];
    const origs = list.filter(x => x.orig);
    if (origs.length === 1) return { auto: origs[0], list: [] };
    if (origs.length > 1) return { auto: null, list: origs };
    return { auto: null, list };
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
// 표 칸 옆 다른 칸 글자(운송장·번호·주문)가 같은 줄에 이어 읽혀도 끊는다(2026-12-11)
const SENDER_CUT = /[0-9０-９(（]|tel|전\s*화|연\s*락|주\s*소|받\s*는|☎|[원윈웜월]?\s*운\s*송|송\s*장|번\s*호|주\s*문/i;
// '보내는분' 라벨 — 글자 인식 헷갈림(보/브/부 · 내/네 · 는/늘/능 · 분/붙/븐/뷴)·띄어쓰기·사이 잡음(| : · .)을 받는다.
//   첫 글자가 보/브/부 라야 해서 '받는분' 은 잡지 않는다. 라벨 뒤 표 칸 경계선(|)·쌍점도 먹는다
const SJ = '[\\s|:：·.]*';
const SENDER_LABEL = new RegExp(`[보브부]${SJ}[내네]${SJ}[는늘능]${SJ}(?:[분붙븐뷴]|사${SJ}람|이)[\\s|:：.\\-·]*`);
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
// 휴대폰 번호(끝 4자리는 가려져 * 일 수 있음 — 인식이 * 를 + x 로 읽기도). 라벨의 보내는분 줄은 '이름 + 휴대폰 번호'
// 휴대폰 번호(끝 4자리는 가려져 * 일 수 있음 — 인식이 * 를 + x 로 읽거나 * 를 놓치거나 통째로 못 읽기도 → 앞 7~8자리만으로도). 앞뒤에 숫자가 붙으면(긴 관리번호) 아님
const MOBILE = /(?<![0-9])01[016789][ \t.\-‐‑–—]?[0-9]{3,4}(?:[ \t.\-‐‑–—:]?[0-9*＊+xX]{1,4})?(?![0-9])/;
const MASK_CH = /[*＊+xX]/;
const NAME_TOK = /^[가-힣A-Za-z]*[가-힣][가-힣A-Za-z*]*$/;
// 가린 이름 한 낱말(홍*동·홍**·홍*) — 줄에 이것만 있을 때(psm 11 은 이름과 번호를 다른 줄로 내놓는다)
const MASKED_TOK = /^[가-힣][*＊]{1,3}[가-힣]{0,2}$/;
// 일반 전화(02·031… — 01 로 시작하지 않는 지역번호). 받는분(회사) 줄 표시
const LANDLINE = /(?<![0-9])0(?!1)[0-9]{1,2}[ \t.\-‐‑–—][0-9]{3,4}/;
// 옛 라벨(처음 보낼 때 붙은 것 — 그때 받은 사람 = 지금 반품을 보낸 고객)의 '성명:' 칸
const NAME_LABEL = /성\s*명[\s|:：.]*/;
// 라벨 칸 이름(이름이 아님) — 번호 앞 낱말로 잡히지 않게
const FIELD_WORD = /^(?:선불|착불|신용|반품|교환|수량|운임|품명|상품|상품명|주소|전화|성명|비고|박스|극소|소형|중형|대형|택배|접수|일자|분류|구역|세부|번지|호)$/;
// 반품 라벨의 받는분은 우리 회사 — 그 이름이 보내는분으로 잘못 잡히면 버린다
const OWN_NAME = /^고[고*]+싱$/;
const nameOk = (t) => !!t && !OWN_NAME.test(t) && !FIELD_WORD.test(t.replace(/\*/g, '')) && !SENDER_LABEL.test(t);
/** 줄 앞부분(번호 앞 글자) → 바로 앞 이름 낱말(한글 포함, 1~5자). 없으면 '' */
function lastName(prefix) {
    // 번호 바로 앞 이름만 — 앞쪽 다른 칸 글자(운송장번호·전화 등)는 그 마지막 끊는 글자 뒤부터
    const cut = new RegExp(SENDER_CUT.source, 'gi');
    let from = 0, m;
    while ((m = cut.exec(prefix))) { from = m.index + m[0].length; if (!m[0].length) cut.lastIndex++; }
    // 번호 바로 앞 낱말 하나만 본다 — 그게 한글 이름 모양이 아니면(이름을 잘못 읽은 것) 더 앞 낱말로 가지 않는다
    //   (12/14 시험: 이름이 'EEE' 로 읽히자 앞에 붙은 옛 라벨 '운송장번호' 오인식을 이름으로 가져왔다)
    //   cleanSender 의 '짧은 낱말 붙이기'(홍 길 동 → 홍길동)는 쓰지 않는다 — '중구 홍*' 가 '중구홍*' 가 되던 것(12/14 리뷰). 낱말을 먼저 나눈 뒤 마지막 것만 정리
    const raw = str(prefix.slice(from)).split(/[\s|]+/).filter(Boolean);
    const t = raw.length ? cleanSender(raw[raw.length - 1]) : '';
    return t && NAME_TOK.test(t) && Array.from(t).length <= 5 && nameOk(t) ? t : '';
}
/** 줄 하나가 가린 이름 낱말 하나뿐이면 그 낱말(앞뒤 잡음 | : 는 뗌), 아니면 '' */
function loneMasked(ln) {
    const t = str(ln).replace(/＊/g, '*').replace(/^[\s|:：.\-·]+|[\s|:：.\-·]+$/g, '');
    return t && MASKED_TOK.test(t) && nameOk(t) ? t : '';
}
/**
 * 글자 인식 결과 → 보내는분. 없으면 ''. 차례대로(앞일수록 믿을 만함):
 *  ① '보내는분 / 보내는 분 / 보내는사람' 줄 뒤 글자(그 줄이 비면 다음 줄). 한글이 없으면('ars'·'EEE' 같은 오인식) 건너뜀 — 영문 이름은 사람이 넣는다
 *  ② 가린 휴대폰 번호(끝자리 * 등) 바로 앞 이름(같은 줄, 아니면 바로 윗줄이 가린 이름 하나) — 라벨의 '보내는분' 칸은 파란 바탕 흰 글씨라
 *     라벨 글자가 안 읽힐 때가 많다(2026-12-14 실사). '받는' 이 있는 줄은 뺀다
 *  ③ 옛 라벨의 '성명:' 뒤 글자
 *  ④ 줄에 가린 이름(홍*동) 하나만 있는 것 — 다음 줄에 일반 전화가 있거나 윗줄이 '받는…' 이면(받는분) 뺀다
 *  ⑤ 가리지 않은 휴대폰 번호 바로 앞 이름(같은 줄만, 가린 이름 먼저) — 기사·회사 번호일 수 있어 맨 나중
 *  라벨 칸 이름(선불·착불·수량…)·'보내는분' 글자·우리 회사 이름은 어느 단계에서도 이름으로 보지 않는다.
 */
export function parseSender(text) {
    return parseSenderEx(text).name;
}
/**
 * parseSender 와 같고 어느 단계에서 이름이 나왔는지도 → { name, why }(2026-12-14 — 약한 근거면 이름 줄을 PaddleOCR 로 한 번 더 보려고).
 *   why: 'label' ① '보내는분' 줄 · 'masked' ② 가린 번호 앞 · 'name' ③ 옛 라벨 '성명:' · 'lone' ④ 가린 이름 하나 · 'phone' ⑤ 가리지 않은 번호 앞 · '' 없음.
 *   SENDER_WEAK = ③ 옛 라벨 '성명:' · ④ 가린 이름 하나 — '보내는'·가린 번호 같은 이름 줄 표지 없이 나와 밑에 깔린 옛 라벨 이름일 수 있어, 화면이
 *   잉크 줄(가린 번호 줄 · paddle 글자 확률 모두 0.85 이상 · tesseract 불가)로 확인해 바꿀 수 있는 근거(12/14 리뷰 1안).
 *   ⑤(가리지 않은 번호 앞)는 넣지 않는다. 그 밖은 지금처럼 엄격한 check 길.
 */
export const SENDER_WEAK = Object.freeze(['name', 'lone']);
export function parseSenderEx(text) {
    const lines = str(text).normalize('NFC').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const m = SENDER_LABEL.exec(lines[i]);
        if (!m) continue;
        let s = cleanSender(lines[i].slice(m.index + m[0].length));
        if (!s) {
            const next = (lines.slice(i + 1).find(x => x.trim()) || '');
            if (!/받\s*는/.test(next)) s = cleanSender(next);
        }
        if (s && /[가-힣]/.test(s) && nameOk(s)) return { name: s, why: 'label' };
    }
    const prevLine = (i) => { for (let k = i - 1; k >= 0; k--) if (lines[k].trim()) return lines[k]; return ''; };
    const nextLine = (i) => { for (let k = i + 1; k < lines.length; k++) if (lines[k].trim()) return lines[k]; return ''; };
    const phones = (masked, starName = false) => {
        for (let i = 0; i < lines.length; i++) {
            const ln = lines[i];
            if (/받\s*는/.test(ln)) continue;
            const m = MOBILE.exec(ln);
            if (!m) continue;
            // 가린 번호 = 번호 안에 가림 글자, 또는 번호 바로 뒤에 붙은 가림 글자(끝자리가 덜 읽혀도). 띄어 쓴 다음 낱말('Box' 의 x)은 보지 않는다(12/14 리뷰)
            const isMasked = MASK_CH.test(m[0]) || /^[.\-‐‑–—:]?[*＊+xX]/.test(ln.slice(m.index + m[0].length));
            if (isMasked !== masked) continue;
            const pre = ln.slice(0, m.index);
            const s = lastName(pre) || (masked && !pre.trim() && !/받\s*는/.test(prevLine(i)) ? loneMasked(prevLine(i)) : '');
            if (s && (!starName || s.includes('*'))) return s;
        }
        return '';
    };
    let s = phones(true);
    if (s) return { name: s, why: 'masked' };
    for (const ln of lines) {
        const m = NAME_LABEL.exec(ln);
        if (!m) continue;
        s = lastName(ln.slice(m.index + m[0].length).replace(/^\s+/, '').split(/\s{2,}/)[0]);
        if (s) return { name: s, why: 'name' };
    }
    for (let i = 0; i < lines.length; i++) {
        s = loneMasked(lines[i]);
        if (s && !LANDLINE.test(nextLine(i)) && !/받\s*는/.test(prevLine(i))) return { name: s, why: 'lone' };
    }
    s = phones(false, true) || phones(false);   // 가리지 않은 번호 — 가린 이름(* 있음)을 먼저
    return { name: s, why: s ? 'phone' : '' };
}
/**
 * 이름 줄만 크게 다시 읽은 글자(2026-12-14 ② 자동 줄 다시 읽기) → 보내는분. parseSender 차례 그대로, 없으면 줄 속 가린 이름 낱말(홍*동) 하나.
 */
export function nameFromLine(text) {
    const s = parseSender(text);
    // 한 줄 판은 옆 칸 글자까지 이어 읽기 쉽다 — 다섯 글자 넘는 '이름'은 버리고 가린 이름 낱말을 찾는다(12/14 진짜 인식 시험 C: 이름 + 오른쪽 칸 글자 → 테***터)
    if (s && Array.from(cleanSender(s)).length <= 5) return s;
    for (const ln of str(text).normalize('NFC').split(/\r?\n/)) {
        if (/받\s*는/.test(ln)) continue;
        for (const tok of ln.split(/[\s|:：]+/)) { const t = loneMasked(tok); if (t) return t; }
    }
    return '';
}
/**
 * 사람이 사진에서 이름 위를 눌러 읽은 글자(① 이름 자리 누르기) → 보내는분 후보(가리기 전). 없으면 ''.
 *   nameFromLine 이 먼저. 아니면 '보내는분' 글자를 뺀 한글 이름 낱말(1~5자, 칸 이름·회사 이름 아님) — * 가 든 낱말 → 한 글자 낱말 둘(홍 동 → 홍*동) → 가장 긴 것.
 *   부르는 쪽은 normSender 로 가린다(typedSender 아님 — 붙은 두 글자 실명이 가*나 로 다 남지 않게, 12/14 리뷰).
 */
// 가린 휴대폰 번호 흔적(숫자 뒤 * 2~4개) — 이게 있는 글자에서만 '홍 동'을 가운데 * 를 못 읽은 가린 이름으로 본다.
//   흔적이 없으면 띄어 읽힌 두 글자 실명일 수 있다(12/14 재리뷰) — 붙여 돌려주고 부르는 쪽 normSender 가 홍* 로 가린다
const MASK_HINT = /[0-9Oo][ .\-‐‑–—]?[*＊※xX+]{2,4}/;
export function nameFromTap(text) {
    const s = nameFromLine(text);
    const masked = MASK_HINT.test(str(text));
    if (s) {
        // parseSender 는 띄어 쓴 글자를 붙인다 — 두 글자가 원래 한 글자 낱말 둘(홍 동)이었으면 가운데 * 를 못 읽은 가린 이름
        const ch = Array.from(s);
        //   (번호 앞 이름 찾기는 끝 낱말 한 글자만 집기도 한다 — '홍 동 010-…' → '동'. 그 앞 낱말도 한 글자면 같이)
        if (masked && ch.length <= 2 && !s.includes('*')) {
            const tk = str(text).normalize('NFC').split(/[\s|:：]+/);
            const one = (t) => Array.from(t || '').length === 1;
            const i = tk.findIndex((t, n) => one(t) && one(tk[n + 1]) && (ch.length === 2 ? t === ch[0] && tk[n + 1] === ch[1] : tk[n + 1] === ch[0]));
            if (i >= 0) return tk[i] + '*' + tk[i + 1];
        }
        return s;
    }
    const lines = str(text).normalize('NFC').split(/\r?\n/).filter(ln => ln.trim() && !/받\s*는/.test(ln));
    for (const ln of lines) {
        const toks = ln.replace(new RegExp(SENDER_LABEL.source, 'g'), ' ').split(/[\s|:：]+/).map(t => cleanSender(t))
            .filter(t => t && NAME_TOK.test(t) && Array.from(t).length <= 5 && nameOk(t));
        if (!toks.length) continue;
        const star = toks.find(t => t.includes('*'));
        if (star) return star;
        // 한 글자 낱말 둘이 나란히(홍 동) = 가운데 * 를 못 읽은 가린 이름 → 홍*동. 붙은 두 글자(가나)는 가리지 않은 실명일 수 있어 아래 길(부르는 쪽이 normSender 로 가*)
        const i = toks.findIndex((t, n) => n + 1 < toks.length && Array.from(t).length === 1 && Array.from(toks[n + 1]).length === 1);
        if (i >= 0) return toks[i] + (masked ? '*' : '') + toks[i + 1];   // 흔적 없으면 붙여서(가나 → normSender 가 가*)
        return toks.slice().sort((p, q) => Array.from(q).length - Array.from(p).length)[0];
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
/** 불량 칸(사유·수선·분류)이 쓸 만한가 — 사유 id 모양·수선 여부·분류. 메모 필수(기타)는 checkParcel 이 본다 */
const defectOk = (x) => REASON_ID_RE.test(str(x.r)) && isRepair(x.rp) && CLS.some(c => c.id === x.cl);
/**
 * 상품 줄 하나 정리 → {c,n,o,q,s} + g(정상 'n' | 불량 'd' — 없으면 '사유 미선택') + 불량 줄은 r·rl·m·rp·cl.
 * 상품코드 모양이 틀리면 null. g 'd' 인데 사유·수선·분류가 틀리면 g 를 떼어 '사유 미선택' 으로(저장이 막힌다).
 */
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
/** 줄 키 — 상품코드·정상/불량·사유·메모·수선·분류가 같으면 같은 줄(한 건 안에 두 줄이면 안 됨). '사유 미선택' 줄은 g 칸이 빈 글자 */
export const lineKey = (it) => [it && it.c, it && it.g, it && it.r, it && it.m, it && it.rp, it && it.cl].map(v => str(v)).join('|');
/** 고른 사유 → 줄에 얹을 칸. grade = 'n' | {g:'n'} | {g:'d', r, rl, m, rp, cl} | null('사유 미선택') */
function gradeFields(grade) {
    if (grade === 'n' || (grade && grade.g === 'n')) return { g: 'n' };
    if (grade && grade.g === 'd') return { g: 'd', r: grade.r, rl: grade.rl, m: grade.m, rp: grade.rp, cl: grade.cl };
    return {};
}
const stripGrade = ({ g, r, rl, m, rp, cl, ...rest }) => rest;
/** 줄 하나를 키가 같은 줄에 합치거나(수량 더함) at 자리에 새로 넣는다 → 오류 글('' = 됨). list 를 바로 고친다.
 *  줄 키에는 넣은 방법(s)이 없다 — 합칠 때 한쪽이라도 반품서 줄(s 'ocr')이면 합친 줄도 'ocr'(반품서 수량이 그 상품 전체라
 *  나중에 같은 상품을 찍어 불량을 고르면 거기서 떼어 와야 한다, 2026-12-21 재리뷰). 합치는 길은 모두 여기(addUnit·assignLine·allNormal) */
function putLine(list, line, at) {
    const k = lineKey(line);
    const same = list.find(y => lineKey(y) === k);
    if (same) {
        if (same.q + line.q > ITEM_Q_MAX) return `한 줄 수량은 ${ITEM_Q_MAX}개까지입니다.`;
        same.q += line.q;
        if (line.s === 'ocr') same.s = 'ocr';
        return '';
    }
    if (list.length >= ITEMS_MAX) return `한 건에 상품은 ${ITEMS_MAX}줄까지입니다.`;
    list.splice(Math.min(Math.max(at, 0), list.length), 0, line);
    return '';
}
/**
 * 1개 더하기(2026-12-21, 옛 addItem 대신) — 상품을 찍고 사유를 고른 뒤(grade) 또는 사유 없이('사유 미선택', grade null). → { items, ok, why, split, kept }
 *   같은 코드의 반품서 '사유 미선택' 줄(s 'ocr', g 없음)이 있으면: 사유를 골랐으면 거기서 1개를 떼어 고른 사유 줄로(split — 반품서 수량이 그 상품 전체라 더하지 않음),
 *   사유 없이면 그대로(kept — 이미 반품서 줄에 들어 있음).
 *   미선택 줄이 없고 같은 코드의 반품서 정상 줄(s 'ocr', g 'n' — [남은 줄 모두 정상] 뒤)이 있으면: 불량을 골랐으면 거기서 1개를 떼어 옴(split),
 *   정상이면 그대로(kept), 사유 없이면 거기서 1개를 '사유 미선택' 줄로 돌림(split + opened — 저장이 막혀 사유를 고르게, 2026-12-21 재리뷰).
 *   반품서 수량이 이미 그 상품 전체라 더하지 않는다(2026-12-21 리뷰 — 정상 1 + 불량 1 = 2 가 되지 않게).
 *   바코드·검색으로 넣은 정상 줄(s scan·manual)에서는 떼지 않는다(두 번 찍음 = 2개). 둘 다 없으면 같은 줄 키 +1, 없으면 새 줄.
 */
export function addUnit(items, x, grade = null) {
    const list = (Array.isArray(items) ? items : []).map(it => ({ ...it }));
    const base = normItem({ ...stripGrade(x || {}), q: 1 });
    if (!base) return { items: list, ok: false, why: '상품코드 모양이 이상합니다.' };
    const it = normItem({ ...base, ...gradeFields(grade) });
    if (grade && !it.g) return { items: list, ok: false, why: '사유·수선 여부·분류를 다시 골라 주세요.' };
    let oi = list.findIndex(y => y.c === it.c && y.s === 'ocr' && !y.g);
    if (oi < 0) oi = list.findIndex(y => y.c === it.c && y.s === 'ocr' && y.g === 'n');
    if (oi >= 0) {
        if ((it.g || '') === (list[oi].g || '')) return { items: list, ok: true, why: '', kept: true };
        const src = list[oi];
        const moved = { ...it, s: src.s, n: it.n || src.n, o: it.o || src.o };
        const rest = list.map(y => ({ ...y }));
        if (src.q <= 1) rest.splice(oi, 1); else rest[oi].q -= 1;
        const why = putLine(rest, moved, src.q <= 1 ? oi : oi + 1);
        return why ? { items: list, ok: false, why } : { items: rest, ok: true, why: '', split: true, opened: !it.g };
    }
    const why = putLine(list, it, list.length);   // 안 되면 list 는 그대로
    return { items: list, ok: !why, why };
}
/**
 * 줄의 사유 정하기·바꾸기 — idx 줄에서 n 개(1~그 줄 수량)를 grade 줄로 옮긴다. → { items, ok, why }
 *   같은 키 줄이 있으면 합치고, 없으면 그 줄 자리(남는 게 있으면 바로 뒤)에 새 줄. 넣은 방법(s)·이름·옵션은 그 줄 것.
 */
export function assignLine(items, idx, grade, n) {
    const list = (Array.isArray(items) ? items : []).map(it => ({ ...it }));
    const src = list[idx];
    if (!src) return { items: list, ok: false, why: '줄을 찾지 못했습니다.' };
    const k = Math.trunc(Number(n));
    if (!Number.isFinite(k) || k < 1 || k > src.q) return { items: list, ok: false, why: `개수는 1~${src.q}개입니다.` };
    const moved = normItem({ ...stripGrade(src), ...gradeFields(grade), q: k });
    if (!moved) return { items: list, ok: false, why: '줄을 찾지 못했습니다.' };
    if (grade && !moved.g) return { items: list, ok: false, why: '사유·수선 여부·분류를 다시 골라 주세요.' };
    moved.q = k;
    if (lineKey(moved) === lineKey(src)) return { items: list, ok: true, why: '' };
    const rest = list.map(y => ({ ...y }));
    if (k >= src.q) rest.splice(idx, 1); else rest[idx].q -= k;
    const why = putLine(rest, moved, k >= src.q ? idx : idx + 1);
    return why ? { items: list, ok: false, why } : { items: rest, ok: true, why: '' };
}
/** '사유 미선택' 줄 수 */
export const unassignedCount = (items) => (Array.isArray(items) ? items : []).filter(it => it && !it.g).length;
/** [남은 줄 모두 정상] — '사유 미선택' 줄을 모두 정상으로(같은 상품 정상 줄이 이미 있으면 합침). → { items, ok, why, n(바꾼 줄 수) } */
export function allNormal(items) {
    const list = (Array.isArray(items) ? items : []).map(it => ({ ...it }));
    let n = 0;
    const out = [];
    for (const it of list) {
        if (!it.g) n++;
        const why = putLine(out, it.g ? { ...it } : { ...it, g: 'n' }, out.length);   // 앞에 같은 키 줄이 있으면 합침(먼저 나온 줄 자리)
        if (why) return { items: list, ok: false, why, n: 0 };
    }
    return { items: out, ok: true, why: '', n };
}
/** 화면 꼬리표 — '정상' | '사유 · 수선가능' | ''(사유 미선택). 메모는 넣지 않는다 */
export function gradeText(it) {
    if (!it || !it.g) return '';
    if (it.g === 'n') return '정상';
    return `${str(it.rl) || str(it.r)} · ${it.rp === 'ok' ? '수선가능' : it.rp === 'no' ? '수선불가' : ''}`;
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

// ───────── 반품서 읽기(2026-12-11) ─────────
// 반품서 양식은 매번 같고 줄마다 상품코드(S…)·상품명·옵션·수량이 인쇄돼 있다(실제 양식은 못 봄 — 합성 그림으로 시험).
//   상품코드 = S + 숫자 4~12자리. 글자 인식 헷갈림: 첫 S 가 5·$ 로, 숫자 자리가 O·I·l·|·S·B 로. 'S 100001' 처럼 S 뒤 띄어쓰기도.
//   앞에 영문·숫자·-·, 가 붙은 것은 코드가 아니다(주문번호 20261211-5123456·금액 1,512,000 의 일부).
const SLIP_CODE = /(?<![0-9A-Za-z,\-])(S ?|[5$])([0-9OoIl|SB]{4,12})(?![0-9A-Za-z])/g;
// 5·$ 로 시작하는 코드(S 가 잘못 읽힘)는 아래 셋 중 하나일 때만 넣는다 — '주문 5123456' 같은 숫자를 상품으로 잡지 않게
//   ① 줄 머리(앞에 줄 번호 1~3자리, 표 선이 I·l·!·[·]·| 로 읽힌 잡음만 있어도 됨) ② 표 칸 경계(|) 바로 뒤
//   ③ 표 줄 모양 — 그 줄에 코드 모양이 하나뿐이고, 상품명(한글·영문 글자)과 코드 뒤 수량 칸이 있고, 앞 글자에 주문·번호·송장·전화·금액·합계 같은 말이 없음
//   셋 다 아니어도 S 로 바꿔 상품 DB 에 있으면 넣지는 않고 '못 읽은 줄'로 센다(바코드로 찍으라는 안내에 들어감 — 2026-12-11 재검토).
const SLIP_HEAD = /^[\s|Il!\[\]]*(?:[0-9]{1,3}[\s.|Il!\[\]]+)?[\s|Il!\[\]]*$/;
const SLIP_CELL = /\|\s*$/;
const SLIP_NOT_ROW = /주\s*문|번\s*호|송\s*장|전\s*화|연\s*락|금\s*액|합\s*계|결\s*제|tel|no\.?\s*$/i;
function slipRowShape(line, m) {
    const n = (line.match(new RegExp(SLIP_CODE.source, 'g')) || []).length;
    if (n !== 1) return false;
    const pre = line.slice(0, m.index), rest = line.slice(m.index + m[0].length);
    if (SLIP_NOT_ROW.test(pre)) return false;
    if (!/[가-힣]|[A-Za-z]{1,}/.test(pre + ' ' + rest)) return false;
    return new RegExp(SLIP_QTY.source, 'g').test(rest);
}
// 수량 = 코드 뒤 같은 줄의 1~3자리 숫자(앞뒤에 영문·숫자·-·.·/·:·, 가 붙지 않은 것, 뒤에 '원' 이 아닌 것 — 12,900 · 900원 같은 가격은 수량 아님).
//   '개'·'EA' 가 붙은 것이 먼저, 없으면 맨 뒤 것. 옵션 글자 속 숫자(3개입·160)는 먼저 뺀다.
const SLIP_QTY = /(?<![0-9A-Za-z.\-/:,])([0-9]{1,3})(?![0-9A-Za-z.\-/:,])(?!\s*원)\s*(개|EA|ea|Ea|pcs|PCS)?/g;
export const SLIP_MAX = ITEMS_MAX;

/** 코드 뒤 글자 → 수량(못 찾으면 0). 옵션 글자가 그대로 있으면 잘라 내고, 아니면 옵션 속 숫자를 그 개수만큼 건너뛴다 */
function slipQty(rest, opt) {
    let s = rest;
    const o = oneLine(opt);
    const opt0 = new Map();
    if (o && s.includes(o)) s = s.replace(o, ' ');
    else for (const d of (o.match(/[0-9]+/g) || [])) opt0.set(d, (opt0.get(d) || 0) + 1);
    let q = 0, unitQ = 0;
    const re = new RegExp(SLIP_QTY.source, 'g');
    let k;
    while ((k = re.exec(s))) {
        const v = Number(k[1]);
        if (opt0.get(k[1])) { opt0.set(k[1], opt0.get(k[1]) - 1); continue; }   // 옵션 속 숫자 — 단위(개)가 붙어도(3개입) 수량 아님
        if (!v) continue;
        if (k[2]) { if (!unitQ) unitQ = v; continue; }
        q = v;
    }
    return unitQ || q;
}

/**
 * 반품서 글자 → { items: [{c, n, o, q, fixed}], unread, found, rows }
 *   lookup(code) → { n, o } | null — 상품 DB(옵션 코드). 있는 코드만 넣고 이름·옵션은 DB 값.
 *   그대로 없으면 헷갈리는 글자 하나만 바꿔 본다(첫 5·$→S 또는 숫자 자리 하나) → 있으면 넣는다.
 *     fixed(보정됨 표시) = 숫자 자리를 고친 것만. 첫 글자 5·$→S 는 늘 그렇게 읽혀 표시하지 않는다(2026-12-11 결정).
 *   못 넣은 줄(unread) = 'S' 로 시작하는 코드 모양인데 DB 에 없거나 두 글자 이상 고쳐야 하는 것.
 *     5·$ 로 시작하는 것은 같은 반품서에서 찾은 코드와 길이가 같을 때만 센다(금액·주문번호 등은 빼려고).
 *   같은 코드가 두 줄이면 수량을 더한다(한 반품서 안). 머리글·합계 줄은 코드가 없어 지나간다. 최대 max 줄.
 *   rows = 읽은 순서의 줄 [{k(코드 또는 못 읽은 글자), c, q, n, o, fixed, miss?}] — 위·아래 판 합치기(mergeSlip)용.
 */
export function parseSlipLines(text, { lookup = null, max = SLIP_MAX } = {}) {
    const rows = [];
    const look = typeof lookup === 'function' ? lookup : () => null;
    for (const line of str(text).normalize('NFC').split(/\r?\n/)) {
        const re = new RegExp(SLIP_CODE.source, 'g');
        let m;
        while ((m = re.exec(line))) {
            const lead = m[1].trim(), body = m[2];
            let posOk = true;
            if (lead !== 'S') {
                const pre = line.slice(0, m.index);
                posOk = SLIP_HEAD.test(pre) || SLIP_CELL.test(pre) || slipRowShape(line, m);
            }
            const exact = lead === 'S' && /^[0-9]+$/.test(body) ? 'S' + body : '';
            let code = '', hit = null, fixed = false;
            if (exact) { hit = look(exact); if (hit) code = exact; }
            if (!hit) {
                // 헷갈리는 글자를 모두 바꾼 모양 — 바꾼 글자(첫 글자 포함)가 하나일 때만 받는다
                let nd = 0;
                const digits = body.replace(/[^0-9]/g, (ch) => { nd++; return CONF[ch] || ch; });
                const fix = 'S' + digits;
                if ((lead === 'S' ? 0 : 1) + nd === 1 && /^S[0-9]+$/.test(fix)) { hit = look(fix); if (hit) { code = fix; fixed = nd > 0; } }
            }
            if (!posOk) {   // 자리가 코드 칸 같지 않음 — DB 에 있는 코드면 넣지 않고 못 읽은 줄로만
                if (hit) rows.push({ k: '?' + lead + body, c: '', miss: 'S', len: 1 + body.length });
                continue;
            }
            if (!hit) { rows.push({ k: '?' + lead + body, c: '', miss: lead === 'S' ? 'S' : '5', len: 1 + body.length }); continue; }
            const q = Math.min(slipQty(line.slice(m.index + m[0].length), hit.o) || 1, ITEM_Q_MAX);
            rows.push({ k: code, c: code, q, n: oneLine(hit.n).slice(0, NAME_MAX), o: oneLine(hit.o).slice(0, NAME_MAX), fixed });
        }
    }
    return slipOfRows(rows, max);
}
/** 줄 목록 → 결과(같은 코드 수량 합산, 못 읽은 줄 세기) */
function slipOfRows(rows, max = SLIP_MAX) {
    const out = new Map();
    let unread = 0, found = 0;
    const lens = new Set(rows.filter(r => r.c).map(r => r.c.length));
    for (const r of rows) {
        if (!r.c) { if (r.miss === 'S' || lens.has(r.len)) unread++; continue; }
        found++;
        const was = out.get(r.c);
        if (was) { was.q = Math.min(was.q + r.q, ITEM_Q_MAX); was.fixed = was.fixed || r.fixed; }
        else if (out.size < max) out.set(r.c, { c: r.c, n: r.n, o: r.o, q: r.q, fixed: r.fixed });
        else unread++;
    }
    return { items: [...out.values()], unread, found, rows };
}
/**
 * 판(위·아래 확대) 둘의 반품서 결과 합치기.
 *   겹친 구간 = 위 판의 끝 코드 줄들과 아래 판의 첫 코드 줄들이 같은 코드 순서(못 읽은 줄은 비교에서 뺀다 — 잘린 잡음 줄 하나에 겹침이 깨지지 않게).
 *   겹침을 찾으면 아래 판의 그 줄들(과 그 앞의 못 읽은 줄)은 빼고 잇는다 — 따로 있는 같은 코드 두 줄은 수량을 더한다.
 *   겹침을 못 찾으면 같은 코드는 더하지 않고 큰 수량 하나(두 번 세는 것보다 덜 세는 쪽 — 사람이 ± 로 고친다). 못 읽은 줄은 같은 글자면 한 번.
 */
export function mergeSlip(a, b) {
    // rows 가 없는 결과(items 만)도 받는다 — 줄 하나 = 항목 하나로 본다
    const rowsOf = (x) => (x && Array.isArray(x.rows)) ? x.rows
        : ((x && Array.isArray(x.items)) ? x.items.filter(it => it && it.c).map(it => ({ k: it.c, c: it.c, q: it.q, n: it.n || '', o: it.o || '', fixed: !!it.fixed })) : []);
    const ra = rowsOf(a), rb = rowsOf(b);
    const ca = ra.filter(r => r.c), cb = rb.filter(r => r.c);
    let k = Math.min(ca.length, cb.length);
    for (; k > 0; k--) {
        let same = true;
        for (let i = 0; i < k && same; i++) same = ca[ca.length - k + i].c === cb[i].c;
        if (same) break;
    }
    if (k > 0) {
        const cut = rb.indexOf(cb[k - 1]) + 1;   // 아래 판에서 겹친 마지막 코드 줄까지(그 사이 못 읽은 줄 포함) 뺀다
        return slipOfRows([...ra, ...rb.slice(cut)]);
    }
    // 겹침 없음 — 판마다 따로 센 뒤 같은 코드는 큰 수량, 못 읽은 줄은 글자가 같으면 한 번
    const sa = slipOfRows(ra), sb = slipOfRows(rb);
    const m = new Map(sa.items.map(x => [x.c, { ...x }]));
    for (const x of sb.items) {
        const was = m.get(x.c);
        if (!was) m.set(x.c, { ...x });
        else { was.q = Math.max(was.q, x.q); was.fixed = was.fixed || x.fixed; }
    }
    const lensA = new Set(ca.map(r => r.c.length)), lensB = new Set(cb.map(r => r.c.length));
    const missKeys = new Set(ra.filter(r => !r.c && (r.miss === 'S' || lensA.has(r.len))).map(r => r.k));
    const extra = rb.filter(r => !r.c && (r.miss === 'S' || lensB.has(r.len)) && !missKeys.has(r.k)).length;
    return { items: [...m.values()].slice(0, SLIP_MAX), unread: sa.unread + extra, found: sa.found + sb.found, rows: [...ra, ...rb] };
}
/**
 * 지금 줄에 반품서 결과 넣기 → { items, added, replaced, kept, full }
 *   같은 코드가 이미 있으면 수량을 더하지 않고 반품서 값으로 덮는다(이중 입력 방지 — 묻지 않음). 새 코드는 s 'ocr' 로 끝에. 30줄 넘으면 full.
 *   반품서 줄은 '사유 미선택'(g 없음, 2026-12-21). 그 코드에 사유를 이미 고른 줄이 있으면 그 수량은 그대로 두고
 *   반품서 수량에서 뺀 나머지만 '사유 미선택' 줄로(나머지가 없으면 미선택 줄을 없앰). 같은 코드의 미선택 줄은 하나로 덮는다.
 *   keep = 사람이 ±·✕ 로 직접 고친 코드(Set) — 그 줄은 덮지 않고(뺀 줄은 다시 넣지 않고) kept 로 센다.
 */
export function applySlip(items, slipItems, { keep = null } = {}) {
    let list = (Array.isArray(items) ? items : []).map(it => ({ ...it }));
    const hand = keep instanceof Set ? keep : new Set(Array.isArray(keep) ? keep : []);
    let added = 0, replaced = 0, kept = 0, full = 0;
    for (const r of (Array.isArray(slipItems) ? slipItems : [])) {
        const it = normItem({ c: r.c, n: r.n, o: r.o, q: r.q, s: 'ocr' });
        if (!it) continue;
        if (hand.has(it.c)) { kept++; continue; }
        const i = list.findIndex(y => y.c === it.c);
        if (i >= 0) {
            const done = list.filter(y => y.c === it.c && y.g).reduce((s, y) => s + y.q, 0);
            const left = it.q - done;
            const line = { ...stripGrade(list[i]), n: it.n || list[i].n, o: it.o || list[i].o, q: left, s: 'ocr' };
            const firstOpen = list.findIndex(y => y.c === it.c && !y.g);   // 그 앞 줄은 안 빠지므로 빼고 난 뒤에도 같은 자리
            list = list.filter(y => !(y.c === it.c && !y.g));
            if (left > 0) {
                if (firstOpen >= 0) list.splice(firstOpen, 0, line);
                else if (list.length < ITEMS_MAX) list.push(line);
                else { full++; continue; }
            }
            replaced++;
        }
        else if (list.length < ITEMS_MAX) { list.push(it); added++; }
        else full++;
    }
    return { items: list, added, replaced, kept, full };
}

// ───────── 사진(2026-12-16) ─────────
export const PHOTO_DIR = 'returnParcels';
export const PHOTO_MAX = 6;                          // 한 건 사진 수(규칙과 같은 값)
export const SHOT_SLIP_MAX = 3;                      // 저장 전에 들고 있는 반품서 장수(송장은 마지막 1장)
export const PHOTO_BYTES_MAX = 5 * 1024 * 1024;      // 파일 하나 크기(storage.rules 와 같은 값)
export const PHOTO_NAME_RE = /^[ls]_[0-9]{13}_[a-z0-9]{8}[.]jpg$/;   // firestore.rules rpPhotosOk·storage.rules 와 같은 모양
export const PHOTO_KINDS = Object.freeze({ l: '송장', s: '반품서' });

/** 파일 이름 — '{l|s}_{13자리 시각}_{8자리 hex}.jpg'. 모양이 틀리면 Error */
export function photoName(kind, ms, rand) {
    const n = `${str(kind)}_${str(Math.trunc(Number(ms)))}_${str(rand)}.jpg`;
    if (!PHOTO_NAME_RE.test(n)) throw new Error('사진 이름 모양이 이상합니다.');
    return n;
}
/** 작은 사본 이름(끝에 _t) */
export const thumbName = (name) => str(name).replace(/[.]jpg$/, '_t.jpg');
/** 엑셀에 넣는 사본 이름(문서에는 적지 않는다) */
export const xlsxCopyName = (name) => str(name).replace(/[.]jpg$/, '_x.jpg');
/** Storage 경로 — 문서 id(송장 해시)와 파일 이름만 */
export const photoPath = (id, name) => `${PHOTO_DIR}/${str(id)}/${str(name)}`;
/** 문서의 photos 칸 → 이름 목록(모양이 틀린 것·겹친 것은 버림, 칸이 없는 옛 문서는 []) */
export function photosOf(v) {
    return [...new Set((Array.isArray(v) ? v : []).filter(x => typeof x === 'string' && PHOTO_NAME_RE.test(x)))].slice(0, PHOTO_MAX);
}
/** 찍은 사진 넣기 → { shots(송장 먼저), dropped(빠진 반품서 수) }. 송장은 바꾸고(대개 앞 사진이 흐려 다시 찍음), 반품서는 여러 쪽일 수 있어 SHOT_SLIP_MAX 장까지 */
export function addShot(shots, shot) {
    const list = (Array.isArray(shots) ? shots : []).filter(Boolean);
    if (!shot || !PHOTO_KINDS[shot.kind]) return { shots: list, dropped: 0 };
    const label = shot.kind === 'l' ? [shot] : list.filter(x => x.kind === 'l');
    const slips = list.filter(x => x.kind === 's').concat(shot.kind === 's' ? [shot] : []);
    const dropped = Math.max(0, slips.length - SHOT_SLIP_MAX);
    return { shots: [...label, ...slips.slice(dropped)], dropped };
}
/** 사진을 더 붙일 수 있는 건인가 — 처음 저장 뒤 36시간 안 + 6장 미만(올리는 중인 장수 포함). 저장 시각을 아직 모르면 같은 날짜만 */
export function photoAddable(row, nowMs = Date.now(), pending = 0) {
    if (!row || !row.id) return false;
    if (photosOf(row.photos).length + (Number(pending) || 0) >= PHOTO_MAX) return false;
    return row.createdMs ? nowMs - row.createdMs < EDIT_HOURS * 3600000 : row.date === kstDate(nowMs);
}
/** 목록의 사진 칸 모양 [송장, 반품서] — { kind, label, names(다 올라간 것), up(올리는 중 ''|'up'|'fail'), state 'photo'|'up'|'add'|'none', more(사진이 있는데 더 붙일 수 있음) }
 *  pending = 아직 안 올라간 사진 [{kind, failed}](js/return-photos.js pendingOf) */
export function photoTiles(row, canAdd = false, pending = []) {
    const names = photosOf(row && row.photos);
    const wait = Array.isArray(pending) ? pending : [];
    return Object.keys(PHOTO_KINDS).map(kind => {
        const mine = names.filter(n => n[0] === kind);
        const w = wait.filter(x => x && x.kind === kind);
        const up = w.length ? (w.every(x => x.failed) ? 'fail' : 'up') : '';
        return { kind, label: PHOTO_KINDS[kind], names: mine, up, state: mine.length ? 'photo' : up ? 'up' : canAdd ? 'add' : 'none', more: !!(canAdd && mine.length && !up) };
    });
}

/** 새 라벨의 송장번호가 이 건에 들어 있던 번호와 다르고 반품서 사진이 이미 있나 — 앞 건에서 [새 건]을 안 누른 것일 수 있다 */
export function wbSwapped(prev, next, slips) {
    const a = normWaybill(prev), b = normWaybill(next);
    return !!(a && b && a !== b && Number(slips) > 0);
}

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
    let open = 0;
    for (const it of items) {
        const n = normItem(it);
        if (!n) return '상품코드 모양이 이상한 줄이 있습니다.';
        if (!Number.isInteger(it.q) || it.q < 1 || it.q > ITEM_Q_MAX) return `한 줄 수량은 1~${ITEM_Q_MAX}개입니다.`;
        if (it.g === 'd' && n.g !== 'd') return '불량 줄의 사유·수선 여부·분류가 이상합니다. 줄을 눌러 다시 골라 주세요.';
        if (n.g === 'd' && n.r === ETC_ID && !n.m) return '기타는 메모에 사유를 적어 주세요.';
        if (!n.g) open++;
    }
    if (open) return `사유를 고르지 않은 줄 ${open}개가 있습니다. 줄을 눌러 고르거나 [남은 줄 모두 정상]을 눌러 주세요.`;
    if (new Set(items.map(it => lineKey(normItem(it)))).size !== items.length) return '같은 상품·같은 사유 줄이 두 줄 있습니다.';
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
        v: PARCEL_V,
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
/**
 * 건 저장 때 같이 쓸 ReturnDefects 건 연결 줄(2026-12-21) → [{ id, data, qty }] — 수량이 바뀐 줄만(안 바뀐 줄은 쓰지 않는다).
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
/** 문서 → 화면 줄(모양이 틀리면 null) */
export function parcelRowOf(id, d) {
    if (!d || typeof d !== 'object') return null;
    const wb = normWaybill(d.wb);
    if (!wb || !Array.isArray(d.items)) return null;
    // 이 기능(2026-12-21) 전 저장된 줄은 g 가 없다 — 정상으로 읽는다
    const items = d.items.map(normItem).filter(Boolean).map(it => (it.g ? it : { ...it, g: 'n' }));
    return {
        id: str(id), date: str(d.date), box: str(d.box), wb, sender: str(d.sender),
        items, nItems: items.length, qty: itemsQty(items),
        email: str(d.email), by: str(d.by),
        createdMs: tsMs(d.createdAt), atMs: tsMs(d.at),
        photos: photosOf(d.photos),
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

/** 상품정보 칸 — '상품명 [옵션] ×수량'(이름이 없으면 상품코드). 정상·불량 꼬리표는 넣지 않는다(엑셀 열 그대로 — 화면은 gradeText 를 붙인다) */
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
// 엑셀 사진 칸(2026-12-16) — A~H 는 그대로 두고 뒤에 붙인다. 보이는 크기는 200x150 안(늘리면 1200 사본이라 글자가 읽힌다)
export const EXPORT_WIDTHS = Object.freeze([10, 12, 18, 40, 14, 10, 8, 10]);   // A~H 열 폭(글자 수)
export const PIC_MAX_W = 200, PIC_MAX_H = 150, PIC_PAD = 4;   // px
export const PIC_COL_WIDTH = 30;                              // 사진 열 폭(글자 수) ≈ 215px
export const PIC_FAIL_TEXT = '사진 못 받음';
/**
 * 사진 열과 자리 → { head: ['송장 사진', …, '반품서 사진', …], pics: [{ id, name, row, col }] }
 * row·col 은 exportAoa 표 기준 0부터(머리 줄 = 0, A = 0). 상품이 여러 줄인 건은 첫 줄에만. 열은 종류마다 그날 가장 많은 건만큼(적어도 1개).
 */
export function exportPhotoPlan(rows) {
    const groups = groupByBox(rows);
    const most = (k) => Math.max(1, ...groups.flatMap(g => g.parcels.map(r => photosOf(r.photos).filter(n => n[0] === k).length)));
    const head = [], start = {};
    for (const k of Object.keys(PHOTO_KINDS)) {
        start[k] = EXPORT_HEAD.length + head.length;
        for (let i = 1, n = most(k); i <= n; i++) head.push(`${PHOTO_KINDS[k]} 사진${i > 1 ? ` ${i}` : ''}`);
    }
    const pics = [];
    let row = 1;
    for (const g of groups) {
        for (const r of g.parcels) {
            if (!r.items.length) continue;   // 표에 줄이 없는 건
            const seen = {};
            for (const name of photosOf(r.photos)) {
                const k = name[0];
                seen[k] = (seen[k] || 0) + 1;
                pics.push({ id: r.id, name, row, col: start[k] + seen[k] - 1 });
            }
            row += r.items.length;
        }
    }
    return { head, pics };
}
/** 비율 그대로 칸 안에 들어가는 크기(px) — 작은 그림은 키우지 않는다 */
export function fitPic(w, h, maxW = PIC_MAX_W, maxH = PIC_MAX_H) {
    const k = Math.min(1, maxW / w, maxH / h);
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
/** 받은 그림 크기(sizes[i] = {w,h} 또는 null = 못 받음) → { images: [{ i, row, col, w, h }], fails: [{ row, col }], heights: [[row, 높이 pt]] } */
export function placePhotos(pics, sizes) {
    const images = [], fails = [], px = new Map();
    pics.forEach((p, i) => {
        const s = sizes[i];
        if (!s || !(s.w > 0) || !(s.h > 0)) { fails.push({ row: p.row, col: p.col }); return; }
        const f = fitPic(s.w, s.h);
        images.push({ i, row: p.row, col: p.col, ...f });
        px.set(p.row, Math.max(px.get(p.row) || 0, f.h));
    });
    return { images, fails, heights: [...px].map(([row, h]) => [row, (h + PIC_PAD * 2) * 0.75]) };
}
export const PIC_LANES = 4;        // 사진을 동시에 받는 수
export const PIC_STOP_AFTER = 4;   // 연달아 이만큼 실패하면 나머지는 받지 않는다(끊긴 연결에서 끝없이 기다리지 않게)
/**
 * 여러 장 받기 → { out: [값 | null(못 받음)], stopped(연달아 실패해 그만둠) } — list 순서 그대로, 한 장이 안 돼도 계속.
 * get(x) 실패 중 skipErr(e) 가 참인 것(없는 파일)은 연달아 실패로 세지 않는다. alive() 가 거짓이면 그만둔다(로그아웃).
 */
export async function fetchAll(list, get, { lanes = PIC_LANES, stopAfter = PIC_STOP_AFTER, skipErr = () => false, alive = () => true, onProg = () => {} } = {}) {
    const out = list.map(() => null);
    let next = 0, done = 0, streak = 0, stopped = false;
    const lane = async () => {
        while (next < list.length && !stopped && alive()) {
            const i = next++;
            try { out[i] = await get(list[i]); streak = 0; }
            catch (e) { if (!skipErr(e) && ++streak >= stopAfter) stopped = true; }
            onProg(++done);
        }
    };
    await Promise.all(Array.from({ length: lanes }, lane));
    return { out, stopped: stopped && next < list.length };
}
/** JPEG 바이트 → { w, h }(JPEG 이 아니거나 크기를 못 찾으면 null) */
export function jpegSize(bytes) {
    const b = bytes;
    if (!b || b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
    for (let i = 2; i + 8 < b.length;) {
        if (b[i] !== 0xFF) return null;
        const m = b[i + 1];
        if (m === 0xFF) { i++; continue; }   // 채움 바이트
        if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
            const h = b[i + 5] * 256 + b[i + 6], w = b[i + 7] * 256 + b[i + 8];
            return w && h ? { w, h } : null;
        }
        if (m === 0xDA || m === 0xD9) return null;
        i += 2 + b[i + 2] * 256 + b[i + 3];
    }
    return null;
}
/** 파일 이름 */
export const exportFileName = (date) => `교환반품입고_${str(date)}.xlsx`;
