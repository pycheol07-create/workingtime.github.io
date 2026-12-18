// === js/lib/ship-final.js ===
// 출고요청 확정본 — 담당자가 엑셀에서 고친 초안(첫 시트)의 값만 읽어 실제 요청 양식에 다시 채운다(2026-12-18, 앱\출고요청초안\확정본_설계.md).
//   플랫폼은 첫 시트 머리글로 알아본다(파일 이름은 안 봄). 확정본 = 첫 시트만 · 셀 메모·뒤 시트 없음 · 직진 비고의 초안 ⚠ 조각 지움.
//   쓰기는 초안과 같은 draftBytes(backSheets:false, cellNotes:false) — 견본 줄 서식·조건부서식·필터가 실제 파일과 같다.
//   화면(js/ship-draft-ui.js)에는 건수·줄 번호·파일 이름만 낸다(상품명 등 값은 안 냄). X(SheetJS)·JSZip 은 넘겨받는다.

import { draftBytes, TEMPLATE_SPEC } from './ship-draft-xlsx.js?v=96439aa6cc9f-dd4355fd';
import { ILLEGAL } from './ship-write.js?v=d6fca35bc7c9-24966730';

/** 플랫폼별 열 번호(1 기준) — TEMPLATE_SPEC.heads 순서. ids = 숫자로 바뀌면 글자로 되돌릴 번호 칸 */
export const FINAL_COLS = Object.freeze({
    zikjin: { sku: 1, code: 2, qty: 8, remark: 9, ids: [1, 10], label: '직진배송' },
    ably: { sku: 2, code: 7, qty: 6, remark: null, ids: [2, 3], label: '에이블리 도착보장' },
});
/** NAS 외부출고 안의 하위 폴더 */
export const FINAL_DIRS = Object.freeze({ zikjin: '직진배송_출고요청', ably: '도착보장_출고요청' });
/** 고친 초안에서 읽는 줄 상한(머리글 제외) — 열 전체에 서식을 칠한 파일이 100만 줄로 읽히지 않게 */
export const FINAL_MAX_ROWS = 5000;

/** 실제 요청 파일 이름(11/27 까지 NAS 에 있던 모양 — 에블은 '_' 없이 붙음) */
export const finalName = (key, mmdd) => (key === 'zikjin' ? `직진배송_출고요청_(${mmdd}).xlsx` : `도착보장_출고요청(${mmdd}).xlsx`);

const pad2 = (n) => String(n).padStart(2, '0');
/** 파일 이름의 (MMDD) — 숫자 4자리이고 실제 있는 월·일일 때만. 없으면 오늘. → { mmdd, fromName } */
export function finalDate(fileName, now = new Date()) {
    const all = [...String(fileName || '').matchAll(/\((\d{4})\)/g)];
    for (const m of all.reverse()) {
        const mm = Number(m[1].slice(0, 2)), dd = Number(m[1].slice(2));
        const days = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm] || 0;
        if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= days) return { mmdd: m[1], fromName: true };
    }
    return { mmdd: pad2(now.getMonth() + 1) + pad2(now.getDate()), fromName: false };
}

/** 머리글 비교용 — 줄바꿈 \r\n → \n, 앞뒤 빈칸 정리 */
export const normHead = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();

/** 직진 비고 — 초안이 넣은 ⚠ 조각(ship-draft.remark)만 뺀다. 남는 것이 없으면 null */
export function stripDraftRemark(v) {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'string') return v;
    const keep = v.split(' · ').map(x => x.trim()).filter(x => x && !x.startsWith('⚠'));
    return keep.length ? keep.join(' · ') : null;
}

const cellAt = (X, ws, r, c) => ws[X.utils.encode_cell({ r: r - 1, c: c - 1 })];
/** 칸이 비었나(없음·빈 글자·값 없는 칸) — 수식만 있고 값이 없는 칸은 비지 않은 것으로 본다(검사에서 멈춤) */
function isBlank(cell) {
    if (!cell) return true;
    if (cell.f && cell.v === undefined) return false;
    if (cell.t === 'z' || cell.v === undefined || cell.v === null) return true;
    return cell.t === 's' && String(cell.v).trim() === '';
}

