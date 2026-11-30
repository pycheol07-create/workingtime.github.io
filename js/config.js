// === js/config.js ===
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, setDoc, getDoc, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { connectEmulatorsIfEnabled } from './firebase-emulator.js?v=071adc2867a0-c60c17d2';
import { MIBAL2_LIVE, MIBAL2_MENU_NAME, MIBAL2_OLD_MENU_NAME } from './lib/mibal2-mode.js?v=1dd1153363a5-6723d239';   // 신규 부족수량관리 단독 운영 때 기본 메뉴(지금 false)
import { TASK, taskNameOf } from './lib/task-ids.js?v=9c41e71742ef-83b1f46d';   // 업무 id 2단계 — 옛 '검수' 이전에 두 업무의 지금 이름
import { migrateDashboardTaskItems } from './lib/task-config-sync.js?v=970a6d3589ff-85dd0720';   // 옛 '처리량 → 위젯 연결' → 업무 수량 위젯(task-<id>), 메모리에서만

export const firebaseConfig = {
    apiKey: "AIzaSyBxmX7fEISWYs_JGktAZrFjdb8cb_ZcmSY",
    authDomain: "work-tool-e2943.firebaseapp.com",
    projectId: "work-tool-e2943",
    storageBucket: "work-tool-e2943.firebasestorage.app", 
    messagingSenderId: "133294945093",
    appId: "1:133294945093:web:cde90aab6716127512842c",
    measurementId: "G-ZZQLKB0057"
};

const APP_ID = 'team-work-logger-v2';
let db, auth;

// 🔒 급여·원가는 mainConfig 에 두지 않는다.
//    mainConfig 는 artifacts/** 아래라 규칙상 로그인한 직원 전원이 읽는다(출퇴근·업무보드에 필요).
//    Firestore 규칙은 OR 로 합쳐지므로, 같은 경로 안에서는 '관리자만 읽기' 를 덧붙여도 막히지 않는다.
//    그래서 경로 자체를 artifacts 밖(adminPrivate/settings)으로 옮기고, 그 경로는 관리자만 읽고 쓴다.
//    defaultPartTimerWage 는 일반 직원의 '알바 추가' 가 쓰므로 그대로 둔다.
export const PRIVATE_CONFIG_KEYS = ['memberWages', 'fixedMaterialCost', 'fixedShippingCost', 'fixedDirectDeliveryCost'];
const privateConfigRef = (dbToUse) => doc(dbToUse, 'adminPrivate', 'settings');

// 관리자만 부른다. 문서가 없으면 {} · **읽기에 실패하면 예외를 던진다.**
// ⚠️ '읽지 못함' 을 '없음({})' 으로 삼키면 안 된다. 관리자 화면이 급여를 0 으로 그리고,
//    그 상태로 '전체 저장' 을 누르면 전원 급여·원가가 0 으로 영구히 덮인다.
//    부르는 쪽이 실패를 알고 저장을 막아야 한다.
export const loadPrivateConfig = async (dbInstance) => {
    const dbToUse = dbInstance || db;
    if (!dbToUse) throw new Error("DB가 초기화되지 않았습니다.");
    const snap = await getDoc(privateConfigRef(dbToUse));
    return snap.exists() ? snap.data() : {};
};

// 불러온 관리자 전용 값을 설정 객체에 얹는다. 비어 있으면 아무것도 바꾸지 않는다
// (이전 기간에 mainConfig 에 남아 있던 값을 지우지 않기 위해서).
export const applyPrivateConfig = (config, privateData) => {
    if (!config || !privateData) return config;
    PRIVATE_CONFIG_KEYS.forEach(k => {
        if (privateData[k] === undefined) return;
        config[k] = (k === 'memberWages') ? { ...(config.memberWages || {}), ...privateData.memberWages } : privateData[k];
    });
    return config;
};

// 탭 공유 기록(persistentMultipleTabManager)은 localStorage 에 쓴다 — 큰 이력 캐시가 사이트 한도를 채우면 Firestore 가 멈춘다.
// js/china-stock-config.js freeLocalStorageForTabs 와 같은 일·같은 상한(history-data-manager.js HISTORY_CACHE_MAX_CHARS 와 같은 값).
const HISTORY_CACHE_MAX_CHARS = 2000000;
function freeLocalStorageForTabs() {
    try {
        const v = localStorage.getItem('historyDataCache');
        if (v && v.length > HISTORY_CACHE_MAX_CHARS) {
            localStorage.removeItem('historyDataCache');
            localStorage.removeItem('historyDataCacheTime');
            console.warn('[config] 큰 이력 캐시를 지웠습니다(저장공간 확보):', v.length);
        }
    } catch (e) { /* 저장소를 못 쓰면 Firestore 가 메모리 캐시로 넘어간다 */ }
}

