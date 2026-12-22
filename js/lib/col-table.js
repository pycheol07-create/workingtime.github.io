// === js/lib/col-table.js — 표 머리글 정렬·값 필터 순수 함수(2026-12-22, js/lib/return-defect-stats.js 에서 뺌) ===
// 데이터 관리 '교환반품 이력'·'교환반품 입고 이력'이 같이 쓴다. 필터는 엑셀 방식(머리글 ▼ 값 체크 목록):
//   filters[k] = 없음(전체) | 문자열 배열(그 값만, 빈칸은 ''). js/table-filter.js matchesFilter 와 같은 뜻.
const str = (v) => (v == null ? '' : String(v));
/** 기본 비교 — 글자는 한글·숫자 자연순 */
export const textCmp = (a, b) => str(a).localeCompare(str(b), 'ko', { numeric: true });
/** 이 열에 필터가 걸려 있나(배열이면 걸림 — 빈 배열 = 아무것도 안 보임) */
export const filterOnCol = (filters, k) => Array.isArray(filters && filters[k]);
/** 머리글 누름 — 같은 열이면 오름 → 내림 → 없음, 다른 열이면 오름 */
export const nextSort = (sort, k) => (!sort || sort.k !== k ? { k, dir: 1 } : sort.dir === 1 ? { k, dir: -1 } : null);
/**
 * 열 정의로 pickValues·tableRows 만들기.
 *   cols = [{k, label}], cellOf(줄, k) = 화면에 보이는 값, cmpOf(k) = 비교 함수,
 *   visible(rows) = 셀 줄만, ordered(rows) = 보일 줄을 처음 차례로.
 */
export function makeColTable({ cols, cellOf, cmpOf = () => textCmp, visible = (r) => r, ordered = (r) => r }) {
    const keys = new Set(cols.map(c => c.k));
    const passes = (r, filters, skip) => cols.every(c => {
        if (c.k === skip) return true;
        const f = filters && filters[c.k];
        return !Array.isArray(f) || f.map(String).includes(String(cellOf(r, c.k)));
    });
    /** 필터 창 값 목록 — 다른 열 필터를 통과한 줄에 있는 값(엑셀과 같음), 날짜는 최근 먼저, 빈칸('')은 맨 끝 */
    function pickValues(rows, k, filters = {}) {
        if (!keys.has(k)) return [];
        const vals = [...new Set(visible(rows).filter(r => passes(r, filters, k)).map(r => cellOf(r, k)))];
        const blank = vals.some(v => str(v) === '');
        const out = vals.filter(v => str(v) !== '').sort(k === 'date' ? (a, b) => str(b).localeCompare(str(a)) : cmpOf(k)).map(String);
        return blank ? [...out, ''] : out;
    }
    /** 처음 차례에서 열 필터를 모두 맞는 줄만, sort = {k, dir: 1 | -1} 이면 그 열로(같은 값은 처음 차례 그대로) */
    function tableRows(rows, { filters = {}, sort = null } = {}) {
        let list = ordered(rows).filter(r => passes(r, filters, null));
        if (sort && keys.has(sort.k) && (sort.dir === 1 || sort.dir === -1)) {
            const cmp = cmpOf(sort.k);
            list = list.map((r, i) => [r, i]).sort((a, b) => {
                const x = cellOf(a[0], sort.k), y = cellOf(b[0], sort.k);
                const ea = str(x) === '', eb = str(y) === '';
                if (ea !== eb) return ea ? 1 : -1;   // 빈칸은 늘 맨 뒤
                return (cmp(x, y) * sort.dir) || (a[1] - b[1]);
            }).map(x => x[0]);
        }
        return list;
    }
    return { pickValues, tableRows };
}
