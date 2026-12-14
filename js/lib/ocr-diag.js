// === js/lib/ocr-diag.js — 글자 인식 진단(2026-12-14, 교환반품 스캔) ===
// 실제 라벨·반품서 사진은 AI 가 보지 않는다(개인정보) → 폰이 읽은 글자를 '모양만' 남겨 사람이 복사해 넘긴다.
//   shapeText: 한글 → ㅁ, 숫자 → 9, 영문 → A/a(S·x·X 는 그대로 — 상품코드 머리·가림 글자), 그 밖(* - : | 공백·줄바꿈)은 그대로.
//     라벨 칸 이름(보내는분·받는분·원운송장·성명·주소·상품코드·수량 …, 인식 헷갈림 포함)만 글자 그대로 둔다 — 이름·주소·번호는 모양만 남는다.
//   countText: 글자·한글·숫자·줄 수, 칸 이름이 보였는지, 휴대폰 번호 모양(가림/안 가림)·송장 모양·상품코드 모양 개수.
// 진단 글은 화면에만(기기에 저장·전송하지 않음). 켜기: return-scan.html?diag=1(이 기기에 기억) · 끄기 ?diag=0.

const str = (v) => (v == null ? '' : String(v));
// 그대로 둘 칸 이름 — 두 글자 이상 묶음만(이름 속 한 글자는 남기지 않게). 띄어쓰기는 한 줄 안에서만(줄을 넘어 묶지 않음).
//   짧은 칸 이름(두 글자)은 앞뒤가 한글이 아닐 때만 — 이름·주소 속 두 글자(가교환·주소가)를 남기지 않게(2026-12-14 리뷰). 뒤에 붙는 말은 정해 둔 것만.
const W = '[ \t]*';
const J = '[ \t|:：·.]*';
const B = '(?<![가-힣])', E = '(?![가-힣])';
const short = (body) => new RegExp(`${B}(?:${body})${E}`, 'g');
const SEND_LABEL = new RegExp(`[보브부]${J}[내네]${J}[는늘능]${J}(?:[분붙븐뷴]|사${W}람)?`, 'g');
const ORIG_LABEL = new RegExp(`[원윈웜월]${W}운${W}[송솜숑]${W}장`, 'g');
const KEEP = [
    SEND_LABEL,                                           // 보내는분(헷갈림 포함) — 세 글자 이상이라 경계 없이
    ORIG_LABEL,
    new RegExp(`운${W}[송솜숑]${W}장(?:${W}번${W}호)?`, 'g'),   // (원)운송장번호 — 번호까지
    new RegExp(`고${W}고${W}싱`, 'g'),
    new RegExp(`대${W}한${W}통${W}운`, 'g'),
    short(`받${W}는(?:${W}분|${W}사${W}람)?`),
    short(`송${W}장(?:${W}번${W}호)?`),
    short(`번${W}호`),
    short(`성${W}명`),
    short(`주${W}소`),
    short(`전${W}화(?:${W}번${W}호)?`),
    short(`연${W}락(?:${W}처)?`),
    short(`상${W}품(?:${W}코${W}드|${W}명)?`),
    short(`옵${W}션`),
    short(`수${W}량`),
    short(`품${W}명`),
    short(`주${W}문(?:${W}번${W}호)?`),
    short(`반${W}품(?:${W}서)?`),
    short(`교${W}환`),
    short(`[선착]${W}불`),
    short(`택${W}배`),
];
export const SHAPE_MAX = 2500;   // 판 하나 진단 글 최대 글자

/** 글자 → 모양(칸 이름만 그대로). 줄은 그대로, 빈 줄 여러 개는 하나로 */
export function shapeText(text, max = SHAPE_MAX) {
    const s = str(text).normalize('NFC').replace(/\r/g, '');
    const keep = new Uint8Array(s.length);
    for (const re of KEEP) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(s))) {
            if (!m[0].length) { re.lastIndex++; continue; }
            if (m[0].replace(/[ \t|:：·.]/g, '').length < 2) continue;
            keep.fill(1, m.index, m.index + m[0].length);
        }
    }
    let out = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (keep[i]) { out += ch; continue; }
        if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(ch)) out += 'ㅁ';
        else if (/[0-9０-９]/.test(ch)) out += '9';
        else if (ch === 'S' || ch === 'x' || ch === 'X') out += ch;
        else if (/[A-Z]/.test(ch)) out += 'A';
        else if (/[a-z]/.test(ch)) out += 'a';
        else if (/[\s*＊+\-‐‑–—:：|.,/()[\]#@~_=]/.test(ch)) out += ch;
        else out += '?';   // 그 밖의 글자(한자·기호 등)
    }
    out = out.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    return out.length > max ? out.slice(0, max) + '\n…(뒤 생략)' : out;
}