// persistent: true 면 오프라인 사본(IndexedDB)을 쓴다 — 로케이션관리(js/location.js)만 켠다(2026-11-30, 다시 열 때 바뀐 문서만 받기).
//   옵션 없이 부르면 예전과 똑같다(메모리 캐시). 사본은 로그아웃 때 js/lib/local-caches.js 가 지운다.
export const initializeFirebase = ({ persistent = false } = {}) => {
    try {
        const app = initializeApp(firebaseConfig);
        if (persistent) {
            freeLocalStorageForTabs();
            try {
                db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
            } catch (e) {
                console.warn('Firestore 로컬 캐시 미적용(폴백):', e);
                db = getFirestore(app);
            }
        } else {
            db = getFirestore(app);
        }
        auth = getAuth(app);
        // 🧪 로컬에서 ?emu=1 로 열었을 때만 에뮬레이터로 돌린다(첫 읽기·쓰기보다 먼저 불러야 한다).
        //    운영(GitHub Pages)에서는 hostname 검사에 걸려 아무 일도 하지 않는다.
        connectEmulatorsIfEnabled(db, auth);
        console.log("Firebase initialized successfully.");
        return { app, db, auth };
    } catch (error) {
        console.error("Firebase 초기화 실패:", error);
        alert("Firebase 초기화에 실패했습니다. API 키를 확인하세요.");
        return {};
    }
};

