import type { ImageGenerationSettings, ImageProvider } from "./settings-types";
import { loadImageGenerationSettings } from "./settings-storage";
import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { storeMediaBlob } from "./media-cache-storage";
import { throwIfAborted } from "./abort-utils";
import {
  ANIMATED_GIF_FRAME_COUNT,
  ANIMATED_GIF_FRAME_DURATION_MS,
  GIF_EDIT_PLACEHOLDER_PNG,
  sniffImageMimeFromBase64,
} from "./image-animated";
import JSZip from "jszip";

export type ImageGenerationResult = {
  mediaRef: string;
  dataUrl: string;
  blob: Blob;
  mimeType: string;
  prompt: string;
  usedReferenceImage: boolean;
  /** 本次实际送进去的参考图张数（角色锁脸图 + 参与者锁脸图，去重后） */
  usedReferenceImages?: number;
  revisedPrompt?: string;
};

type ExtractedImage =
  | { kind: "b64"; b64: string; mimeType?: string; revisedPrompt?: string }
  | { kind: "url"; url: string; revisedPrompt?: string };

type ImageGenerationApiResponse = {
  b64: string;
  mimeType?: string;
  revisedPrompt?: string;
};

const IMAGE_MODEL_HINTS = [
  "image",
  "img",
  "dall",
  "flux",
  "stable",
  "sd",
  "midjourney",
  "mj",
  "ideogram",
  "imagen",
  "qwen-image",
  "kolors",
  "wan",
  "nai",
  "diffusion",
];

function mergePrompt(description: string, extraPrompt: string): string {
  const main = description.trim();
  const extra = extraPrompt.trim();
  return extra ? `${main}\n\n${extra}` : main;
}

function base64ToBlob(b64: string, mimeType: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType });
}

function dataUrlMimeType(dataUrl: string): string {
  const match = /^data:([^;]+);base64,/.exec(dataUrl);
  return match?.[1]?.toLowerCase() || "";
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  return { blob: base64ToBlob(match[2], match[1] || "image/png"), mimeType: match[1] || "image/png" };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(blob);
  });
}

function loadDataUrlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("参考图解码失败"));
    image.src = dataUrl;
  });
}

export async function normalizeReferenceImageForEdit(
  dataUrl: string,
  crop?: { x: number; y: number; size: number },
): Promise<string> {
  if (!crop && dataUrlMimeType(dataUrl) === "image/png") return dataUrl;
  if (typeof document === "undefined") return dataUrl;

  try {
    const image = await loadDataUrlImage(dataUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return dataUrl;

    const canvas = document.createElement("canvas");
    // 有裁脸选区时，仅裁出该正方形区域作为锁脸参考，减少张冠李戴
    const normalizedSize = crop ? Math.max(0.18, Math.min(1, crop.size)) : 1;
    const sourceSize = Math.max(1, Math.round(Math.min(width, height) * normalizedSize));
    const sourceX = crop
      ? Math.round(Math.max(0, Math.min(width - sourceSize, crop.x * width)))
      : 0;
    const sourceY = crop
      ? Math.round(Math.max(0, Math.min(height - sourceSize, crop.y * height)))
      : 0;
    canvas.width = crop ? sourceSize : width;
    canvas.height = crop ? sourceSize : height;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    if (crop) {
      context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, sourceSize, sourceSize);
    } else {
      context.drawImage(image, 0, 0, width, height);
    }
    return canvas.toDataURL("image/png");
  } catch {
    return dataUrl;
  }
}

/**
 * 把参考图压缩到适合走 Vercel 中转的大小（避免请求体超 4.5MB 触发 413）。
 * - 最长边 768px（gpt-image-1 内部对参考图就只取 ~1024px）
 * - JPEG 0.82 质量（人脸主观差异肉眼基本不可见）
 * - 原图 < 220KB 跳过压缩（已经够小，再压只会丢细节）
 * - 任何失败/非浏览器环境都回退到原图，绝不阻断生图
 */
async function compressReferenceImageForUpload(
  dataUrl: string,
  maxDim = 1024,
  quality = 0.85,
): Promise<string> {
  if (typeof document === "undefined") return dataUrl;
  // 已经够小 → 不压（避免无谓画质损失）
  if (dataUrl.length <= 220 * 1024) return dataUrl;
  try {
    const image = await loadDataUrlImage(dataUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return dataUrl;
    // 不放大：小图保持原样
    const longest = Math.max(width, height);
    const scale = longest > maxDim ? maxDim / longest : 1;
    const targetW = Math.round(width * scale);
    const targetH = Math.round(height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, targetW, targetH);
    // 强制 JPEG 输出，体积比 PNG 小 70%+（人脸参考图不需要透明）
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return dataUrl;
  }
}

function imageExtension(mimeType: string): string {
  const subtype = mimeType.split("/")[1] || "png";
  return subtype.replace("jpeg", "jpg");
}

/**
 * NovelAI V4.5 Character Reference 对参考图有硬性尺寸要求：
 * 只接受 1024x1536 / 1536x1024 / 1472x1472，多余区域用黑边补齐。
 * 旧流程把图压到最长边 768 直接发过去——尺寸不合规 + 脸部细节被磨掉，锁脸自然锁不住。
 * 这里等比缩放到目标框内、居中、黑底补齐。
 */
async function padReferenceImageForNai(dataUrl: string): Promise<string> {
  if (typeof document === "undefined") return dataUrl;
  try {
    const image = await loadDataUrlImage(dataUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return dataUrl;
    const ratio = width / height;
    const [targetW, targetH] = ratio > 1.2
      ? [1536, 1024]
      : ratio < 0.83
        ? [1024, 1536]
        : [1472, 1472];
    const scale = Math.min(targetW / width, targetH / height);
    const drawW = Math.max(1, Math.round(width * scale));
    const drawH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.fillStyle = "#000";
    context.fillRect(0, 0, targetW, targetH);
    context.drawImage(image, Math.round((targetW - drawW) / 2), Math.round((targetH - drawH) / 2), drawW, drawH);
    let out = canvas.toDataURL("image/jpeg", 0.88);
    // 单张超过 ~600KB 就降质重编，防止 4 张累加撞 Vercel 4.5MB 请求体上限
    if (out.length > 600 * 1024) out = canvas.toDataURL("image/jpeg", 0.7);
    return out;
  } catch {
    return dataUrl;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/images\/(?:generations|edits)$/i, "")
    .replace(/\/images$/i, "");
}

function buildImageUrl(baseUrl: string, mode: "generations" | "edits"): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (/\/images\/(?:generations|edits)$/i.test(trimmed)) {
    return trimmed.replace(/\/images\/(?:generations|edits)$/i, `/images/${mode}`);
  }
  if (/\/images$/i.test(trimmed)) return `${trimmed}/${mode}`;
  return `${normalizeBaseUrl(trimmed)}/images/${mode}`;
}

function cleanBase64(value: string): { b64: string; mimeType?: string } {
  const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(value.trim());
  if (match) return { mimeType: match[1], b64: match[2] };
  return { b64: value.trim() };
}

function extractFromObject(data: unknown): ExtractedImage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const revisedPrompt = typeof record.revised_prompt === "string" ? record.revised_prompt : undefined;

  for (const key of ["b64_json", "base64", "b64", "image", "result"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      if (/^https?:\/\//i.test(value.trim())) return { kind: "url", url: value.trim(), revisedPrompt };
      const cleaned = cleanBase64(value);
      return { kind: "b64", ...cleaned, revisedPrompt };
    }
  }

  for (const key of ["url", "image_url"]) {
    const value = record[key];
    if (typeof value === "string" && /^https?:\/\//i.test(value.trim())) {
      return { kind: "url", url: value.trim(), revisedPrompt };
    }
    if (value && typeof value === "object") {
      const nested = (value as Record<string, unknown>).url;
      if (typeof nested === "string" && /^https?:\/\//i.test(nested.trim())) {
        return { kind: "url", url: nested.trim(), revisedPrompt };
      }
    }
  }

  for (const key of ["data", "images", "output", "content"]) {
    const value = record[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && item.trim()) {
          if (/^https?:\/\//i.test(item.trim())) return { kind: "url", url: item.trim(), revisedPrompt };
          const cleaned = cleanBase64(item);
          return { kind: "b64", ...cleaned, revisedPrompt };
        }
        const nested = extractFromObject(item);
        if (nested) return { ...nested, revisedPrompt: nested.revisedPrompt || revisedPrompt };
      }
    }
  }

  return null;
}

