// === js/lib/ship-draft.js ===
// 출고요청 초안 — GIP 통합출고요청 행 → 직진배송·에이블리 도착보장 출고요청 초안 내용(규칙·줄·메모·기준 문구).
// Python 판 앱\출고요청초안\규칙.py · 초안.py(직진결과·에블결과)를 그대로 옮긴 것. DOM·SheetJS·Firestore 없음(node --test 대상).
// 계약: 같은 입력이면 같은 결과 — 공용 사례 tests/fixtures/ship-draft-cases.json(기대값은 Python 이 만듦,
//       앱\출고요청초안\tests\사례만들기.py), 시험 tests/ship-draft.test.js · 앱\출고요청초안\tests\test_JS계약.py.
// 한쪽 규칙만 바꾸면 두 시험이 깨진다 — 병행 기간(2026-12-10~)에는 규칙을 바꾸지 않기로 함(설계 웹이식_설계.md).
import { PY_WS, pyStr, pyStrip, pyFloat, pyCmp } from './ship-core.js?v=3f51c85901fe-2635600f';

/** 기준값 — 앱\출고요청초안\설정.json 의 직진·에블 '기준' 과 같아야 한다(계약 시험이 확인). */
export const DRAFT_RULES = Object.freeze({
    zikjin: Object.freeze({ 최소수량: 2, 자사재고_뺌_이하: 2, 노출유지_수량: 1, 정기요일: ['월', '수'], 정기아닌날_담을상태: ['긴급', '품절보충'] }),
    ably: Object.freeze({ 최소수량: 0, 자사재고_뺌_이하: 2, 정기요일: ['월', '수'], 정기아닌날_담을상태: ['꼭채워', '품절보충'] }),
});

export const ZIKJIN_REQUIRED = ['어드민상품코드', '배분_직진', '자사재고', '직진상태', '직진SKU', '상품명', '옵션'];
export const ZIKJIN_OPTIONAL = ['배분_직진_전체', '로케이션', '직진옵션ID', '출고가능', '출고요청가능일', '배분사유', '대표코드', '직진노출유지'];
export const ABLY_REQUIRED = ['어드민상품코드', '배분_도착보장_전체', '자사재고', '에블상태', '에이블리SKU',
    '에블상품명', '에블옵션정보', '상품명', '옵션'];
export const ABLY_OPTIONAL = ['배분_도착보장', '로케이션', '에블-4일', '출고가능', '출고요청가능일', '배분사유'];
export const DATE_COL_RE = /^직진\d{2}-\d{2}$/;         // GIP 직진 일별 판매 열
export const EXPO_SHEET = '직진노출유지';
export const EXPO_NEED = ['대표코드', '전체옵션_직진재고', '전체옵션_직진입고대기'];
/** GIP 에서 읽을 열 — Python 초안.GIP읽기 의 '열' 과 같은 순서 */
export function wantedCols(dateCols) {
    return [...new Set([...ZIKJIN_REQUIRED, ...ZIKJIN_OPTIONAL, ...ABLY_REQUIRED, ...ABLY_OPTIONAL, ...dateCols])];
}

// ── Python 흉내 ─────────────────────────────────
/** 규칙._s — None 은 빈 글자, 정수인 소수는 정수, 앞뒤 공백 없앰 */
export function s_(v) {
    return v === null || v === undefined ? '' : pyStrip(pyStr(v));
}
/** 규칙._n — float(v or 0), 실패하면 0 */
export function n_(v) {
    if (v === null || v === undefined || v === '' || v === false || v === 0) return 0;
    const f = pyFloat(v);
    return f === null ? 0 : f;
}
/** f-string 에 넣은 숫자·글자 (규칙._int 를 거친 값) */
const f_ = (v) => pyStr(v);
const cpArr = (s) => Array.from(s);
/** Python 글자 비교(코드 포인트 순) */
export function cpCmp(a, b) {
    if (a === b) return 0;
    const A = cpArr(a), B = cpArr(b);
    const n = Math.min(A.length, B.length);
    for (let i = 0; i < n; i++) {
        const x = A[i].codePointAt(0), y = B[i].codePointAt(0);
        if (x !== y) return x < y ? -1 : 1;
    }
    return A.length - B.length;
}
/** 안정 정렬 — 키는 글자 배열(상품명, 옵션) */
function sortByNameOpt(arr) {
    const k = arr.map((x, i) => [s_(x.g['상품명']), s_(x.g['옵션']), i, x]);
    k.sort((p, q) => cpCmp(p[0], q[0]) || cpCmp(p[1], q[1]) || p[2] - q[2]);
    return k.map(p => p[3]);
}