export const loadAppConfig = async (dbInstance) => {
    const dbToUse = dbInstance || db;
    if (!dbToUse) throw new Error("DB가 초기화되지 않았습니다.");

    const configDocRef = doc(dbToUse, 'artifacts', APP_ID, 'config', 'mainConfig');

    try {
        const docSnap = await getDoc(configDocRef);
        if (docSnap.exists()) {
            const loadedData = docSnap.data();
            const defaultData = getDefaultConfig();

            const mergedConfig = { ...defaultData, ...loadedData };

            mergedConfig.teamGroups = loadedData.teamGroups || defaultData.teamGroups;
            mergedConfig.keyTasks = loadedData.keyTasks || defaultData.keyTasks;
            mergedConfig.dashboardItems = loadedData.dashboardItems || defaultData.dashboardItems;
            mergedConfig.dashboardQuantities = { ...defaultData.dashboardQuantities, ...(loadedData.dashboardQuantities || {}) };
            mergedConfig.dashboardCustomItems = { ...(loadedData.dashboardCustomItems || {}) };
            
            let loadedMenu = loadedData.dashboardMenu || defaultData.dashboardMenu;
            try {
                if (loadedMenu && Array.isArray(loadedMenu) && loadedMenu.length > 0) {
                    const firstCat = loadedMenu[0];
                    if ((firstCat.category === '메인 업무' || firstCat.category === '메인업무') && (!firstCat.items || firstCat.items.length <= 2)) {
                        loadedMenu = defaultData.dashboardMenu;
                    }
                }
            } catch(e) {
                loadedMenu = defaultData.dashboardMenu;
            }
            mergedConfig.dashboardMenu = loadedMenu;

            // 옛 '검수' → 샘플검수·전량검수 이전. 업무 이름을 정확히 '검수' 로 새로 만들면 불러올 때 둘로 나뉜다(여기·아래 업무 그룹 두 곳).
            // 예전에 있던 '교환반품' 강제 삽입(주요 업무·처리량·담당 그룹)은 없앴다(2026-10-30) — 지워도 다시 생겨 업무 관리에서 지울 수 없었다.
            // 업무 id 2단계(2026-10-30): 지금 '검수' 라는 업무가 있으면(taskIdNames) 옮기지 않고, 넣는 이름은 두 업무의 지금 이름.
            const loadedIdNames = (loadedData.taskIdNames && typeof loadedData.taskIdNames === 'object') ? loadedData.taskIdNames : {};
            const migrateInsp = !Object.values(loadedIdNames).includes('검수');
            const sampleName = taskNameOf(TASK.sample, loadedData);
            const fullName = taskNameOf(TASK.full, loadedData);
            let loadedQtyTasks = loadedData.quantityTaskTypes || defaultData.quantityTaskTypes;
            if (migrateInsp && loadedQtyTasks.includes('검수')) {
                loadedQtyTasks = loadedQtyTasks.filter(t => t !== '검수');
                if (!loadedQtyTasks.includes(sampleName)) loadedQtyTasks.push(sampleName);
                if (!loadedQtyTasks.includes(fullName)) loadedQtyTasks.push(fullName);
            }
            mergedConfig.quantityTaskTypes = loadedQtyTasks;

            mergedConfig.qualityCostTasks = loadedData.qualityCostTasks || defaultData.qualityCostTasks;
            mergedConfig.systemAccounts = loadedData.systemAccounts || defaultData.systemAccounts;
            mergedConfig.standardDailyWorkHours = { ...defaultData.standardDailyWorkHours, ...(loadedData.standardDailyWorkHours || {}) };

            if (Array.isArray(loadedData.taskGroups)) {
                mergedConfig.taskGroups = loadedData.taskGroups.map(group => {
                    if (migrateInsp && group.tasks && group.tasks.includes('검수')) {
                        group.tasks = group.tasks.filter(t => t !== '검수');
                        if (!group.tasks.includes(sampleName)) group.tasks.push(sampleName);
                        if (!group.tasks.includes(fullName)) group.tasks.push(fullName);
                    }
                    return group;
                });
            } else if (typeof loadedData.taskGroups === 'object' && loadedData.taskGroups !== null && !Array.isArray(loadedData.taskGroups)) {
                mergedConfig.taskGroups = Object.entries(loadedData.taskGroups).map(([groupName, tasks]) => {
                    let parsedTasks = Array.isArray(tasks) ? tasks : [];
                    if (migrateInsp && parsedTasks.includes('검수')) {
                        parsedTasks = parsedTasks.filter(t => t !== '검수');
                        if (!parsedTasks.includes(sampleName)) parsedTasks.push(sampleName);
                        if (!parsedTasks.includes(fullName)) parsedTasks.push(fullName);
                    }
                    return { name: groupName, tasks: parsedTasks };
                });
            } else {
                mergedConfig.taskGroups = defaultData.taskGroups;
            }

            mergedConfig.memberWages = { ...defaultData.memberWages, ...(loadedData.memberWages || {}) };
            mergedConfig.memberEmails = { ...defaultData.memberEmails, ...(loadedData.memberEmails || {}) };
            mergedConfig.memberRoles = { ...defaultData.memberRoles, ...(loadedData.memberRoles || {}) };
            mergedConfig.memberMenuAccess = { ...defaultData.memberMenuAccess, ...(loadedData.memberMenuAccess || {}) };
            
            mergedConfig.quantityToDashboardMap = { ...defaultData.quantityToDashboardMap, ...(loadedData.quantityToDashboardMap || {}) };
            mergedConfig.simulationTaskLinks = { ...(loadedData.simulationTaskLinks || {}), ...defaultData.simulationTaskLinks };

            // 🚨 최악의 쓰기(Write) 폭탄 원인 제거 완료!
            // 기존에는 JSON.stringify 문자열 비교 때문에 키 순서만 달라도 접속할 때마다 무한히 DB를 덮어썼습니다.
            // 이제 로컬에서만 병합(Merge)해서 사용하므로 접속만으로는 절대 요금이 발생하지 않습니다.

            // 상단 수량 위젯을 업무 수량 위젯(task-<업무id>)으로 — 메모리에서만(관리자 '전체 저장' 때 기록, 업무 id 추가 1b)
            return migrateDashboardTaskItems(mergedConfig);
        } else {
            const defaultData = getDefaultConfig();
            await setDoc(configDocRef, defaultData);
            return defaultData;
        }
    } catch (e) {
        console.error("앱 설정 불러오기 실패:", e);
        return getDefaultConfig();
    }
};

/** opts.expectPermRev 를 주면 서버 permRev 가 그 값일 때만 쓴다(트랜잭션 — 다른 창이 먼저 저장했으면 code 'perm-rev-conflict' 예외).
 *  ⚠️ 급여·원가(adminPrivate)는 그 앞에 따로 쓰므로 이 검사에 묶이지 않는다 — 부르는 쪽이 먼저 permRev 를 확인한다(admin.js). */