async function fetchImageUrlAsBase64(url: string, signal?: AbortSignal): Promise<{ b64: string; mimeType: string }> {
  throwIfAborted(signal);
  const res = await fetch(url, { signal });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`图片 URL 下载失败 ${res.status}: ${text.slice(0, 160)}`);
  }
  const blob = await res.blob();
  const dataUrl = await blobToDataUrl(blob);
  const cleaned = cleanBase64(dataUrl);
  return { b64: cleaned.b64, mimeType: cleaned.mimeType || sniffImageMimeFromBase64(cleaned.b64) || blob.type || "image/png" };
}

async function parseImageGenerationResponse(res: Response, signal?: AbortSignal): Promise<ImageGenerationApiResponse> {
  throwIfAborted(signal);
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`生图 API 错误 ${res.status}: ${text.slice(0, 600)}`);
  }

  if (contentType.startsWith("image/")) {
    const blob = await res.blob();
    throwIfAborted(signal);
    const dataUrl = await blobToDataUrl(blob);
    const cleaned = cleanBase64(dataUrl);
    return { b64: cleaned.b64, mimeType: cleaned.mimeType || sniffImageMimeFromBase64(cleaned.b64) || contentType };
  }

  const json = await res.json();
  throwIfAborted(signal);
  const extracted = extractFromObject(json);
  if (!extracted) {
    throw new Error(`生图 API 返回中没有找到图片字段：${JSON.stringify(Object.keys(json || {})).slice(0, 200)}`);
  }

  if (extracted.kind === "url") {
    const downloaded = await fetchImageUrlAsBase64(extracted.url, signal);
    return { ...downloaded, revisedPrompt: extracted.revisedPrompt };
  }

  return {
    b64: extracted.b64,
    mimeType: extracted.mimeType || sniffImageMimeFromBase64(extracted.b64) || "image/png",
    revisedPrompt: extracted.revisedPrompt,
  };
}

export function filterLikelyImageModels(models: string[]): string[] {
  const filtered = models.filter(model => {
    const lower = model.toLowerCase();
    return IMAGE_MODEL_HINTS.some(hint => lower.includes(hint));
  });
  return filtered.length > 0 ? filtered : models;
}

function extractModelList(data: unknown): string[] {
  const results: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const normalized = value.replace(/^models\//, "").trim();
    if (normalized) results.push(normalized);
  };
  if (Array.isArray(data)) {
    data.forEach((item) => {
      if (typeof item === "string") push(item);
      else if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        push(row.id ?? row.name ?? row.model);
      }
    });
  } else if (data && typeof data === "object") {
    const row = data as Record<string, unknown>;
    for (const key of ["data", "models", "items"]) {
      const value = row[key];
      if (Array.isArray(value)) results.push(...extractModelList(value));
    }
    push(row.id ?? row.name ?? row.model);
  }
  return Array.from(new Set(results));
}

export async function fetchImageGenerationModels(settings: Pick<ImageGenerationSettings, "apiKey" | "baseUrl" | "requestMode">): Promise<string[]> {
  const apiKey = settings.apiKey?.trim();
  const baseUrl = settings.baseUrl?.trim();
  // 浏览器直连：用户显式选择「浏览器直连」时，从当前设备直接拉模型列表，
  // 绕过部署平台（海外 Vercel）连不上国内中转站的问题。失败再回落服务器。
  if (settings.requestMode === "direct" && apiKey && baseUrl) {
    try {
      const u = baseUrl.replace(/\/+$/, "");
      const modelsUrl = /\/models$/i.test(u) ? u : `${u}/models`;
      const res = await fetch(modelsUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const list = extractModelList(json);
        if (list.length) return list;
      }
    } catch {
      // 直连失败（CORS / 网络），回落服务器
    }
  }
  // 回落：Vercel 服务器中转获取模型列表（与生成一致）
  const res = await fetch("/api/image-generation/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
    }),
  });
  const data = await res.json().catch(() => ({})) as { models?: string[]; error?: string };
  if (!res.ok || data.error) {
    throw new Error(data.error || `模型列表请求失败 ${res.status}`);
  }
  return Array.isArray(data.models) ? data.models : [];
}

// ── NovelAI 专属逻辑 ──────────────────────────────────────────────

/** NAI 尺寸预设 → [width, height]（与 Miya 小手机一致） */
const NAI_SIZE_MAP: Record<string, [number, number]> = {
    "832x1216": [832, 1216],   // 2:3 竖图
    "1216x832": [1216, 832],   // 3:2 横图
    "1024x1024": [1024, 1024], // 正方形
    "1536x1024": [1536, 1024], // 3:2 横图（高清）
    "1024x1536": [1024, 1536], // 2:3 竖图（高清）
    "1472x1472": [1472, 1472], // 1:1 正方形（高清）
};

function parseNaiSize(sizeStr: string): [number, number] {
    return NAI_SIZE_MAP[sizeStr] || ([832, 1216] as [number, number]);
}

/**
 * 构建 NAI 最终提示词：
 * 模板: {positive_prefix}, {prompt}, {quality_suffix}
 * 支持 {prompt} 占位符替换为实际描述
 */
function buildNaiPrompt(description: string, nai: ImageGenerationSettings["novelai"]): string {
    const template = nai.promptTemplate || "{prompt}";
    return template
        .replace(/\{positive_prefix\}/gi, nai.positivePrefix)
        .replace(/\{quality_suffix\}/gi, nai.qualitySuffix)
        .replace(/\{prompt\}/gi, description);
}

/**
 * 调用 NovelAI /ai/generate-image 接口生图。
 * 浏览器直连官方 image.novelai.net（与棉花糖机 / Miya 小手机同款方案：内置官方链接、无需梯子、无需服务器中转）。
 * 请求体与参数严格参照 Miya 的实现；NAI 返回 ZIP 包（多图）或 JSON（单张 base64），两种形态都兼容。
 */