/** 첫 시트 머리글로 플랫폼 알아보기 → 'zikjin'|'ably'|null */
export function detectFinal(X, ws) {
    for (const key of Object.keys(FINAL_COLS)) {
        const spec = TEMPLATE_SPEC[key];
        const ok = spec.heads.every((h, j) => normHead(cellAt(X, ws, spec.headRows, j + 1)?.v) === normHead(h));
        if (ok) return key;
    }
    return null;
}

/**
 * 고친 초안 읽기·검사.
 * @returns {{ key: string|null, mmdd: string, fromName: boolean, lines: any[][], count: number, qty: number,
 *             problems: string[], notes: string[], hidden: number, dups: number, skuBlank: number }}
 *   problems 가 있으면 확정본을 만들지 않는다. notes 는 요약에만(그대로 만듦).
 */
export function readEdited(X, bytes, fileName = '', now = new Date()) {
    const wb = X.read(bytes, { type: 'array', sheets: 0, cellStyles: true, cellNF: true, cellFormula: true, cellDates: false,
        cellHTML: false, cellText: false, sheetRows: FINAL_MAX_ROWS + 3 });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const { mmdd, fromName } = finalDate(fileName, now);
    const out = { key: null, mmdd, fromName, lines: [], count: 0, qty: 0, problems: [], notes: [], hidden: 0, dups: 0, skuBlank: 0 };
    if (!ws) { out.problems.push('첫 시트를 읽지 못했습니다.'); return out; }
    const key = detectFinal(X, ws);
    if (!key) {
        out.problems.push('첫 시트 머리글이 직진배송·에이블리 도착보장 출고요청 양식과 다릅니다 — 초안의 열을 늘리거나 순서를 바꾸지 말아 주세요.');
        return out;
    }
    out.key = key;
    const spec = TEMPLATE_SPEC[key], C = FINAL_COLS[key];
    const ncol = spec.heads.length;
    const range = ws['!ref'] ? X.utils.decode_range(ws['!ref']) : { e: { r: 0, c: 0 } };
    const lastRow = range.e.r + 1, lastCol = range.e.c + 1;
    const bad = (r, msg) => out.problems.push(`${r}째 줄: ${msg}`);

    // 머리글 열 밖에 값(서식만 있는 빈 칸은 괜찮음)
    for (let r = 1; r <= lastRow; r++) {
        for (let c = ncol + 1; c <= lastCol; c++) {
            if (!isBlank(cellAt(X, ws, r, c))) { bad(r, `양식에 없는 열(${X.utils.encode_col(c - 1)}열)에 값이 있습니다 — 확정본에는 양식 ${ncol}열만 들어갑니다.`); break; }
        }
    }
    if (lastRow > FINAL_MAX_ROWS + spec.headRows) out.problems.push(`줄이 ${FINAL_MAX_ROWS.toLocaleString()}줄보다 많습니다 — 빈 줄 서식을 지우거나 파일을 나눠 주세요.`);

    const seen = new Map();
    const rowsMeta = ws['!rows'] || [];
    const head = (c) => normHead(spec.heads[c - 1]).replace(/\n/g, ' ');
    for (let r = spec.headRows + 1; r <= Math.min(lastRow, FINAL_MAX_ROWS + spec.headRows); r++) {
        const cells = Array.from({ length: ncol }, (_, j) => cellAt(X, ws, r, j + 1));
        if (cells.every(isBlank)) continue;
        const vals = new Array(ncol).fill(null);
        let rowBad = false;
        cells.forEach((cell, j) => {
            const c = j + 1;
            if (isBlank(cell)) return;
            if (cell.t === 'e') { bad(r, `'${head(c)}' 칸이 오류 값(${cell.w || '#오류'})입니다.`); rowBad = true; return; }
            if (cell.f && cell.v === undefined) { bad(r, `'${head(c)}' 칸 수식에 저장된 값이 없습니다 — 엑셀에서 열어 저장한 뒤 다시 넣어 주세요.`); rowBad = true; return; }
            let v = cell.v;
            if (cell.t === 'n' && cell.z && X.SSF.is_date(cell.z)) {
                bad(r, `'${head(c)}' 칸이 날짜로 바뀌었습니다 — 엑셀이 바꾼 값일 수 있어 원래 글자로 고쳐 주세요.`); rowBad = true; return;
            }
            if (C.ids.includes(c) || c === C.code) {
                if (typeof v === 'number') {
                    if (!Number.isSafeInteger(v) || v < 0 || String(v).length > 15) {
                        bad(r, `'${head(c)}' 칸 번호가 엑셀에서 숫자로 바뀌어 틀어졌을 수 있습니다 — 그 칸을 텍스트로 고쳐 다시 입력해 주세요.`); rowBad = true; return;
                    }
                    v = String(v);
                    // 서식으로 앞자리 0을 보이게 둔 칸(0000000 등) — 보이는 글자가 '0…+값' 이면 그 글자를, 다른 모양이면 멈춘다(리뷰 2026-12-18)
                    // General 서식은 큰 수를 지수(8.8E+12)로 보여 주므로 비교하지 않는다 — 사람이 정한 서식일 때만
                    const z = String(cell.z || 'General');
                    let w = '';
                    if (z !== 'General') { try { w = String(X.SSF.format(z, cell.v)).trim(); } catch (_) { w = ''; } }   // 읽기는 cellText:false — 서식 글자를 직접 만든다
                    if (w && w !== v) {
                        if (/^0+\d*$/.test(w) && w.replace(/^0+/, '') === v.replace(/^0+/, '')) v = w;
                        else { bad(r, `'${head(c)}' 칸 번호가 서식 때문에 보이는 값(${w})과 저장된 값이 다릅니다 — 그 칸을 텍스트로 고쳐 다시 입력해 주세요.`); rowBad = true; return; }
                    }
                } else if (typeof v === 'string') v = v.trim();
            }
            if (typeof v === 'string' && ILLEGAL.test(v)) { bad(r, `'${head(c)}' 칸에 엑셀에 쓸 수 없는 글자(제어 문자 등)가 있습니다.`); rowBad = true; return; }
            vals[j] = v;
        });
        if (rowBad) continue;
        const code = vals[C.code - 1];
        if (code === null || code === '') { bad(r, '상품코드가 비었습니다(합계 줄이면 지워 주세요).'); continue; }
        let q = vals[C.qty - 1];
        if (typeof q === 'string' && /^\d+$/.test(q.trim())) q = Number(q.trim());
        if (typeof q !== 'number' || !Number.isInteger(q) || q <= 0) { bad(r, `수량이 1 이상의 정수가 아닙니다(${q === null ? '빈칸' : '값 확인'}).`); continue; }
        vals[C.qty - 1] = q;
        const sku = vals[C.sku - 1];
        if (sku === null || sku === '') {
            if (key === 'ably') { bad(r, 'SKU번호가 비었습니다 — 에이블리 2단계가 SKU번호로 묶습니다.'); continue; }
            out.skuBlank++;
        }
        if (C.remark) vals[C.remark - 1] = stripDraftRemark(vals[C.remark - 1]);
        if (rowsMeta[r - 1] && rowsMeta[r - 1].hidden) out.hidden++;
        seen.set(code, (seen.get(code) || 0) + 1);
        out.lines.push(vals);
        out.qty += q;
    }
    out.count = out.lines.length;
    out.dups = [...seen.values()].filter(n => n > 1).length;
    if (!out.count && !out.problems.length) out.problems.push('담을 줄이 없습니다.');
    if (out.dups) out.notes.push(`같은 상품코드가 두 번 이상 나오는 상품 ${out.dups}개 — 그대로 담습니다`);
    if (out.hidden) out.notes.push(`숨긴 줄 ${out.hidden}개도 담습니다`);
    if (out.skuBlank) out.notes.push(`SKU번호가 빈 줄 ${out.skuBlank}개 — 그대로 담습니다(2단계에서 확인)`);
    if (!fromName) out.notes.push(`파일 이름에 (MMDD) 가 없어 오늘 날짜(${mmdd})로 만듭니다`);
    return out;
}

/** 확정본 바이트 — 초안 첫 시트와 같은 양식 채우기, 뒤 시트·셀 메모 없음 */
export async function finalBytes({ X, JSZip, key, template, lines, mmdd }) {
    const name = finalName(key, mmdd);
    const r = { lines, memos: [], memoRows: [], outRows: [], criteria: [], fileHead: name.replace(/\.xlsx$/, '') };
    const f = await draftBytes({ X, JSZip, key, template, r, cellNotes: false, backSheets: false });
    return { bytes: f.bytes, fileName: name };
}