export const saveAppConfig = async (dbInstance, configData, opts = {}) => {
    const dbToUse = dbInstance || db;
    if (!dbToUse) throw new Error("DB가 초기화되지 않았습니다.");
    const cleanedConfig = JSON.parse(JSON.stringify(configData));
    const configDocRef = doc(dbToUse, 'artifacts', APP_ID, 'config', 'mainConfig');

    // 급여·원가를 떼어 관리자 전용 문서에 먼저 쓴다.
    // ⚠️ 순서가 중요하다. mainConfig 는 통째로 덮어쓰므로(merge 아님) 여기서 뗀 값은 mainConfig 에서
    //    사라진다. 관리자 전용 문서 쓰기가 실패하면(규칙 미게시 등) 예외로 멈춰서 mainConfig 를
    //    건드리지 않는다 — 그래야 급여 값이 어디에도 없는 상태가 생기지 않는다.
    const privatePart = {};
    PRIVATE_CONFIG_KEYS.forEach(k => {
        if (cleanedConfig[k] !== undefined) { privatePart[k] = cleanedConfig[k]; delete cleanedConfig[k]; }
    });
    if (Object.keys(privatePart).length > 0) {
        // 관리자 화면 '전체 저장' 은 네 값을 모두 넘긴다 → 통째로 덮어쓴다(예전 mainConfig 와 같은 동작).
        // merge 로 쓰면 명단에서 뺀 직원의 급여가 저장소에 계속 남는다.
        // 일부만 넘어온 경우에만 merge 로 나머지를 보존한다.
        const isFull = PRIVATE_CONFIG_KEYS.every(k => privatePart[k] !== undefined);
        try {
            await setDoc(privateConfigRef(dbToUse), privatePart, isFull ? {} : { merge: true });
        } catch (e) {
            throw new Error('급여·원가 저장 실패(관리자 전용 저장소). 설정은 저장하지 않았습니다. ' +
                            'Firestore 규칙에 adminPrivate 가 게시됐는지 확인하세요. (' + ((e && e.code) || e) + ')');
        }
    }
    if (opts.expectPermRev === undefined) {
        await setDoc(configDocRef, cleanedConfig);
        return;
    }
    await runTransaction(dbToUse, async (tx) => {
        const snap = await tx.get(configDocRef);
        const rev = snap.exists() ? (Number((snap.data() || {}).permRev) || 0) : 0;
        if (rev !== opts.expectPermRev) {
            const err = new Error('다른 창에서 먼저 저장했습니다(permRev ' + rev + ' ≠ ' + opts.expectPermRev + ')');
            err.code = 'perm-rev-conflict';
            throw err;
        }
        tx.set(configDocRef, cleanedConfig);   // 통째 덮어쓰기(merge 아님) — 예전 저장과 같다
    });
};

export const loadLeaveSchedule = async (dbInstance) => {
    const dbToUse = dbInstance || db;
    if (!dbToUse) throw new Error("DB가 초기화되지 않았습니다.");
    const leaveDocRef = doc(dbToUse, 'artifacts', APP_ID, 'persistent_data', 'leaveSchedule');
    try {
        const docSnap = await getDoc(leaveDocRef);
        if (docSnap.exists()) {
            return docSnap.data() || { onLeaveMembers: [] };
        } else {
            const defaultLeaveData = { onLeaveMembers: [] };
            await setDoc(leaveDocRef, defaultLeaveData);
            return defaultLeaveData;
        }
    } catch (e) {
        console.error("근태 일정 불러오기 실패:", e);
        return { onLeaveMembers: [] };
    }
};

// 근태 일정(onLeaveMembers) 쓰기는 이 함수 하나로 한다.
//   예전엔 읽고-고치고-통째로 쓰기라 두 창이 동시에 저장하면 한쪽 근태가 사라졌다.
//   mutate(draft) 는 동기·순수여야 한다 — 충돌 시 트랜잭션이 여러 번 부른다(토스트·State 변경은 밖에서).
//   mutate 가 false 를 돌려주면 쓰지 않는다. 배열을 돌려주면 그것을, 아니면 고친 draft 를 쓴다.
//   돌려주는 값: { changed, list } — list 는 서버에 쓴(또는 읽은) 목록.
export const updateLeaveSchedule = async (dbInstance, mutate) => {
    const dbToUse = dbInstance || db;
    if (!dbToUse) throw new Error("DB가 초기화되지 않았습니다.");
    const leaveDocRef = doc(dbToUse, 'artifacts', APP_ID, 'persistent_data', 'leaveSchedule');
    return runTransaction(dbToUse, async (tx) => {
        const snap = await tx.get(leaveDocRef);
        const raw = snap.exists() ? snap.data().onLeaveMembers : null;
        const cur = Array.isArray(raw) ? raw : [];
        const draft = JSON.parse(JSON.stringify(cur));
        const out = mutate(draft);
        if (out === false) return { changed: false, list: cur };
        const next = JSON.parse(JSON.stringify(Array.isArray(out) ? out : draft));
        tx.set(leaveDocRef, { onLeaveMembers: next }, { merge: true });
        return { changed: true, list: next };
    });
};