const MOBILE_ANY = /(?<![0-9])01[016789][ \t.\-‐‑–—]?[0-9]{3,4}(?:[ \t.\-‐‑–—:]?[0-9*＊+xX]{1,4})?(?![0-9])/g;
const WB_SHAPE = /(?<![0-9])[0-9]{4}[ \t]*[-‐‑‒–—−]?[ \t]*[0-9]{4}[ \t]*[-‐‑‒–—−]?[ \t]*[0-9]{4}(?![0-9])/g;
const CODE_S = /(?<![0-9A-Za-z])S ?[0-9]{4,12}(?![0-9A-Za-z])/g;
const CODE_5 = /(?<![0-9A-Za-z,\-])[5$][0-9]{5,12}(?![0-9A-Za-z])/g;
const has = (re, s) => { re.lastIndex = 0; return re.test(s); };
const cnt = (re, s) => (s.match(re) || []).length;

/** 글자 → 건수(값 없음) */
export function countText(text) {
    const s = str(text).normalize('NFC');
    const lines = s.split(/\r?\n/).filter(x => x.trim());
    let masked = 0, plain = 0;
    for (const ln of lines) {
        MOBILE_ANY.lastIndex = 0;
        let m;
        while ((m = MOBILE_ANY.exec(ln))) {
            const after = ln.slice(m.index + m[0].length);
            if (/[*＊+xX]/.test(m[0]) || /^[.\-‐‑–—:]?[*＊+xX]/.test(after)) masked++; else plain++;
        }
    }
    return {
        chars: s.replace(/\s/g, '').length,
        hangul: cnt(/[가-힣]/g, s),
        digits: cnt(/[0-9]/g, s),
        lines: lines.length,
        sendLabel: has(SEND_LABEL, s),
        recvLabel: has(/받[ \t]*는/g, s),
        origLabel: has(ORIG_LABEL, s),
        nameLabel: has(/성[ \t]*명/g, s),
        codeLabel: has(/상[ \t]*품[ \t]*코[ \t]*드/g, s),
        qtyLabel: has(/수[ \t]*량/g, s),
        phoneMasked: masked,
        phonePlain: plain,
        maskedName: cnt(/(?<![가-힣])[가-힣][*＊]{1,3}[가-힣]{0,2}(?![가-힣])/g, s),
        wbShape: cnt(WB_SHAPE, s),
        codeS: cnt(CODE_S, s),
        code5: cnt(CODE_5, s),
    };
}

const yn = (b) => (b ? '있음' : '없음');
/** 판 하나 진단 → 글(사람이 복사해 넘김). p = {n, tag, psm, w, h, angle, conf, text, eng?} — eng 'paddle' = PaddleOCR 한 줄 판(쪽 나누기 없음, conf 0~100) */
export function passReport(p, kind = 'label') {
    const c = countText(p.text);
    const head = `[${p.n}판 ${p.tag} ${p.eng === 'paddle' ? 'paddle' : 'psm' + p.psm}] ${p.w}x${p.h} 기울기 ${Number(p.angle || 0).toFixed(1)}°${p.conf != null ? ` 확신 ${Math.round(p.conf)}` : ''}`;
    const base = `글자 ${c.chars}(한글 ${c.hangul}·숫자 ${c.digits}) 줄 ${c.lines}`;
    const what = kind === 'slip'
        ? `상품코드칸 ${yn(c.codeLabel)} · 수량칸 ${yn(c.qtyLabel)} · S코드 모양 ${c.codeS} · 5로 시작 ${c.code5}`
        : `보내는분 ${yn(c.sendLabel)} · 받는분 ${yn(c.recvLabel)} · 원운송장 ${yn(c.origLabel)} · 성명 ${yn(c.nameLabel)} · 휴대폰 가림 ${c.phoneMasked}·안가림 ${c.phonePlain} · 가린이름 ${c.maskedName} · 송장모양 ${c.wbShape}`;
    return `${head}\n${base} · ${what}\n---\n${shapeText(p.text)}`;
}
// 오류 → 진단 글(정해 둔 종류만 글자 그대로, 그 밖은 모양만 — 오류 문구에 값이 섞여도 새지 않게, 2026-12-14 리뷰)
const ERR_KNOWN = ['시간 초과', '사진을 열지 못함', '크기 못 읽음', '모르는 글자 자료', '연결', 'permission-denied', 'unavailable'];
export function errKind(e) {
    const msg = str(e && (e.code || e.message || e));
    const hit = ERR_KNOWN.find(k => msg.includes(k));
    const name = str(e && e.name).replace(/[^A-Za-z]/g, '').slice(0, 30);
    return `${name || '종류모름'}${hit ? ' · ' + hit : ''} · ${shapeText(msg, 60)}`;
}
const pct = (v) => Math.round(Number(v) * 100);
/** 영역(비율) → 글 */
export const areaText = (a) => (a ? `x ${pct(a.x0)}~${pct(a.x1)}% · y ${pct(a.y0)}~${pct(a.y1)}%` : '전체');
