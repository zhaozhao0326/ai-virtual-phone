// 「发送动图」：gpt-image-2.6 原生 GIF 输出参数（单次请求返回完整 GIF，与静图同为 ×1 调用）。
// 目标效果：14 帧、每帧 150ms、循环播放（GIF 默认无限循环）。
export const ANIMATED_GIF_FRAME_COUNT = 14;
export const ANIMATED_GIF_FRAME_DURATION_MS = 150;

// /images/edits 要求至少带一张 image；没有锁脸参考图时用 1×1 透明 PNG 作格式占位，
// 避免动图请求退回 /images/generations（必须固定在 edits 一侧）。
export const GIF_EDIT_PLACEHOLDER_PNG =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

// 上游 b64_json 不带 data URL 前缀时不会返回 MIME，按文件头嗅探，
// 避免把 GIF 字节错标成 image/png（会导致存库、展示、下载全按静图处理）。
export function sniffImageMimeFromBase64(b64: string): string | undefined {
    const s = (b64 || "").trim();
    if (s.startsWith("R0lGOD")) return "image/gif";
    if (s.startsWith("iVBORw0KGgo")) return "image/png";
    if (s.startsWith("/9j/")) return "image/jpeg";
    if (s.startsWith("UklGR") && s.length > 40) {
        try {
            if (atob(s.slice(0, 32)).slice(8, 12) === "WEBP") return "image/webp";
        } catch {
            /* ignore */
        }
    }
    return undefined;
}