function getDefaultConfig() {
    return {
        dashboardMenu: [
            {
                category: '메인업무',
                items: [
                    { name: '대시보드', link: 'index.html' },
                    { name: '오늘 처리량 입력', link: '#' },
                    { name: '데이터 관리', link: 'history.html' }
                ]
            },
            {
                category: '관리 및 조회',
                items: [
                    { name: '내 연차관리', link: '#' },
                    { name: '로케이션 관리', link: 'location.html' },
                    ...(MIBAL2_LIVE ? [{ name: MIBAL2_MENU_NAME, link: 'china-mibal2.html' }] : []),
                    ...(MIBAL2_LIVE ? [] : [{ name: MIBAL2_OLD_MENU_NAME, link: 'china-stock-goods.html' }]),
                    { name: '비품 관리', link: 'supplies.html' }
                ]
            },
            {
                category: '관리자 메뉴',
                items: [
                    { name: '설정·관리', link: 'admin.html' },
                    { name: '업무 마감', link: '#' }
                ]
            }
        ],
        // 보안(2026-10-14): 직원 실명 기본값 삭제 — 실제 명단은 관리자 페이지에서 저장한 mainConfig 를 쓴다.
        teamGroups: [
            { name: '관리', members: [] },
            { name: '공통파트', members: [] },
            { name: '담당파트', members: [] },
            { name: '제작파트', members: [] },
        ],
        systemAccounts: ['관리자', '시스템'],
        // 가용인원/총원 산정 시 제외할 ID 명단 (프로그램 전용 계정 등).
        // teamGroups 안에 있어도 인원 카운트에선 빼고, 멤버 선택 UI 등에는 그대로 노출.
        headcountExcludedMembers: [], // 예) ['공용계정'] — 운영 값은 mainConfig
        // 업무 예상(계획·정확도)에서 뺄 업무 — 관리자 개인 업무는 물량으로 예측할 대상이 아니다
        forecastExcludedTasks: ['관리자 개별업무'],
        // 업무 예상 보정 계획(2026-11-05) — 화면 계획·필요 인원·운영 계획·슬랙 알림에 보정을 건다. 관리자 > 기타 기본 설정에서 끈다(칸이 없으면 켬)
        // presence — 진행 여부 3단계 표시(2026-11-09). 끄면 표시만 사라지고 숫자는 그대로(칸이 없으면 켬)
        forecastCorrection: { on: true, presence: true },
        resignedMembers: {}, // { '이름': '퇴사일 YYYY-MM-DD' } — 퇴사 처리(비활성). 데이터·과거기록은 보존.
        resignedEmails: {}, // { '이메일(소문자)': '퇴사일' } — 관리자 저장 때 resignedMembers·memberEmails + 이전 값으로 만든다(규칙용)
        memberWages: {},
        memberEmails: {},
        memberRoles: {},
        memberMenuAccess: {},
        keyTasks: ['국내배송', '중국제작', '직진배송', '채우기', '개인담당업무', '상.하차', '교환반품'],
        dashboardItems: [
            'total-staff', 'leave-staff', 'active-staff', 'working-staff', 'idle-staff',
            'ongoing-tasks', 'total-work-time',
            'task-k_domestic', 'task-k_china', 'task-k_direct'   // 업무 수량 위젯(업무 id 추가 1b) — 제목·숫자는 그 업무
        ],
        dashboardQuantities: { 'domestic-invoice': 0, 'china-production': 0, 'direct-delivery': 0 },
        dashboardCustomItems: {},
        quantityToDashboardMap: {},
        taskGroups: [
            { name: '공통', tasks: ['국내배송', '중국제작', '직진배송', '티니', '택배포장', '해외배송', '재고조사', '앵글정리', '상품재작업', '직진배송 사전작업'] },
            { name: '담당', tasks: ['개인담당업무', '상.하차', '교환반품', '샘플검수', '전량검수', '아이롱', '오류'] },
            { name: '기타', tasks: ['채우기', '강성', '2층업무', '재고찾는시간', '매장근무'] }
        ],
        quantityTaskTypes: ['채우기', '국내배송', '직진배송', '중국제작', '티니', '택배포장', '해외배송', '상.하차', '교환반품', '샘플검수', '전량검수'],
        qualityCostTasks: ['오류', '상품재작업', '재고찾는시간'],
        defaultPartTimerWage: 10000,
        simulationTaskLinks: {
            '직진배송': '직진배송 사전작업' 
        },
        standardDailyWorkHours: {
             weekday: 8,
             weekend: 4
        }
    };
}