async function generateImageNovelAI(params: {
    settings: ImageGenerationSettings;
    prompt: string;
    signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
    const { settings, prompt, signal } = params;
    const nai = settings.novelai;
    throwIfAborted(signal);

    if (!nai.apiKey?.trim()) throw new Error("NovelAI API Key 未填写");

    // 空白 = 内置官方地址（同棉花糖机 / Miya：image.novelai.net，浏览器直连官网、无需梯子）
    const baseUrl = (nai.url?.trim() || "https://image.novelai.net").replace(/\/+$/, "");
    const apiUrl = /\/ai\/generate-image$/i.test(baseUrl) ? baseUrl : `${baseUrl}/ai/generate-image`;

    const [width, height] = parseNaiSize(nai.size);
    const finalPrompt = buildNaiPrompt(prompt, nai);

    // 种子：未填写则随机正整（NAI 接受随机种子；与 Miya 一致）
    const seed = (typeof nai.seed === "string" && nai.seed.trim())
        ? (parseInt(nai.seed, 10) || Math.floor(Math.random() * 999999999))
        : Math.floor(Math.random() * 999999999);

    // Miya 验证可用的 NAI v3 请求体
    const body = JSON.stringify({
        input: finalPrompt,
        model: nai.model || "nai-diffusion-4-5-full",
        action: "generate",
        parameters: {
            width,
            height,
            scale: typeof nai.cfgScale === "number" ? nai.cfgScale : 5,
            sampler: nai.sampler || "k_euler_ancestral",
            steps: typeof nai.steps === "number" ? Math.max(1, Math.min(50, nai.steps)) : 28,
            n_samples: 1,
            seed,
            negative_prompt: nai.negativePrompt || "",
            sm: !!nai.smea,
            sm_dyn: !!nai.smeaDyn,
            qualityToggle: true,
            ucPreset: typeof nai.ucPreset === "number" ? nai.ucPreset : 0,
        },
    });

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${nai.apiKey}`,
    };

    // 总超时 360s（NAI 生图可能较慢）
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
    const totalTimer = setTimeout(() => controller.abort(), 360_000);

    try {
        const res = await fetch(apiUrl, {
            method: "POST",
            headers,
            body,
            signal: controller.signal,
        });
        throwIfAborted(signal);

        if (!res.ok) {
            const errText = await res.text().catch(() => "");
            // 402 = 点数不足。绝大多数情况是"参数超出免费额度"，给出可操作的中文指引。
            if (res.status === 402) {
                const px = width * height;
                const reasons: string[] = [];
                if (px > 1024 * 1024) {
                    reasons.push(`• 当前尺寸 ${width}×${height}（${px.toLocaleString()} 像素）超过免费上限 1024×1024，请改选带「✅免费」的尺寸`);
                }
                const usedSteps = typeof nai.steps === "number" ? nai.steps : 28;
                if (usedSteps > 28) {
                    reasons.push(`• 当前步数 ${usedSteps} 超过免费上限 28，请把步数调回 28 或更低`);
                }
                if (!reasons.length) {
                    reasons.push("• 参数已在免费范围内，说明你的 NAI 账号不是 Opus 订阅（只有 Opus 才有小图无限免费生成），需要订阅 Opus 或充值 Anlas 点数");
                }
                throw new Error(
                    `NovelAI 提示点数不足（402）。免费生成的条件是：尺寸 ≤ 1024×1024 且步数 ≤ 28。\n${reasons.join("\n")}`
                );
            }
            if (res.status === 401) {
                throw new Error("NovelAI 鉴权失败（401）：API Key / Token 不正确，请到 NAI 官网重新复制。");
            }
            throw new Error(`NovelAI API 错误 ${res.status}: ${errText.slice(0, 600)}`);
        }

        const contentType = (res.headers.get("content-type") || "").toLowerCase();

        // 1) JSON 形态：直接返回 base64 的 image 字段
        if (contentType.includes("json")) {
            const json = await res.json() as Record<string, unknown>;
            const image = typeof json.image === "string" ? json.image : undefined;
            if (!image) throw new Error(`NovelAI 返回格式异常：${JSON.stringify(Object.keys(json)).slice(0, 200)}`);
            return { b64: image, mimeType: "image/png", revisedPrompt: finalPrompt };
        }

        // 2) ZIP / 二进制流形态（NAI v3 标准返回）：解压取第一张图
        const buf = await res.arrayBuffer();
        throwIfAborted(signal);
        if (contentType.includes("zip") || contentType.includes("octet-stream") || !contentType.includes("image/")) {
            const b64 = await extractFirstImageBase64FromZip(buf);
            return { b64, mimeType: "image/png", revisedPrompt: finalPrompt };
        }

        // 3) 直接就是图片字节
        const mime = contentType.startsWith("image/") ? contentType : "image/png";
        return { b64: arrayBufferToBase64(buf), mimeType: mime, revisedPrompt: finalPrompt };
    } catch (error) {
        if (controller.signal.aborted && !signal?.aborted) {
            throw new Error("NovelAI 生图超时（360 秒未返回）");
        }
        if (error instanceof TypeError) {
            throw new Error("NovelAI 连接失败：该地址可能未允许跨域请求，或网络不通（直连官网请确认网络可访问 image.novelai.net）。");
        }
        throw error;
    } finally {
        clearTimeout(totalTimer);
        if (signal) signal.removeEventListener("abort", onOuterAbort);
    }
}

/** ArrayBuffer → base64 字符串（浏览器环境） */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
    let binary = "";
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

/** 从 NAI 返回的 ZIP 包里解压出第一张图片，返回 base64 */
async function extractFirstImageBase64FromZip(buffer: ArrayBuffer): Promise<string> {
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files).filter(
        (n) => !zip.files[n].dir && /\.(png|jpe?g|webp)$/i.test(n),
    );
    if (!names.length) throw new Error("NovelAI 返回的 ZIP 中没有找到图片文件");
    const blob = await zip.files[names[0]].async("blob");
    const dataUrl = await blobToDataUrl(blob);
    const cleaned = cleanBase64(dataUrl);
    if (!cleaned.b64) throw new Error("NovelAI 解压后的图片数据为空");
    return cleaned.b64;
}

// ── Pollinations 生图（免费、免 Key，浏览器直连）────────────────────
// GET https://image.pollinations.ai/prompt/{prompt}?width=&height=&model=&seed=&nologo=&enhance=
async function generateImagePollinations(params: {
    settings: ImageGenerationSettings;
    prompt: string;
    signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
    const { settings, prompt, signal } = params;
    throwIfAborted(signal);
    const cfg = settings.pollinations;
    const width = typeof cfg.width === "number" ? cfg.width : 1024;
    const height = typeof cfg.height === "number" ? cfg.height : 1024;
    const model = cfg.model?.trim() || "flux";
    const encoded = encodeURIComponent(prompt.trim());
    const query = new URLSearchParams();
    query.set("width", String(width));
    query.set("height", String(height));
    query.set("model", model);
    query.set("nologo", cfg.nologo === false ? "false" : "true");
    query.set("enhance", cfg.enhance === false ? "false" : "true");
    if (cfg.seed?.trim()) query.set("seed", cfg.seed.trim());
    const url = `https://image.pollinations.ai/prompt/${encoded}?${query.toString()}`;

    const headers: Record<string, string> = {};
    if (cfg.apiKey?.trim()) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

    // 总超时 120s
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
    const totalTimer = setTimeout(() => controller.abort(), 120_000);
    try {
        const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
        throwIfAborted(signal);
        if (!res.ok) {
            const errText = await res.text().catch(() => "");
            throw new Error(`Pollinations API 错误 ${res.status}: ${errText.slice(0, 400)}`);
        }
        const blob = await res.blob();
        throwIfAborted(signal);
        const dataUrl = await blobToDataUrl(blob);
        const cleaned = cleanBase64(dataUrl);
        if (!cleaned.b64) throw new Error("Pollinations 返回的图片数据为空");
        return {
            b64: cleaned.b64,
            mimeType: cleaned.mimeType || blob.type || "image/jpeg",
            revisedPrompt: prompt,
        };
    } catch (error) {
        if (controller.signal.aborted && !signal?.aborted) {
            throw new Error("Pollinations 生图超时（120 秒未返回）");
        }
        if (error instanceof TypeError) {
            throw new Error("Pollinations 连接失败：请检查网络或代理设置。");
        }
        throw error;
    } finally {
        clearTimeout(totalTimer);
        if (signal) signal.removeEventListener("abort", onOuterAbort);
    }
}

// ── Google Imagen 生图（需 Key，经服务端转发，避免浏览器跨域/暴露密钥）──
async function generateGoogleImagenViaServer(params: {
    settings: ImageGenerationSettings;
    prompt: string;
    signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
    const { settings, prompt, signal } = params;
    throwIfAborted(signal);
    const gi = settings.googleImagen;
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
    const totalTimer = setTimeout(() => controller.abort(), 180_000);
    try {
        const res = await fetch("/api/image-generation", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                provider: "google-imagen",
                prompt,
                googleKey: gi.apiKey,
                googleModel: gi.model,
                googleWidth: gi.width,
                googleHeight: gi.height,
                googleNegativePrompt: gi.negativePrompt,
                googleAspectRatio: gi.aspectRatio,
                googlePersonGeneration: gi.personGeneration,
            }),
            signal: controller.signal,
        });
        throwIfAborted(signal);
        const data = await res.json() as { b64?: string; mimeType?: string; revisedPrompt?: string; error?: string };
        throwIfAborted(signal);
        if (!res.ok || data.error || !data.b64) {
            throw new Error(data.error || `Google Imagen 请求失败 ${res.status}`);
        }
        return { b64: data.b64, mimeType: data.mimeType, revisedPrompt: data.revisedPrompt };
    } catch (error) {
        if (controller.signal.aborted && !signal?.aborted) {
            throw new Error("Google Imagen 生图超时（180 秒未返回）");
        }
        throw error;
    } finally {
        clearTimeout(totalTimer);
        if (signal) signal.removeEventListener("abort", onOuterAbort);
    }
}

