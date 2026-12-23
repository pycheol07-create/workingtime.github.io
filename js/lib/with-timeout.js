// === js/lib/with-timeout.js — 시간 한도가 있는 기다림 ===
/** p 가 ms 안에 안 끝나면 '… 시간 초과' 로 던진다(p 자체를 멈추지는 못한다) */
export const withTimeout = (p, ms, what) => {
    let t = null;
    return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} 시간 초과`)), ms); })])
        .finally(() => clearTimeout(t));
};
