import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Dynatrace RUM agentless — bọc window.dtrum thành các hàm an toàn.
 * Script RUM được nạp trong <head> của trang (index.html), tạo ra window.dtrum.
 * Thiếu dtrum (script chưa tải / bị chặn) thì bỏ qua, có lỗi thì nuốt:
 * giám sát không được làm hỏng app.
 */

export type RumProps = {
    /** Action property kiểu String (size, mã lỗi, slug...) */
    s?: Record<string, string>;
    /** Action property kiểu Long (tiền, số lượng...) */
    n?: Record<string, number>;
};

/**
 * Tên mini app, gắn vào mọi custom action qua property `mini_app` để trên
 * Dynatrace lọc/so sánh được giữa các mini app.
 * Giá trị lấy bởi initDynatrace() từ cấu hình của từng miniapp; nếu app chưa
 * gọi init thì fallback về REACT_APP_NAME lúc build (giữ tương thích).
 */
// Lab dùng Vite nên đọc VITE_APP_NAME; bản của khách (CRA) là process.env.REACT_APP_NAME.
export const MINI_APP_NAME: string = import.meta.env.VITE_APP_NAME || 'miniapp-mvt';

let _miniAppName = '';
let isDynatraceInitialized = false;

/**
 * Khởi tạo wrapper Dynatrace với tên miniapp lấy từ cấu hình app.
 * Gọi MỘT lần, càng sớm càng tốt: trong index.tsx ngay sau khi set __ENV_CONFIG_GLOBAL__,
 * TRƯỚC render, để cả action tải trang đầu tiên cũng có mini_app.
 * Chuỗi ưu tiên: tham số truyền vào -> window.__ENV_CONFIG_GLOBAL__.name
 * -> REACT_APP_NAME (fallback, khớp MINI_APP_NAME cũ).
 * Trả về tên app đã resolve.
 */
export function initDynatrace(appName?: string): string {
    if (!isDynatraceInitialized) {
        isDynatraceInitialized = true;
        _miniAppName =
            appName ||
            (window as any).__ENV_CONFIG_GLOBAL__?.name ||
            import.meta.env.VITE_APP_NAME ||
            MINI_APP_NAME;
        // Gắn mini_app vào MỌI action từ đây trở đi: cả action Dynatrace tự bắt
        // (tải trang, gọi API, click) chứ không chỉ custom action của trackStep/rumAction.
        // (dtrum không có hàm addVisitProperties nên dòng cũ không làm gì.)
        try {
            (window as any).dtrum?.addEnterActionListener?.((actionId: number) => {
                try {
                    (window as any).dtrum.addActionProperties(actionId, null, null, { mini_app: getMiniAppName() });
                } catch { /* không làm hỏng app */ }
            });
        } catch { /* không làm hỏng app */ }
    }
    return _miniAppName;
}

export const getMiniAppName = (): string => _miniAppName || MINI_APP_NAME;

/**
 * Gắn action property `mini_app` vào custom action do app tự đặt tên
 * (mẫu của lab). Nhớ khai báo property `mini_app` (String) trên app
 * Dynatrace trước, nếu không giá trị bị bỏ qua âm thầm.
 */
export function trackStep(name: string, strings: Record<string, string> = {}, longs: Record<string, number> | null = null) {
    try {
        const d = (window as any).dtrum;
        if (!d) return; // không có Dynatrace → bỏ qua
        const id = d.enterAction(name, 'Custom'); // mở action, app tự đặt tên
        d.addActionProperties(id, longs, null, { mini_app: getMiniAppName(), ...strings }); // long, date, string
        d.leaveAction(id); // đóng và gửi
    } catch { /* không làm hỏng app */ }
}

export function rumEvent(name: string, props?: RumProps) {
    trackStep(name, props?.s, props?.n ?? null);
}
export async function rumAction<T>(
    name: string,
    task: (props: (p: RumProps) => void) => Promise<T>,
): Promise<T> {
    const d = (window as any).dtrum;
    // Không return sớm khi thiếu dtrum: phải luôn chạy task, nếu không API (vd đặt hàng) bị bỏ qua.
    const id = d?.enterAction(name, 'Custom'); // mở TRƯỚC khi gọi API
    try {
        return await task((p) => d?.addActionProperties(id, p.n, undefined, { mini_app: getMiniAppName(), ...p.s }));
    } finally {
        d?.leaveAction(id); // đóng SAU khi API xong, kể cả lỗi
    }
}

export const rumIdentify = (userId: string | number) =>{
    const d = (window as any).dtrum;
    if (!d) return;
    d?.identifyUser(String(userId));
}

/**
 * Web chạy React SPA: đa số màn hình KHÔNG đổi URL thật, chỉ đổi state
 * (`page`, `step`). Danh sách bước phễu FUNNEL_STEPS (URL thật + URL ảo của
 * SPA → tên bước) được khai báo ở file route của từng app và truyền vào đây.
 */
export type FunnelStep = [RegExp, string];

/**
 * Bắn bước phễu cho một URL (thật hoặc ảo trong SPA). Gọi cạnh
 * dataDogAddAction tại chỗ đổi màn trong SPA; danh sách steps do app khai báo.
 */
export function rumFunnelStep(strpName: string) {
    rumEvent(strpName);
}
export function rumFunnelSteps(url: string, steps: FunnelStep[] = []) {
    const step = steps.find(([re]) => re.test(url));
    if (step) rumEvent(step[1]);
}

/**
 * Mẫu A — theo dõi đổi route thật (/, /mua-sim/ket-qua…). Lồng trong <Router>
 * cạnh <RouteChangeTracker />; chạy đúng với cả HashRouter lẫn BrowserRouter.
 * Nhận FUNNEL_STEPS được khai báo ở file route của app qua prop `steps`.
 */
export function RumFunnelTracker({ steps = [] }: { steps?: FunnelStep[] }) {
    const { pathname } = useLocation();
    useEffect(() => {
        const step = steps.find(([re]) => re.test(pathname));
        if (!step) return;
        rumEvent(step[1]);
    }, [pathname, steps]);
    return null;
}