// ── 原有 OpenAI 兼容逻辑 ───────────────────────────────────────────
// 浏览器 → 本代理(带CORS、等待无时长限制) → 用户自己的生图API,
// 不再经过 Netlify 函数(其流式响应有 60s 硬上限,慢生图必死且中转站照样计费)。
// 留空 = 关闭,沿用 Netlify 心跳流式路由。自部署请配置自己的代理地址。
export const IMAGE_GEN_PROXY_URL = (process.env.NEXT_PUBLIC_IMAGE_GEN_PROXY_URL || "").trim().replace(/\/+$/, "");

async function generateImageDirect(params: {
  settings: ImageGenerationSettings;
  prompt: string;
  referenceImageDataUrl: string | null;
  /** v1.7.110：多张参考图（文字生图/合影走的都是这个通道）。旧实现只认单张
   *  referenceImageDataUrl，导致「浏览器直连 / 代理」模式下文字生图的参考图被整包丢掉，
   *  直接退化成纯文字 generations —— 表现就是「怎么改都锁不住脸」。
   *  角色发图那条链路恰好带 characterId，才会把图放进 referenceImageDataUrl，所以那边一直正常。 */
  referenceImages?: string[];
  /** v1.7.110：锁脸裁决（五官以参考图为准）。直连不经过我们的服务端路由，
   *  必须在这里自己拼进 prompt，否则「文字与参考图冲突时以参考图为准」同样丢失。 */
  participantAppearance?: string;
  /** 「发送动图」：固定走 /images/edits + 原生 GIF 参数 */
  animatedGif?: boolean;
  signal?: AbortSignal;
  /** 走通用代理:请求发往代理地址,真实上游放进 x-upstream-base-url 头 */
  proxyBaseUrl?: string;
}): Promise<ImageGenerationApiResponse> {
  const { settings, prompt, signal, proxyBaseUrl } = params;
  throwIfAborted(signal);
  // 参考图合集：优先多图（参与者/合影），否则退回单张角色锁脸图
  const refList = (params.referenceImages?.length
    ? params.referenceImages
    : (params.referenceImageDataUrl ? [params.referenceImageDataUrl] : [])
  ).filter((v): v is string => typeof v === "string" && v.startsWith("data:image/"));
  const hasReference = refList.length > 0;
  const animatedGif = params.animatedGif === true;
  const useEditsEndpoint = hasReference || animatedGif;
  const url = buildImageUrl(proxyBaseUrl || settings.baseUrl, useEditsEndpoint ? "edits" : "generations");
  const headers: Record<string, string> = { Authorization: `Bearer ${settings.apiKey}` };
  if (proxyBaseUrl) headers["x-upstream-base-url"] = normalizeBaseUrl(settings.baseUrl);
  let body: BodyInit;

  if (useEditsEndpoint) {
    const form = new FormData();
    form.set("model", settings.model);
    // 锁脸（面部一致性）必须保留：参考图的核心作用是锁定「面部特征与身份」。
    // 但同时禁止模型照搬参考图的背景/姿势/衣服，场景与构图由文字 prompt 主导，
    // 避免 gpt-image 在 edits 模式把参考图直接拼回输出（"关键词不读 + 两张参考图拼接"）。
    // v1.7.110：补上「冲突时以参考图为准」的裁决 + 参与者外观，与服务端路由的措辞对齐。
    const faceRule = refList.length > 1
      ? "LOCK and faithfully reproduce each person's exact facial features and identity from the provided reference images."
      : "LOCK and faithfully reproduce the person's exact facial features and identity from the provided reference image.";
    // v1.7.118：人物数量硬约束（与服务端路由对齐）。直连/代理走这条通道时不会重建结构化提示词，
    // 所以这里直接按「参考图张数 = 被锁脸人数」钉死：最终画面里只有这些被参考的人，不得多出任何人。
    const personConstraint = refList.length > 1
      ? ` The final image must contain ONLY these ${refList.length} referenced people and nobody else — do not add bystanders, duplicates, or any extra individuals.`
      : ` The final image must contain ONLY this single referenced person and nobody else — do not add any additional people, bystanders, or duplicates.`;
    const appearanceNote = params.participantAppearance?.trim() ? ` ${params.participantAppearance.trim()}` : "";
    // v1.7.171：明确禁止把参考图里的衣服/服装带进成图。gpt-image 的 edits 模式会把参考图当成
    // 「这个人的一部分」，衣服常被当成身份特征一起画进来；仅靠旧的 "Do NOT copy ... outfit" 压不住。
    // 注意只禁「衣服」，参考图的光影/色调/镜头感仍允许渗入（直连链路原本就走这一口径），不动在用功能。
    const refInstruction = `${faceRule} Where the text describes a person's face (face shape, eyes, nose, contours), the reference image WINS — do not redesign the face or identity. Where the text specifies a hairstyle or hair colour, follow the text; otherwise keep the reference image's hair.${appearanceNote}${personConstraint} Generate ONE brand-new image that strictly follows the description below. Do NOT copy the reference's background or pose. CRITICAL: never reproduce, imitate or carry over the clothes, garments or outfit worn in the reference image — ignore the reference's clothing entirely; what each person wears is decided ONLY by the text description. Description: `;
    form.set("prompt", refInstruction + prompt);
    if (settings.size && settings.size !== "auto") form.set("size", settings.size);
    if (settings.quality && settings.quality !== "auto") form.set("quality", settings.quality);
    if (animatedGif) {
      form.set("output_format", "gif");
      form.set("frame_count", String(ANIMATED_GIF_FRAME_COUNT));
      form.set("frame_duration_ms", String(ANIMATED_GIF_FRAME_DURATION_MS));
    }
    // gpt-image 系：身份保真钉死（与 /api/image-generation 路由同一策略，mini 不支持故跳过）
    if (/gpt-image/i.test((settings.model || "").trim()) && !/mini/i.test((settings.model || "").trim())) {
      form.set("input_fidelity", "high");
    }
    const uploadRefs = refList.length ? refList : (animatedGif ? [GIF_EDIT_PLACEHOLDER_PNG] : []);
    for (const ref of uploadRefs) {
      const converted = dataUrlToBlob(ref);
      if (!converted) continue;
      form.append("image", converted.blob, `reference.${imageExtension(converted.mimeType)}`);
    }
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      model: settings.model,
      prompt,
      ...(settings.size && settings.size !== "auto" ? { size: settings.size } : {}),
      ...(settings.quality && settings.quality !== "auto" ? { quality: settings.quality } : {}),
    });
  }

  // 总超时 360s,外部 signal 联动;防止上游悬挂导致界面永久转圈。
  // 部分中转的按次生图（如 gpt-image 系）单张实测 3~5 分钟,180s 会在完成前掐断(钱照扣图丢失)。
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
  const totalTimer = setTimeout(() => controller.abort(), 360_000);
  try {
    return await parseImageGenerationResponse(await fetch(url, { method: "POST", headers, body, signal: controller.signal }), signal);
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new Error(proxyBaseUrl ? "生图代理超时（360 秒未返回）" : "生图请求超时（360 秒未返回）");
    }
    if (error instanceof TypeError) {
      throw new Error(proxyBaseUrl ? "生图代理连接失败" : "浏览器直连失败：该 API 可能未允许跨域请求。");
    }
    throw error;
  } finally {
    clearTimeout(totalTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

// 「代理中转」模式:配置了通用代理(CF Worker)就只走它——用户选择什么模式就走什么链路,
// 不做隐藏回落(不再兜底到 Netlify 函数,那会消耗站点额度且有 60s 上限)。
// 常量未配置时保留旧的 Netlify 心跳流式路由(自部署无 Worker 的场景)。
//
// Netlify 心跳路由是站点额度的最大计算开销之一(每张图占用函数 30~120s),而不少
// 选了「服务端转发」的用户,其生图 API 其实允许跨域。因此走 Netlify 前先试一次
// 浏览器直连:直连因 CORS 失败(预检被拒,真实请求未发出,上游不会计费)才回落
// 到服务端,并按 baseUrl 记住失败结果,本次会话内不再重复探测。
const directCorsFailedBaseUrls = new Set<string>();

// v1.7.110：参数类型改为从 generateImageViaServer 派生。
// 旧实现手写了一份字段清单，**漏掉了 participantAppearance**（以及后续新增字段），
// TypeScript 因此无法在调用处提醒，导致「锁脸裁决（五官以参考图为准）」在 OAI 链路上被静默丢弃：
// 服务端 route.ts 里那段「始终注入 participantAppearance」于是永远拿到 undefined，等于空转。
async function generateImageViaServerOrProxy(
  params: Parameters<typeof generateImageViaServer>[0],
): Promise<ImageGenerationApiResponse> {
  const requestMode = params.settings.requestMode;
  // 显式浏览器直连：只走浏览器直连，不回落到海外部署平台服务器
  // （国内中转站 Vercel 够不到，回落只会拿到 "Failed to fetch"）。
  if (requestMode === "direct") {
    return generateImageDirect(params);
  }
  if (IMAGE_GEN_PROXY_URL) {
    try {
      return await generateImageDirect({ ...params, proxyBaseUrl: IMAGE_GEN_PROXY_URL });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("生图代理连接失败")) {
        throw new Error("生图代理连接失败:当前网络可能无法访问代理服务器(部分地区需开启代理),或稍后重试。");
      }
      throw error;
    }
  }
  // 显式服务端转发：不走浏览器直连探测，直接走部署平台服务器
  if (requestMode === "server") {
    return generateImageViaServer(params);
  }
  const baseUrlKey = normalizeBaseUrl(params.settings.baseUrl);
  if (!directCorsFailedBaseUrls.has(baseUrlKey)) {
    try {
      return await generateImageDirect(params);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 只有连接层失败(CORS/断网)才回落;API 自身的错误(密钥无效、余额不足等)
      // 说明直连是通的,换服务端转发也会得到同样错误,直接抛出避免重复计费。
      if (!message.includes("浏览器直连失败")) throw error;
      throwIfAborted(params.signal);
      directCorsFailedBaseUrls.add(baseUrlKey);
    }
  }
  return generateImageViaServer(params);
}

async function generateImageViaServer(params: {
  settings: ImageGenerationSettings;
  prompt: string;
  participantAppearance?: string;
  referenceImageDataUrl: string | null;
  participants?: Array<{ name: string; anchor?: string; action?: string }>;
  referenceImages?: string[];
  sceneBackground?: string;
  sceneLighting?: string;
  /** 「发送动图」：仅线上自拍/线下照片传 true */
  animatedGif?: boolean;
  signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
  const { settings, prompt, referenceImageDataUrl, signal } = params;
  throwIfAborted(signal);
  // 防"无限卡住":函数被平台中途击杀时流可能既不关闭也不报错。
  // 断流检测：服务端心跳每 3s 一个字节。
  // v1.7.170：阈值从 25s 提到 120s。25s 是「按理想链路」定的，实际在国内自部署通道上
  // 会被判成「服务器连接中断」——但探针实测（HTTP/1.1 与 HTTP/2 都测过）心跳每 3s 都到了，
  // 也就是说链路是通的，只是慢生图（多锁脸参考图的 edits、高画质 gpt-image 常见 60~120s）
  // 在上行/移动网络/浏览器层被压住时，25s 太容易误杀一整张已经付过费、正在生成的图。
  // 宁可等的久一点，也不要把「慢」当成「断」。
  const IDLE_ABORT_MS = 120_000;
  const TOTAL_TIMEOUT_MS = 360_000; // 与浏览器直连同档（注释见 generateImageDirect：实测 3~5 分钟）
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
  const startedAt = Date.now();
  const totalTimer = setTimeout(() => controller.abort(), TOTAL_TIMEOUT_MS);
  try {
    // x-stream-heartbeat:服务端以心跳流响应,真正的结果附在流末尾的 @@RESULT@@ 标记后。
    // 避免托管平台对缓冲响应的 10~26s 超时把慢生图(30~120s)掐成 504。
    const res = await fetch("/api/image-generation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stream-heartbeat": "1" },
      signal: controller.signal,
      body: JSON.stringify({
        // Provider 路由信息
        provider: settings.provider,
        // OpenAI 兼容字段
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        prompt,
        size: settings.size,
        quality: settings.quality,
        animatedGif: params.animatedGif === true,
        openaiStylePreset: settings.openaiStylePreset,
        referenceImageDataUrl: referenceImageDataUrl || undefined,
        // NovelAI 字段（provider=novelai 时服务端使用）
        novelaiUrl: settings.novelai.url,
        novelaiKey: settings.novelai.apiKey,
        novelaiModel: settings.novelai.model,
        novelaiSize: settings.novelai.size,
        novelaiPositivePrefix: settings.novelai.positivePrefix,
        novelaiQualitySuffix: settings.novelai.qualitySuffix,
        novelaiNegativePrompt: settings.novelai.negativePrompt,
        novelaiPromptTemplate: settings.novelai.promptTemplate,
        // NAI 高级参数
        novelaiSteps: settings.novelai.steps,
        novelaiCfgScale: settings.novelai.cfgScale,
        novelaiSampler: settings.novelai.sampler,
        novelaiNoiseSchedule: settings.novelai.noiseSchedule,
        novelaiSeed: settings.novelai.seed,
        novelaiStyleStrength: settings.novelai.styleStrength,
        // 新增字段
        novelaiUcPreset: settings.novelai.ucPreset,
        novelaiQualityTags: settings.novelai.qualityTags,
        novelaiSmea: settings.novelai.smea,
        novelaiSmeaDyn: settings.novelai.smeaDyn,
        novelaiEndpointMode: settings.novelai.endpointMode,
        novelaiNsfw: settings.novelai.nsfw === true,
        novelaiNsfwSuffix: settings.novelai.nsfwSuffix?.trim() || "",
        // 参与者外观（中文），服务端翻译后注入 NAI prompt，让「谁是谁」可控
        participantAppearance: params.participantAppearance || undefined,
        // v18：结构化参与者 + 锁脸参考图 + 场景
        participants: params.participants && params.participants.length ? params.participants : undefined,
        referenceImages: params.referenceImages && params.referenceImages.length ? params.referenceImages : undefined,
        sceneBackground: params.sceneBackground?.trim() || undefined,
        sceneLighting: params.sceneLighting?.trim() || undefined,
      }),
    });
    throwIfAborted(signal);

    type ServerImagePayload = { httpStatus?: number; b64?: string; mimeType?: string; revisedPrompt?: string; error?: string };
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    let data: ServerImagePayload;
    if (contentType.includes("text/plain")) {
      let text = "";
      // 收到第一个字节的时刻（= 服务端心跳真正到达），用于区分「一开始就断」和「生到一半断」。
      let firstByteAt: number | undefined;
      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          for (;;) {
            idleTimer = setTimeout(() => controller.abort(), IDLE_ABORT_MS);
            const { done, value } = await reader.read();
            clearTimeout(idleTimer);
            if (done) break;
            firstByteAt ??= Date.now();
            text += decoder.decode(value, { stream: true });
          }
          text += decoder.decode();
        } catch (err) {
          clearTimeout(idleTimer);
          if (controller.signal.aborted && !signal?.aborted) {
            const elapsed = Math.round((Date.now() - startedAt) / 1000);
            const idleSec = Math.round(IDLE_ABORT_MS / 1000);
            if (!firstByteAt) {
              throw new Error(
                `生图请求失败（服务器连接中断：${idleSec} 秒内没有任何数据返回）。若反复出现，请到「设置 → 生图」把请求模式改成「浏览器直连」再试。`,
              );
            }
            throw new Error(
              `生图请求失败（等了 ${elapsed} 秒仍未出图，已中断；慢生图可换「浏览器直连」模式重试）`,
            );
          }
          throw err;
        }
      } else {
        text = await res.text();
      }
      const marker = "@@RESULT@@";
      const idx = text.lastIndexOf(marker);
      if (idx < 0) throw new Error(`生图请求失败 ${res.status}（流式响应中断,未收到结果）`);
      try {
        data = JSON.parse(text.slice(idx + marker.length)) as ServerImagePayload;
      } catch {
        throw new Error("生图请求失败（流式结果解析出错）");
      }
      throwIfAborted(signal);
      if (data.error || !data.b64) {
        throw imageErrorToThrow(data.error || `生图请求失败 ${data.httpStatus ?? res.status}`);
      }
    } else {
      // 非流式回退(旧服务端等)
      data = await res.json().catch(() => ({})) as ServerImagePayload;
      throwIfAborted(signal);
      if (!res.ok || data.error || !data.b64) {
        throw imageErrorToThrow(data.error || `生图请求失败 ${res.status}`);
      }
    }
    return { b64: data.b64, mimeType: data.mimeType, revisedPrompt: data.revisedPrompt };
  } catch (error) {
    // v1.5.8：兜住 fetch("/api/image-generation") 网络层 TypeError("fetch failed")，
    // 翻译成中文 + 提示原因，避免 UI 裸显示 "fetch failed"。
    if (error instanceof TypeError) {
      throw new Error("生图中转连接失败：网络问题或服务暂不可达，请检查网络或稍后重试。");
    }
    throw error;
  } finally {
    clearTimeout(totalTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

// ── 全局单飞锁（按 provider 分桶）──
// 触发场景：
//   - NAI：普通账号同一时刻只允许 1 张生图，并发即触发 429 "Concurrent generation is locked"
//   - OAI：gpt-image-2 账户有并发上限（典型 5~10），超过即 429 "Concurrency limit exceeded"
// 用一个模块级串行队列，保证整个 app（同一标签页）任意时刻最多 1 个对应 provider 的生图在飞，
// 后续请求排队而非并发撞车。两个标签页各有一份模块状态，故跨标签仍需服务端兜底。
type SerializeProvider = "novelai" | "openai";
const providerGenChain: Record<SerializeProvider, Promise<unknown>> = {
  novelai: Promise.resolve(),
  openai: Promise.resolve(),
};
function serializeProvider<T>(provider: SerializeProvider, task: () => Promise<T>): Promise<T> {
  const run = providerGenChain[provider].catch(() => undefined).then(task);
  // 无论前一个成功或失败，都让它从链上脱离，避免 reject 传导到后续
  providerGenChain[provider] = run.then(() => undefined, () => undefined);
  return run;
}

// 把服务端透传的生图错误转成中文友好提示；按 provider 区分文案
// 注意：这是"重试耗尽后"给用户看的最终话术，所以只说结论，不说"正在重试"之类的进行态
function humanizeImageError(raw: string, provider?: string): string {
  if (/concurrent generation|429|concurrency limit exceeded/i.test(raw)) {
    if (provider === "openai") {
      return "OpenAI 账户并发已达上限（gpt-image-2 账户级并发约 5–10），多次自动等待仍未恢复。请稍后再试，或减少同时生成请求的次数。";
    }
    return "NovelAI 同一时间只能生成 1 张，请等当前这张完成后再试（约 10–30 秒）。";
  }
  return raw;
}

// 把服务端错误转成抛出的 Error；若为并发锁（含 NAI/OAI），加 CONCURRENT_LOCK 标记便于上层自动重试
function imageErrorToThrow(raw: string): never {
  if (/concurrent generation|429|concurrency limit exceeded/i.test(raw)) {
    throw new Error("CONCURRENT_LOCK:" + raw);
  }
  throw new Error(humanizeImageError(raw));
}

// 等待（可被外部 abort 中断），用于并发锁自动重试的间隔
export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// 并发锁自动重试：429（NAI/OAI）触发后等待锁释放再重试。
//   - NAI：本地串行锁 + 服务端 Concurrent generation is locked，~10-30s 释放
//   - OAI：账户并发上限 ~5-10，触发 Concurrency limit exceeded，约 22-60s 恢复
// 用户无需手动反复点；被 abort 则立即放弃。
type ImageTransport = (params: Parameters<typeof generateImageViaServer>[0]) => Promise<ImageGenerationApiResponse>;
async function generateImageViaServerWithRetry(
  params: Parameters<typeof generateImageViaServer>[0] & {
    onStage?: (text: string) => void;
    provider: SerializeProvider;
    /** 自定义传输函数（默认走 Vercel 中转）。OAI 路径可换成 proxy-or-server 中转。 */
    transport?: ImageTransport;
  },
): Promise<ImageGenerationApiResponse> {
  const { onStage, provider, transport, ...rest } = params;
  const effectiveTransport: ImageTransport = transport ?? generateImageViaServer;
  const MAX_ATTEMPTS = 4;
  // OAI 限流恢复窗口比 NAI 长；NAI 慢了反而让用户等更久
  const baseWaitMs = provider === "openai" ? 22_000 : 12_000;
  const waitLabel =
    provider === "openai"
      ? "OpenAI 账户并发已达上限，自动等待中（约 {} 秒）…"
      : "NovelAI 正在处理上一张，自动等待中（约 {} 秒）…";
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      onStage?.(attempt === 0 ? "正在生成图片…" : "正在重试生成图片…");
      return await effectiveTransport(rest);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isLock = /CONCURRENT_LOCK/.test(msg);
      if (isLock && attempt < MAX_ATTEMPTS - 1 && !params.signal?.aborted) {
        const waitMs = baseWaitMs + attempt * 8_000; // NAI: 12s→20s→28s; OAI: 22s→30s→38s
        const waitSec = Math.round(waitMs / 1000);
        console.warn("[IMG-SVC] 并发锁，自动等待后重试", { provider, attempt: attempt + 1, message: msg });
        onStage?.(waitLabel.replace("{}", String(waitSec)));
        await sleepWithAbort(waitMs, params.signal);
        continue;
      }
      if (isLock) {
        throw new Error(humanizeImageError(msg.replace(/^CONCURRENT_LOCK:/, ""), provider));
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function generateImageFromConfiguredApi(params: {
  description: string;
  characterId?: string;
  useReferenceImage?: boolean;
  settings?: ImageGenerationSettings;
  signal?: AbortSignal;
  /** 参与合影的角色/用户外观描述（中文），注入 prompt 让 NAI 区分「谁是谁」 */
  participantAppearance?: string;
  /** 结构化参与者（人物名+锚点+动作），用于「人物名(锚点) 动作」格式 */
  participants?: Array<{ name: string; anchor?: string; action?: string; hasReference?: boolean }>;
  /** 参与者头像 data URL，用于 NAI character_reference 锁脸 */
  referenceImages?: string[];
  /** 背景描述（中文） */
  sceneBackground?: string;
  /** 光源描述（中文） */
  sceneLighting?: string;
  /** 生图进行中的阶段回调（用于 UI 显示「正在生成 / 并发锁等待中」等，区分卡住还是正常等待） */
  onStage?: (text: string) => void;
  /** 「发送动图」：仅线上自拍/线下照片传 true，其余场景不传即静图 */
  animatedGif?: boolean;
}): Promise<ImageGenerationResult | null> {
  const settings = params.settings ?? loadImageGenerationSettings();

  const description = params.description.trim();

  // ── 提取角色锁脸图（提前到公共部分，NAI 和 OAI 都能用）──
  const reference = params.characterId ? settings.characterReferences?.[params.characterId] : undefined;
  const rawReferenceImageDataUrl = params.useReferenceImage && reference?.enabled !== false && reference?.assetId
    ? await getChatImageFromIndexedDB(reference.assetId)
    : null;
  throwIfAborted(params.signal);
  const referenceImageDataUrl = rawReferenceImageDataUrl
    ? await normalizeReferenceImageForEdit(rawReferenceImageDataUrl, reference?.faceCrop)
    : null;
  throwIfAborted(params.signal);
  // 同步压缩：OAI server 模式下这张也作为 base64 发到 Vercel 中转，
  // 单独一张也可能接近 4.5MB（高清头像 / 角色图常见），压一下兜底。
  const compressedReferenceImageDataUrl = referenceImageDataUrl
    ? await compressReferenceImageForUpload(referenceImageDataUrl)
    : null;

  /* ===== 合并：角色锁脸图排第一，再接参与者的脸，去重后截 4 张 =====
     每张先 compressReferenceImageForUpload → 避免多张高清图累加
     触发 Vercel 中转 4.5MB 请求体上限（413 Payload Too Large）。 */
  const mergedReferenceImages = await (async () => {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = async (v?: string | null) => {
      const s = typeof v === "string" ? v.trim() : "";
      if (!s.startsWith("data:image/") || seen.has(s)) return;
      const compressed = await compressReferenceImageForUpload(s);
      // 压缩后也可能命中已 seen（不同原图→同压缩结果），仍按 seen 去重
      if (seen.has(compressed)) return;
      seen.add(compressed);
      out.push(compressed);
    };
    await push(referenceImageDataUrl);                    // ① 角色自己的锁脸图优先
    for (const r of params.referenceImages ?? []) {
      await push(r);                                      // ② 再加用户等参与者（人脸优先）
    }
    return out.slice(0, 4);
  })();
  const usedReferenceImagesCount = mergedReferenceImages.length;
  // 朋友圈锁脸诊断：确认发帖人角色是否真的取到了自己的锁脸参考图
  console.log("[IMG-GEN] moments-lockface diag:", {
    characterId: params.characterId,
    useReferenceImage: params.useReferenceImage,
    hasCharRef: Boolean(reference?.assetId),
    mergedRefs: usedReferenceImagesCount,
    firstRefBytes: mergedReferenceImages[0]?.length ?? 0,
  });
  /* ============================================================== */

  // ── Provider 路由：NAI vs OpenAI 兼容 ──
  if (settings.provider === "novelai") {
    const nai = settings.novelai;
    // NAI 校验：只要求 Key，地址留空即内置官方
    // v1.7.134：与 OpenAI 分支一致，缺字段时明确报错，不再静默返回空。
    if (!description || !nai?.apiKey?.trim()) {
      console.warn("[IMG-SVC] NAI 配置不完整", { hasDescription: Boolean(description), hasKey: Boolean(nai?.apiKey?.trim()) });
      throw new Error(`生图配置不完整：缺少「${!description ? "画面描述" : "NovelAI API Key"}」。请到「设置 → 生图」补齐后再试。`);
    }

    throwIfAborted(params.signal);
    console.log("[IMG-SVC] NAI 开始请求服务端中转", { promptLen: description.length, model: nai.model });
    // v1.7.108：NAI 走官方 Director Reference 锁脸，参考图必须是 1024x1536 / 1536x1024 / 1472x1472
    // 且黑边补齐。这里用「未压缩的原图」重新 pad，避免 768px 压缩后的糊图拉低锁脸效果。
    const naiReferenceImages = await (async () => {
      const out: string[] = [];
      const seen = new Set<string>();
      const push = async (value?: string | null) => {
        const s = typeof value === "string" ? value.trim() : "";
        if (!s.startsWith("data:image/") || seen.has(s)) return;
        const padded = await padReferenceImageForNai(s);
        if (seen.has(padded)) return;
        seen.add(padded);
        out.push(padded);
      };
      await push(referenceImageDataUrl);              // ① 角色自己的锁脸图优先（裁脸后未压缩）
      for (const r of params.referenceImages ?? []) {
        await push(r);                                 // ② 参与者（用户等）的脸
      }
      return out.slice(0, 4);
    })();
    throwIfAborted(params.signal);
    // 走服务端中转：浏览器只连我们自己 Vercel 服务器（国内合法），
    // 由 Vercel 海外服务器调 image.novelai.net（正确域名），
    // 解决浏览器 CORS + 境外网络双重拦截。
    const data = await serializeProvider("novelai", () => generateImageViaServerWithRetry({
      settings,
      prompt: description,
      participantAppearance: params.participantAppearance,
      referenceImages: naiReferenceImages,
      participants: params.participants,
      sceneBackground: params.sceneBackground,
      sceneLighting: params.sceneLighting,
      referenceImageDataUrl: null,
      signal: params.signal,
      onStage: params.onStage,
      provider: "novelai",
    }));
    throwIfAborted(params.signal);
    const mimeType = data.mimeType || "image/png";
    const blob = base64ToBlob(data.b64, mimeType);
    throwIfAborted(params.signal);
    const mediaRef = await storeMediaBlob(blob, mimeType, "image");
    throwIfAborted(params.signal);
    return {
      mediaRef,
      dataUrl: `data:${mimeType};base64,${data.b64}`,
      blob,
      mimeType,
      prompt: description,
      usedReferenceImage: Boolean(referenceImageDataUrl),
      usedReferenceImages: usedReferenceImagesCount,
      revisedPrompt: data.revisedPrompt,
    };
  }

  // ── Pollinations（免费免 Key，浏览器直连）──
  if (settings.provider === "pollinations") {
    if (!description) return null;
    throwIfAborted(params.signal);
    const data = await generateImagePollinations({ settings, prompt: description, signal: params.signal });
    throwIfAborted(params.signal);
    const mimeType = data.mimeType || "image/jpeg";
    const blob = base64ToBlob(data.b64, mimeType);
    throwIfAborted(params.signal);
    const mediaRef = await storeMediaBlob(blob, mimeType, "image");
    throwIfAborted(params.signal);
    return {
        mediaRef,
        dataUrl: `data:${mimeType};base64,${data.b64}`,
        blob,
        mimeType,
        prompt: description,
        usedReferenceImage: false,
        revisedPrompt: data.revisedPrompt,
    };
  }

  // ── Google Imagen（需 Key，经服务端转发）──
  if (settings.provider === "google-imagen") {
    const gi = settings.googleImagen;
    if (!description || !gi?.apiKey?.trim()) {
      throw new Error(`生图配置不完整：缺少「${!description ? "画面描述" : "Google Imagen API Key"}」。请到「设置 → 生图」补齐后再试。`);
    }
    throwIfAborted(params.signal);
    const data = await generateGoogleImagenViaServer({ settings, prompt: description, signal: params.signal });
    throwIfAborted(params.signal);
    const mimeType = data.mimeType || "image/png";
    const blob = base64ToBlob(data.b64, mimeType);
    throwIfAborted(params.signal);
    const mediaRef = await storeMediaBlob(blob, mimeType, "image");
    throwIfAborted(params.signal);
    return {
        mediaRef,
        dataUrl: `data:${mimeType};base64,${data.b64}`,
        blob,
        mimeType,
        prompt: description,
        usedReferenceImage: false,
        revisedPrompt: data.revisedPrompt,
    };
  }

  // ── OpenAI 兼容（原有逻辑）──
  // v1.7.134：旧实现在这里静默 return null，外层只能报「生图返回为空，请重试」，
  // 用户根本不知道是哪个字段没填。改成明确抛错，一眼能看出缺什么。
  if (!description || !settings.apiKey?.trim() || !settings.baseUrl?.trim() || !settings.model?.trim()) {
    const missing = [
      !description ? "画面描述" : "",
      !settings.apiKey?.trim() ? "API Key" : "",
      !settings.baseUrl?.trim() ? "接口地址(Base URL)" : "",
      !settings.model?.trim() ? "模型名" : "",
    ].filter(Boolean).join("、");
    throw new Error(`生图配置不完整：缺少「${missing}」。请到「设置 → 生图」补齐后再试。`);
  }

  const prompt = mergePrompt(description, settings.extraPrompt);

  // 统一走 Vercel 服务器中转（与 NAI 分支一致）：浏览器只连国内 Vercel，
  // 由海外服务器调 api.openai.com，避免国内网络直连被墙（"不能跨境"）。
  // 仅当用户显式配置了通用代理(IMAGE_GEN_PROXY_URL)时走代理，否则走服务端路由。
  // v19：与 NAI 对等 —— 透传 participants/场景/锁脸参考图，让 OAI 也享结构化提示词+参考图锁脸。
  // v1.5.15：与 NAI 对等 —— 加并发锁 + 429 自动重试，OAI 账户并发超限会被自动消化
  const data = await serializeProvider("openai", () => generateImageViaServerWithRetry({
    settings,
    prompt,
    // v1.7.110：OAI 分支此前**漏传** participantAppearance，导致锁脸裁决
    //（「五官长相必须来自参考图，文字与之冲突时以参考图为准」）从来没送达服务端，
    // 模型只能按 participants 里的角色卡外观描述画脸 → 锁脸永远失败。
    participantAppearance: params.participantAppearance,
    animatedGif: params.animatedGif === true,
    referenceImageDataUrl: compressedReferenceImageDataUrl,
    referenceImages: mergedReferenceImages,
    participants: params.participants,
    sceneBackground: params.sceneBackground,
    sceneLighting: params.sceneLighting,
    signal: params.signal,
    onStage: params.onStage,
    provider: "openai",
    transport: generateImageViaServerOrProxy,
  }));

  throwIfAborted(params.signal);
  const mimeType = data.mimeType || "image/png";
  const blob = base64ToBlob(data.b64, mimeType);
  throwIfAborted(params.signal);
  const mediaRef = await storeMediaBlob(blob, mimeType, "image");
  throwIfAborted(params.signal);
  return {
    mediaRef,
    dataUrl: `data:${mimeType};base64,${data.b64}`,
    blob,
    mimeType,
    prompt,
    usedReferenceImage: Boolean(referenceImageDataUrl),
    usedReferenceImages: usedReferenceImagesCount,
    revisedPrompt: data.revisedPrompt,
  };
}

export function generatedImageFilename(description: string, mimeType = "image/png"): string {
  const safe = description
    .replace(/\s+/g, "-")
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]+/g, "")
    .slice(0, 28) || "generated-image";
  return `${safe}.${imageExtension(mimeType)}`;
}