/** Python round(x, 1) — 정확한 이진 값 기준, 딱 절반이면 짝수 쪽 */
export function pyRound1(x) {
    if (!Number.isFinite(x)) return x;
    const neg = x < 0;
    const t = Math.abs(x).toFixed(100);              // 정확한 십진 전개(double 은 유한)
    const [ip, fp] = t.split('.');
    const keep = ip + fp[0];                          // 소수 첫째 자리까지(정수로)
    const rest = fp.slice(1).replace(/0+$/, '');
    let up;
    if (rest === '') up = false;
    else if (rest[0] > '5') up = true;
    else if (rest[0] < '5') up = false;
    else up = rest.length > 1 ? true : (Number(keep[keep.length - 1]) % 2 === 1);
    let v = BigInt(keep) + (up ? 1n : 0n);
    const r = Number(v) / 10;
    return neg ? -r : r;
}

/** Python format(x, 'g') (유효숫자 6자리) */
export function pyG(x) {
    if (!Number.isFinite(x)) return Number.isNaN(x) ? 'nan' : (x > 0 ? 'inf' : '-inf');
    if (x === 0) return Object.is(x, -0) ? '-0' : '0';
    const [m, e] = x.toExponential(5).split('e');
    const exp = Number(e);
    if (exp >= -4 && exp < 6) {
        let s = x.toFixed(Math.max(0, 5 - exp));
        if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
        return s;
    }
    const mm = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m;
    return `${mm}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
}

export const WEEKDAYS = '월화수목금토일';
const pad2 = (n) => String(n).padStart(2, '0');

// ── 날짜·이름 ─────────────────────────────────────
function stemOf(name) {
    const base = String(name).split(/[\\/]/).pop();
    const i = base.lastIndexOf('.');
    return i > 0 ? base.slice(0, i) : base;            // Path.stem (점으로 시작하는 이름은 그대로)
}
const FILE_DATE_RE = /(?<!\d)20\d{6}(?!\d)/g;
/** 초안.파일날짜 — 파일 이름의 마지막 YYYYMMDD → {y,m,d,wd(월=0)}. 없거나 날짜가 아니면 null */
export function fileDate(name) {
    const all = stemOf(name).match(FILE_DATE_RE);
    if (!all) return null;
    const t = all[all.length - 1];
    const y = +t.slice(0, 4), m = +t.slice(4, 6), d = +t.slice(6, 8);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return { y, m, d, wd: (dt.getUTCDay() + 6) % 7 };
}
/** 초안.날짜표시 — 결과 파일 이름의 (MMDD) */
export function dateLabel(name) {
    const all = stemOf(name).match(FILE_DATE_RE);
    return all ? all[all.length - 1].slice(4) : cpArr(stemOf(name)).slice(-4).join('');
}
const baseName = (name) => String(name).split(/[\\/]/).pop();

// ── 규칙.py ───────────────────────────────────────
function list_(v) {
    if (typeof v === 'string') v = [v];
    return (v || []).map(s_).filter(Boolean);
}
const 담을상태 = (rules, def) => list_(rules.정기아닌날_담을상태 ?? def);
/** 규칙.정기일아님 — 정기일이 아니면 그 요일 글자, 정기일이거나 날짜를 모르면 null */
function notRegular(rules, day) {
    if (!day) return null;
    const wd = WEEKDAYS[day.wd];
    const reg = new Set(list_(rules.정기요일 ?? ['월', '수']).map(x => cpArr(x)[0]));
    return reg.has(wd) ? null : wd;
}
/** 규칙.출고불가 */
export function cannotShip(g) {
    const v = s_(g['출고가능']).toUpperCase();
    if (v) return v === 'X';
    return Boolean(s_(g['출고요청가능일']));
}
function warns(g) {
    const m = [];
    if (cannotShip(g)) m.push('⚠ 출고가능 X — 확인');
    if (s_(g['출고요청가능일'])) m.push(`⚠ 출고요청가능일 ${s_(g['출고요청가능일'])}`);
    return m;
}
const has = (rules, k) => Object.prototype.hasOwnProperty.call(rules, k);
const get = (rules, k, def) => (has(rules, k) ? rules[k] : def);
function need(rules, k) {
    if (!has(rules, k)) throw new Error(`KeyError: '${k}'`);
    return rules[k];
}

export const ZIKJIN_DEFAULT_PICK = ['긴급', '품절보충'];
export const ABLY_DEFAULT_PICK = ['꼭채워', '품절보충'];

/** 규칙.직진고르기 */
export function pickZikjin(rows, rules, day = null) {
    const 최소 = need(rules, '최소수량');
    const 뺌기준 = need(rules, '자사재고_뺌_이하');
    const 비정기 = notRegular(rules, day);
    const 담을 = 담을상태(rules, ZIKJIN_DEFAULT_PICK);
    const 담기 = [], 뺌 = [], 본것 = new Set();
    for (const g of rows) {
        const 코드 = s_(g['어드민상품코드']);
        let 배분 = n_(g['배분_직진']);
        const 정기아님 = 배분 <= 0 && n_(g['배분_직진_전체']) > 0;
        if (정기아님) 배분 = n_(g['배분_직진_전체']);
        if (!코드 || 배분 <= 0 || 본것.has(코드)) continue;
        본것.add(코드);
        const 자사 = n_(g['자사재고']);
        const 기본 = { 상품코드: 코드, g, 배분, 자사재고: 자사 };
        if (!s_(g['직진SKU'])) { 뺌.push({ ...기본, 이유: '직진SKU 없음' }); continue; }
        if (s_(g['직진상태']).includes('초도제안')) { 뺌.push({ ...기본, 이유: '초도제안' }); continue; }
        if (자사 <= 뺌기준) { 뺌.push({ ...기본, 이유: `자사재고 ${f_(자사)}장 (${f_(뺌기준)}장 이하)` }); continue; }
        if (비정기 && !담을.some(w => s_(g['직진상태']).includes(w))) {
            뺌.push({ ...기본, 이유: `${비정기}요일은 정기일 아님 — ${담을.join('·')}만 담음` }); continue;
        }
        const 메모 = 정기아님 ? ['정기 요청일 아님 (GIP 배분_직진 0, 전체 배분으로 담음)'] : [];
        let 수량 = 배분;
        if (수량 < 최소) { 메모.push(`배분 ${f_(배분)}→${f_(최소)} (최소 ${f_(최소)}장)`); 수량 = 최소; }
        if (수량 > 자사) { 메모.push(`자사재고 ${f_(자사)}장으로 줄임`); 수량 = 자사; }
        메모.push(...warns(g));
        담기.push({ ...기본, 수량, 메모: 메모.join(' · ') });
    }
    return [담기, 뺌];
}

const OPT_RE = new RegExp(`[${PY_WS}\\[\\]]`, 'g');
const optText = (v) => s_(v).replace(OPT_RE, '');
const isNone = (v) => v === null || v === undefined;

/** 규칙.노출유지 */
export function keepExposed(rows, expo, 담기, rules) {
    const 수량 = get(rules, '노출유지_수량', 1);
    const 뺌기준 = need(rules, '자사재고_뺌_이하');
    const 담은대표 = new Set(담기.map(x => s_(x.g['대표코드'])));
    const 옵션들 = new Map();
    for (const g of rows) {
        const k = s_(g['대표코드']);
        if (!옵션들.has(k)) 옵션들.set(k, []);
        옵션들.get(k).push(g);
    }
    const 보낼수있음 = (g) => Boolean(s_(g['직진SKU']) && !s_(g['직진상태']).includes('초도제안') && n_(g['자사재고']) > 뺌기준);
    const 추가 = [], 못함 = [];
    for (const e of expo) {
        const 대표 = s_(e['대표코드']);
        if (!대표 || 담은대표.has(대표)) continue;
        담은대표.add(대표);
        if (isNone(e['전체옵션_직진재고']) || isNone(e['전체옵션_직진입고대기'])) {
            const g0 = { 상품명: e['상품명'] ?? null, 옵션: e['노출옵션'] ?? null, 직진상태: '' };
            못함.push({ 상품코드: 대표, g: g0, 배분: 0, 자사재고: '',
                이유: '노출 유지: 노출유지 시트 직진재고 칸이 비어 판단 못 함 — 직접 확인' });
            continue;
        }
        if (n_(e['전체옵션_직진재고']) + n_(e['전체옵션_직진입고대기']) >= 1) continue;
        const 후보 = 옵션들.get(대표) || [];
        const 노출행 = 후보.find(g => s_(g['직진노출유지']).startsWith('노출옵션'))
            || 후보.find(g => optText(g['옵션']) === optText(e['노출옵션'])) || null;
        let 고름, 메모;
        if (노출행 !== null && 보낼수있음(노출행)) {
            고름 = 노출행; 메모 = ['노출 유지 — 직진 전 옵션 품절, 노출옵션'];
        } else {
            let 이유;
            if (노출행 === null) 이유 = 'GIP 에 노출옵션 행 없음';
            else if (!s_(노출행['직진SKU'])) 이유 = '노출옵션 직진SKU 없음';
            else if (s_(노출행['직진상태']).includes('초도제안')) 이유 = '노출옵션 초도제안';
            else 이유 = `노출옵션 자사재고 ${f_(n_(노출행['자사재고']))}장`;
            const 남은 = 후보.filter(g => g !== 노출행 && 보낼수있음(g))
                .map((g, i) => [[cannotShip(g) ? 1 : 0, -n_(g['자사재고'])], i, g])
                .sort((p, q) => pyCmp(p[0], q[0]) || p[1] - q[1]).map(p => p[2]);
            if (!남은.length) {
                const g0 = 노출행 || { 상품명: e['상품명'] ?? null, 옵션: e['노출옵션'] ?? null, 직진상태: '' };
                못함.push({ 상품코드: s_(g0['어드민상품코드']) || 대표, g: g0, 배분: 0, 자사재고: n_(g0['자사재고']),
                    이유: `노출 유지: 보낼 옵션 없음 (${이유}, 다른 옵션도 자사재고 ${f_(뺌기준)}장 이하)` });
                continue;
            }
            고름 = 남은[0]; 메모 = [`노출 유지 — 직진 전 옵션 품절, 노출옵션 대신 (${이유})`];
        }
        const 자사 = n_(고름['자사재고']);
        추가.push({ 상품코드: s_(고름['어드민상품코드']), g: 고름, 배분: 0, 자사재고: 자사,
            수량: Math.min(수량, 자사), 메모: [...메모, ...warns(고름)].join(' · ') });
    }
    return [추가, 못함];
}

/** 규칙.직진합치기 → [담기, 뺌, 노출추가 수, 노출못함 수] */
export function mergeZikjin(rows, expo, rules, day = null) {
    let [담기, 뺌] = pickZikjin(rows, rules, day);
    const [노출추가, 노출못함] = expo && expo.length ? keepExposed(rows, expo, 담기, rules) : [[], []];
    const 노출코드 = new Set(노출추가.map(x => x.상품코드));
    뺌 = 뺌.filter(x => !노출코드.has(x.상품코드));
    const 뺀코드 = new Set(뺌.map(x => x.상품코드));
    담기 = sortByNameOpt([...담기, ...노출추가]);
    뺌 = [...뺌, ...노출못함.filter(x => !뺀코드.has(x.상품코드))];
    return [담기, 뺌, 노출추가.length, 노출못함.length];
}

/** 규칙.에블고르기 */
export function pickAbly(rows, rules, day = null) {
    const 최소 = get(rules, '최소수량', 0);
    const 뺌기준 = need(rules, '자사재고_뺌_이하');
    const 비정기 = notRegular(rules, day);
    const 담을 = 담을상태(rules, ABLY_DEFAULT_PICK);
    const 담기 = [], 뺌 = [], 본것 = new Set();
    for (const g of rows) {
        const 코드 = s_(g['어드민상품코드']);
        const 배분 = n_(g['배분_도착보장_전체']);
        if (!코드 || 배분 <= 0 || 본것.has(코드)) continue;
        본것.add(코드);
        const 자사 = n_(g['자사재고']);
        const 기본 = { 상품코드: 코드, g, 배분, 자사재고: 자사 };
        if (!s_(g['에이블리SKU'])) { 뺌.push({ ...기본, 이유: '에이블리SKU 없음' }); continue; }
        if (s_(g['에블상태']).includes('초도')) { 뺌.push({ ...기본, 이유: '초도' }); continue; }
        if (자사 <= 뺌기준) { 뺌.push({ ...기본, 이유: `자사재고 ${f_(자사)}장 (${f_(뺌기준)}장 이하)` }); continue; }
        if (비정기 && !담을.some(w => s_(g['에블상태']).includes(w))) {
            뺌.push({ ...기본, 이유: `${비정기}요일은 정기일 아님 — ${담을.join('·')}만 담음` }); continue;
        }
        const 메모 = [];
        let 수량 = 배분;
        if (최소 && 수량 < 최소) { 메모.push(`배분 ${f_(배분)}→${f_(최소)} (최소 ${f_(최소)}장)`); 수량 = 최소; }
        if (수량 > 자사) { 메모.push(`자사재고 ${f_(자사)}장으로 줄임`); 수량 = 자사; }
        if (!isNone(g['배분_도착보장']) && n_(g['배분_도착보장']) <= 0) 메모.push('정기 요청일 아님 (GIP 배분_도착보장 0)');
        메모.push(...warns(g));
        담기.push({ ...기본, 수량, 메모: 메모.join(' · ') });
    }
    return [sortByNameOpt(담기), 뺌];
}

// ── 초안.py (직진결과·에블결과) ─────────────────────
/** 초안.직진4일 — 끝 4일 평균(소수 한 자리), 열이 없으면 null */
export function zikjin4day(g, dateCols) {
    if (!dateCols || !dateCols.length) return null;
    let t = 0;
    for (const c of dateCols) t += n_(g[c]);
    return pyRound1(t / dateCols.length);
}
/** 초안.규칙4문구 */
export function rule4Text(heads, base) {
    if (heads.has('출고가능')) return base;
    if (heads.has('출고요청가능일')) return base + " (GIP 에 '출고가능' 열이 없어 출고요청가능일 있는 상품을 출고가능 X 로 봄)";
    return "⚠ GIP 에 '출고가능'·'출고요청가능일' 열이 모두 없어 규칙 4를 못 함 — 직접 확인";
}
/** 초안.비고 — 메모 중 ⚠ 부분만 */
export function remark(memo) {
    const w = (memo || '').split(' · ').filter(m => m.startsWith('⚠'));
    return w.join(' · ') || null;
}
function checkCols(heads, required, name) {
    const miss = required.filter(c => !heads.has(c));
    if (miss.length) throw new Error(`GIP 첫 시트에 ${name} 열이 없습니다: ${miss.join(', ')}`);
}
function weekdayText(rules, day, stateName, 담을) {
    const 비정기 = notRegular(rules, day);
    const reg = get(rules, '정기요일', ['월', '수']);
    const regText = typeof reg === 'string' ? cpArr(reg).join('·') : reg.join('·');
    return `정기 요일(${regText})이 아닌 날은 ${stateName} ${담을.join('·')}만 담음 — `
        + (day === null ? '파일 이름에 날짜가 없어 적용 안 함 ⚠'
            : `이 파일 ${pad2(day.m)}/${pad2(day.d)}(${WEEKDAYS[day.wd]}) → ` + (비정기 ? '적용함' : '정기일이라 적용 안 함'));
}
function backRows(담기, 뺌, stateCol, keyCol) {
    const memo = 담기.filter(x => x.메모).map(x => [x.상품코드, s_(x.g[keyCol]), s_(x.g['상품명']), s_(x.g['옵션']), x.수량, x.메모]);
    const out = 뺌.map(x => [x.상품코드, s_(x.g['상품명']), s_(x.g['옵션']), x.배분, x.자사재고, s_(x.g[stateCol]), x.이유]);
    return [memo, out];
}
function countLine(담기) {
    const total = 담기.reduce((a, x) => a + x.수량, 0);
    return `${담기.length}개 / ${pyG(total)}장 (⚠ 확인할 것 ${담기.filter(x => x.메모.includes('⚠')).length}개 · `
        + `메모 있는 상품 ${담기.filter(x => x.메모).length}개 — '초안 메모' 시트)`;
}
/** now = {y, m, d, H, M} (화면을 연 PC 시각) */
const nowText = (t) => `${t.y}-${pad2(t.m)}-${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}`;
const nowHM = (t) => `${pad2(t.H)}${pad2(t.M)}`;
const headSet = (gipD) => (gipD.heads instanceof Set ? gipD.heads : new Set(gipD.heads));

/** 뒤 시트 머리 — '상품코드'+'SKU' 가 같이 있으면 출고 2단계가 대응표로 읽으므로 SKU 를 '번호' 로 */
export function backHeads(keyCol, stateCol, allocName) {
    return [['어드민상품코드', keyCol.replace('SKU', ' 번호'), '상품명', '옵션', '수량', '메모(⚠ = 확인할 것)'],
        ['상품코드', '상품명', '옵션', `GIP ${allocName}`, '자사재고', stateCol, '뺀 이유']];
}
export const MEMO_SHEET_WIDTHS = [12, 14, 34, 22, 7, 70];
export const OUT_SHEET_WIDTHS = [12, 34, 22, 12, 9, 16, 50];

/** 초안.직진결과 */
export function zikjinResult(gipName, gipD, rules, now) {
    const heads = headSet(gipD);
    checkCols(heads, ZIKJIN_REQUIRED, '직진');
    const rows = gipD.rows;
    const day = fileDate(gipName);
    let expo = gipD.expo || [], expoWarn = '';
    if (gipD.expoErr) expoWarn = `⚠ 노출유지 시트를 못 읽어 규칙 5를 건너뜀 — 직접 확인 (${gipD.expoErr})`;
    else if (gipD.expo === null || gipD.expo === undefined) expoWarn = 'GIP 에 직진노출유지 시트가 없어 규칙 5 없음';
    if (expo.length && !rows.some(g => s_(g['대표코드']))) {
        expo = []; expoWarn = '⚠ GIP 본 시트에 대표코드 열이 없어 규칙 5를 건너뜀 — 직접 확인';
    }
    const [담기, 뺌, 노출수, 노출못함] = mergeZikjin(rows, expo, rules, day);
    const lines = 담기.map(x => {
        const g = x.g;
        return [s_(g['직진SKU']), x.상품코드, s_(g['로케이션']) || null, s_(g['상품명']), s_(g['옵션']), x.자사재고,
            zikjin4day(g, gipD.dateCols), x.수량, remark(x.메모), s_(g['직진옵션ID']) || null];
    });
    const [memoRows, outRows] = backRows(담기, 뺌, '직진상태', '직진SKU');
    const 담을 = 담을상태(rules, ZIKJIN_DEFAULT_PICK);
    const 뺌기준 = f_(rules['자사재고_뺌_이하']);
    const criteria = [
        ['GIP 파일', baseName(gipName)],
        ['만든 시각', nowText(now)],
        ['담은 상품', countLine(담기)],
        ['뺀 상품', `${뺌.length}개 ('뺀 상품' 시트)`],
        ['규칙 1', 'GIP 배분_직진 > 0 인 상품 + 정기 요청일이 아니어도 배분_직진_전체 > 0 이면 담고 메모'],
        ['규칙 2', `뺌: 직진SKU 없음 · 초도제안 · 자사재고 ${뺌기준}장 이하`],
        ['규칙 3', `수량 = 배분_직진(0이면 배분_직진_전체), 최소 ${f_(rules['최소수량'])}장, 자사재고를 넘지 않음`],
        ['규칙 4', rule4Text(heads, '출고가능 X · 출고요청가능일 있는 상품은 담고 상품코드 칸 메모·비고 칸에 ⚠')],
        ['규칙 5', `직진노출유지 상품: 직진 전 옵션 품절(재고+입고대기 0)이면 ${f_(get(rules, '노출유지_수량', 1))}장 — 노출옵션, `
            + `노출옵션에 본사 재고 여유(${뺌기준}장 초과)가 없으면 본사 재고가 가장 많은 다른 옵션. `
            + `담은 상품 ${노출수}개 · 못 담은 상품 ${노출못함}개('뺀 상품' 시트)` + (expoWarn ? ` · ${expoWarn}` : '')],
        ['규칙 6', weekdayText(rules, day, '직진상태', 담을)],
        ['하지 않는 것', '배수 조정 · 일괄 추가 · 신상 시트 — 담당자가 이 파일에서 고친다'],
        ['열 출처', '지그재그SKU번호=직진SKU · 가용재고=자사재고 · 4일평균발주=GIP 직진 일별 판매 끝 4일 평균(참고값) · '
            + '비고=초안 확인 메모(출고자동화는 읽지 않음, 지워도 됨) · 옵션id=직진옵션ID'],
    ];
    return { 담기, 뺌, lines, memos: 담기.map(x => x.메모 || null), memoRows, outRows, criteria,
        fileHead: `직진배송_출고요청_초안_(${dateLabel(gipName)})_${nowHM(now)}` };
}

/** 초안.에블결과 */
export function ablyResult(gipName, gipD, rules, now) {
    const heads = headSet(gipD);
    checkCols(heads, ABLY_REQUIRED, '에이블리');
    const day = fileDate(gipName);
    const [담기, 뺌] = pickAbly(gipD.rows, rules, day);
    const lines = 담기.map(x => {
        const g = x.g;
        return [null, s_(g['에이블리SKU']), null, s_(g['에블상품명']), s_(g['에블옵션정보']), x.수량,
            x.상품코드, s_(g['상품명']), s_(g['옵션']), x.자사재고,
            s_(g['에블-4일']) ? n_(g['에블-4일']) : null, s_(g['로케이션']) || null];
    });
    const [memoRows, outRows] = backRows(담기, 뺌, '에블상태', '에이블리SKU');
    const 최소 = get(rules, '최소수량', 0);
    const 담을 = 담을상태(rules, ABLY_DEFAULT_PICK);
    const criteria = [
        ['GIP 파일', baseName(gipName)],
        ['만든 시각', nowText(now)],
        ['담은 상품', countLine(담기)],
        ['뺀 상품', `${뺌.length}개 ('뺀 상품' 시트)`],
        ['규칙 1', 'GIP 배분_도착보장_전체 > 0 인 상품 (정기 요청일이 아닌 상품도 담고 메모)'],
        ['규칙 2', `뺌: 에이블리SKU 없음 · 초도 · 자사재고 ${f_(rules['자사재고_뺌_이하'])}장 이하`],
        ['규칙 3', '수량 = 배분_도착보장_전체 그대로' + (최소 ? `, 최소 ${f_(최소)}장` : '') + ', 자사재고를 넘지 않음'],
        ['규칙 4', rule4Text(heads, '출고가능 X · 출고요청가능일 있는 상품은 담고 어드민상품코드 칸 메모에 ⚠')],
        ['규칙 5', weekdayText(rules, day, '에블상태', 담을)],
        ['하지 않는 것', '배수 조정 · 일괄 추가 · 바코드·패키지명 입력 — 담당자가 이 파일에서 고친다'],
        ['열 출처', 'SKU번호=에이블리SKU · 상품명/옵션정보=에블상품명/에블옵션정보 · 가용재고=자사재고 · '
            + '4일평균발주=에블-4일 · 로케이션=GIP 로케이션'],
    ];
    return { 담기, 뺌, lines, memos: 담기.map(x => x.메모 || null), memoRows, outRows, criteria,
        fileHead: `도착보장_출고요청_초안_(${dateLabel(gipName)})_${nowHM(now)}` };
}

/** 플랫폼별 쓰기 정보 (초안.플랫폼 과 같음) */
export const PLATFORMS = Object.freeze({
    zikjin: { result: zikjinResult, template: 'zikjin', noteCol: 2, keyCol: '직진SKU', stateCol: '직진상태', allocName: '배분_직진', label: '직진배송' },
    ably: { result: ablyResult, template: 'ably', noteCol: 7, keyCol: '에이블리SKU', stateCol: '에블상태', allocName: '배분_도착보장_전체', label: '에이블리 도착보장' },
});

/** 계약 시험용 — 결과를 JSON 비교 모양으로(원 행 g 는 뺌) */
export function contractView(r) {
    return {
        담기: r.담기.map(x => [x.상품코드, x.수량, x.배분, x.자사재고, x.메모]),
        뺌: r.뺌.map(x => [x.상품코드, x.배분, x.자사재고, x.이유]),
        줄들: r.lines, 메모들: r.memos, 메모줄: r.memoRows, 뺌줄: r.outRows,
        기준항목: r.criteria, 파일머리: r.fileHead,
    };
}
