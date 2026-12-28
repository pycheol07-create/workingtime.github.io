// js/lib/hangul-keys.js — 한글 자판 상태로 들어온 바코드를 영문으로 되돌린다(2026-12-28 사용자 요청).
//   USB 스캐너는 키보드라서 한글 상태면 S123456 이 'ㄴ123456' 으로 들어온다. 두벌식 자판에서 같은 키의 영문(대문자)으로 바꾼다.
//   사람이 치는 한글(상품명·이름)은 건드리지 않는다 — 낱자(ㄴ·ㅎ…)와 숫자만으로 된 글자일 때만 바꾼다. 순수 계산(DOM 없음).
const KEYS = { ㅂ: 'Q', ㅃ: 'Q', ㅈ: 'W', ㅉ: 'W', ㄷ: 'E', ㄸ: 'E', ㄱ: 'R', ㄲ: 'R', ㅅ: 'T', ㅆ: 'T', ㅛ: 'Y', ㅕ: 'U', ㅑ: 'I', ㅐ: 'O', ㅒ: 'O', ㅔ: 'P', ㅖ: 'P',
    ㅁ: 'A', ㄴ: 'S', ㅇ: 'D', ㄹ: 'F', ㅎ: 'G', ㅗ: 'H', ㅓ: 'J', ㅏ: 'K', ㅣ: 'L', ㅋ: 'Z', ㅌ: 'X', ㅊ: 'C', ㅍ: 'V', ㅠ: 'B', ㅜ: 'N', ㅡ: 'M',
    ㄳ: 'RT', ㄵ: 'SW', ㄶ: 'SG', ㄺ: 'FR', ㄻ: 'FA', ㄼ: 'FQ', ㄽ: 'FT', ㄾ: 'FX', ㄿ: 'FV', ㅀ: 'FG', ㅄ: 'QT', ㅘ: 'HK', ㅙ: 'HO', ㅚ: 'HL', ㅝ: 'NJ', ㅞ: 'NP', ㅟ: 'NL', ㅢ: 'ML' };
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ', JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const partsOf = (ch) => { const n = ch.charCodeAt(0) - 0xac00; return n < 0 || n > 11171 ? null : [CHO[Math.floor(n / 588)], JUNG[Math.floor(n / 28) % 21], JONG[n % 28].trim()]; };

/** 한글이 섞인 글자를 같은 키의 영문 대문자로('네01' → 'SP01'). 한글이 없으면 그대로. 등록된 바코드와 정확히 맞춰 볼 때만 쓴다 */
export const hangulToKeys = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[ㄱ-ㅎㅏ-ㅣ가-힣]/g, (ch) => (partsOf(ch) || [ch]).map(x => (x ? KEYS[x] || x : '')).join(''));

/** 찍은 글자 → 읽을 코드. 낱자 + 숫자 3개 이상(ㄴ123456 · ㅎㅎㄴ907-ㅔㅆㄹ040)만 영문으로 되돌리고, 그 밖의 글자는 앞뒤 공백만 없앤다 */
export function scanCode(v) {
    const t = String(v == null ? '' : v).trim();
    return /^[A-Za-z0-9ㄱ-ㅎㅏ-ㅣ_-]+$/.test(t) && /[ㄱ-ㅎㅏ-ㅣ]/.test(t) && (t.match(/\d/g) || []).length >= 3 ? hangulToKeys(t) : t;
}

/** 글자 끝 받침이 ㄴ 인가 → 받침을 뗀 글자 | ''. 이름 '김나' 를 치고 바로 S123456 을 찍으면 '김난123456' 이 된다 */
export function dropFinalN(text) {
    const s = String(text || ''), ch = s.slice(-1), p = ch && partsOf(ch);
    return p && p[2] === 'ㄴ' ? s.slice(0, -1) + String.fromCharCode(ch.charCodeAt(0) - JONG.indexOf('ㄴ')) : '';
}

/** keydown → 눌린 키의 글자. 한글 입력 중이면 key 가 'Process' 나 한글이라 자판 자리(code)로 읽는다. 글자가 아니면 e.key 그대로 */
export function keyChar(e) {
    if (e.key !== 'Process' && !/^[ㄱ-ㅎㅏ-ㅣ가-힣]$/.test(e.key)) return e.key;
    const m = /^(?:Key([A-Z])|(?:Digit|Numpad)(\d))$/.exec(e.code || '');
    return m ? m[1] || m[2] : e.code === 'Minus' ? '-' : e.key;
}
