import { NextRequest, NextResponse } from "next/server";
import { ProxyAgent, type Dispatcher } from "undici";
import JSZip from "jszip";
import {
  ANIMATED_GIF_FRAME_COUNT,
  ANIMATED_GIF_FRAME_DURATION_MS,
  GIF_EDIT_PLACEHOLDER_PNG,
  sniffImageMimeFromBase64,
} from "@/lib/image-animated";

export const maxDuration = 120;

export type ImageGenerationRequest = {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  prompt?: string;
  size?: string;
  quality?: string;
  /** 「发送动图」：仅线上自拍/线下照片传 true，强制走 /images/edits 并请求原生 GIF */
  animatedGif?: boolean;
  /** OpenAI 风格预设：none / tension / cinematic / portrait / neo_noir，仅 provider=openai 生效 */
  openaiStylePreset?: string;
  referenceImageDataUrl?: string;
  /** Provider 类型 */
  provider?: "openai" | "novelai" | "google-imagen";
  /** NovelAI 专属配置（provider=novelai 时使用） */
  novelaiUrl?: string;
  novelaiKey?: string;
  novelaiModel?: string;
  novelaiSize?: string;
  novelaiPositivePrefix?: string;
  novelaiQualitySuffix?: string;
  novelaiNegativePrompt?: string;
  novelaiPromptTemplate?: string;
  // ---- 新增高级参数 ----
  novelaiSteps?: number;
  novelaiCfgScale?: number;
  novelaiSampler?: string;
  novelaiNoiseSchedule?: string;
  novelaiSeed?: string | null;
  novelaiStyleStrength?: number;
  novelaiUcPreset?: number;
  novelaiQualityTags?: boolean;
  novelaiSmea?: boolean;
  novelaiSmeaDyn?: boolean;
  novelaiEndpointMode?: "stream" | "normal";
  /** NovelAI NSFW 模式：true 时向 NAI 发送 nsfw:true，允许生成成人内容 */
  novelaiNsfw?: boolean;
  /** NSFW 提示词后缀：仅在 nsfw 开启时追加到 NAI 提示词末尾（用户自行填写标签） */
  novelaiNsfwSuffix?: string;
  /** 参与者外观描述（中文），翻译后拼入 prompt，让 NAI 区分「谁是谁」 */
  participantAppearance?: string;
  /** 结构化参与者（中文）：人物名 + 锚点形容 + 动作，用于拼装「人物名(锚点) 动作」格式 */
  participants?: Array<{ name: string; anchor?: string; action?: string; hasReference?: boolean }>;
  /** 背景描述（中文），如「樱花公园」 */
  sceneBackground?: string;
  /** 光源描述（中文），如「逆光、暖色夕阳」 */
  sceneLighting?: string;
  /** 参与者头像（data URL，base64），用于 NAI character_reference 锁脸 */
  referenceImages?: string[];
  /** Google Imagen 专属配置（provider=google-imagen 时使用） */
  googleKey?: string;
  googleModel?: string;
  googleWidth?: number;
  googleHeight?: number;
  googleNegativePrompt?: string;
  googleAspectRatio?: string;
  googlePersonGeneration?: string;
};

type ExtractedImage =
  | { kind: "b64"; b64: string; mimeType?: string; revisedPrompt?: string }
  | { kind: "url"; url: string; revisedPrompt?: string };

function getProxyDispatcher(): Dispatcher | undefined {
  const proxyUrl = process.env.https_proxy || process.env.HTTPS_PROXY
    || process.env.http_proxy || process.env.HTTP_PROXY;
  return proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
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

function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  const mimeType = match[1] || "image/png";
  const buffer = Buffer.from(match[2], "base64");
  return { blob: new Blob([buffer], { type: mimeType }), mimeType };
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

async function externalFetch(url: string, init: RequestInit): Promise<Response> {
  const dispatcher = getProxyDispatcher();
  return dispatcher
    ? fetch(url, { ...init, dispatcher } as RequestInit & { dispatcher: Dispatcher })
    : fetch(url, init);
}

async function fetchImageUrl(url: string): Promise<{ b64: string; mimeType: string }> {
  const res = await externalFetch(url, { method: "GET" });
  if (!res.ok) {
    const err = await res.text().catch(() => "");
    throw new Error(`图片 URL 下载失败 ${res.status}: ${err.slice(0, 160)}`);
  }
  const mimeType = res.headers.get("content-type") || "image/png";
  const buffer = Buffer.from(await res.arrayBuffer());
  const b64 = buffer.toString("base64");
  return { b64, mimeType: sniffImageMimeFromBase64(b64) || mimeType };
}

// ── NovelAI 服务端生图 ──────────────────────────────────────────

const NAI_SIZE_MAP: Record<string, [number, number]> = {
    "832x1216": [832, 1216],
    "1216x832": [1216, 832],
    "1024x1024": [1024, 1024],
    "832x832": [832, 832],
    "1280x720": [1280, 720],
    "720x1280": [720, 1280],
};

function buildNaiPrompt(prompt: string, input: ImageGenerationRequest): string {
    const template = input.novelaiPromptTemplate || "{prompt}";
    // v20：「质量标签 (Quality Tags)」开关接通。旧实现无视该开关、恒定追加正向质量词，
    // 导致设置里拨它没有任何反应。关掉时不再追加（并清理模板里残留的逗号）。
    const qualitySuffix = input.novelaiQualityTags === false
        ? ""
        : (input.novelaiQualitySuffix || "best quality, very aesthetic, masterpiece");
    return template
        .replace(/\{positive_prefix\}/gi, input.novelaiPositivePrefix || "")
        .replace(/\{quality_suffix\}/gi, qualitySuffix)
        .replace(/\{prompt\}/gi, prompt)
        .replace(/\s*,(\s*,)+\s*/g, ", ")
        .replace(/^\s*[,\s]+/, "")
        .replace(/[,\s]+$/, "");
}

// ── v1.7.110：从 anchor（前端拼成「性别，外貌描述…」）里只取性别词 ──
// 有参考图的人，五官 / 发型 / 发色必须由参考图决定。若仍把角色卡的外观全量写进提示词，
// 文字会和参考图直接打架，模型（尤其 gpt-image 系）倾向于按文字重画一张脸 ——
// 这正是「锁脸失败、出来的是参考图那个风格而不是本人」的根因之一。
// 保留性别是必要的：它用于区分同画面多人的男女，且不会覆盖脸。
const GENDER_WORD_RE = /^(女生|男生|女性|男性|女人|男人|女孩|男孩|少女|少年|女|男|female|male|woman|man|girl|boy)$/i;
function pickGenderWord(anchor: string): string {
    const segs = anchor.split(/[，,、;；/|]+/).map((s) => s.trim()).filter(Boolean);
    return segs.find((s) => GENDER_WORD_RE.test(s)) || "";
}

// ── 结构化场景提示词拼装（v19：NAI 与 OpenAI 共用）──
// 顺序：背景 → 光源 → 各参与者(人物名(锚点形容) 动作) → 用户原文([照片:]内容)
// 这样无论哪个 provider，提示词都是「谁是谁 + 在哪 + 什么光 + 在做什么」的统一格式。
function buildStructuredChinesePrompt(input: ImageGenerationRequest): string {
    const parts: string[] = [];
    // 用户原文优先：这是画面主体，必须排在最前、作为主导指令，避免被场景/角色背景盖掉
    if (input.prompt?.trim()) parts.push(input.prompt.trim());
    // 参与者（谁在画面里），仅作身份锚定，不抢主体
    let participantCount = 0;
    if (input.participants?.length) {
        // {charN} 锚点是 NAI 专属语法，OAI/Google 不认，注入反而污染提示词 → 仅 NAI 注入。
        // 参与者与 referenceImages 同序（前端 specList 顺序 = refImages 顺序）。
        const isNai = input.provider === "novelai";
        const refList = (input.referenceImages || [])
            .filter((d) => typeof d === "string" && d.startsWith("data:"))
            .slice(0, 4);
        const refCount = refList.length;
        // v1.7.31 锁脸错位修复：participants 带有 hasReference 标记时，
        // {charN} 只分配给「有参考图的人」（按出现顺序紧凑编号 char1..charK），
        // 无参考图的人不占用锚点序号——避免中间缺图的人挤占索引、把后面的脸全部绑错。
        // 旧调用方（未带 hasReference，如自定义 App 直接传参）退回按索引对齐的旧行为。
        const knownRefs = input.participants.some((p) => p.hasReference !== undefined);
        let charCounter = 0;
        input.participants.forEach((p, idx) => {
            const name = (p.name || "").trim();
            const anchor = (p.anchor || "").trim();
            const action = (p.action || "").trim();
            if (!name && !anchor && !action) return;
            participantCount += 1;
            // hasRef 必须同时满足「标记有图」且「确实收到了图」，否则图丢了会连外貌描述一起丢
            const hasRef = (knownRefs ? p.hasReference === true : Boolean(refList[idx])) && refCount > 0;
            // 有参考图 → anchor 只留性别词（长相交给参考图）；没图 → 保留完整外观做文字兜底
            const anchorText = hasRef ? pickGenderWord(anchor) : anchor;
            let clause = (hasRef && isNai && charCounter < refList.length) ? `{char${++charCounter}} ${name || "某人"}` : (name || "某人");
            if (anchorText) clause += `（${anchorText}）`;
            if (action) clause += ` ${action}`;
            parts.push(clause);
        });
    }
    // v1.7.118：人物数量硬约束 —— 根治「选 1 人却出 2 人」「纯场景却冒出人物」两类漂移。
    // 「画面里有没有人」只看三处信号：显式 participants、参与者参考图、单角色锁脸图。
    // 角色发图 / 朋友圈走 characterId 锁脸（referenceImageDataUrl 非空），本就有人，绝不误加「不要人」。
    const hasPeopleInFrame =
        participantCount > 0 ||
        (input.referenceImages?.length ?? 0) > 0 ||
        Boolean(input.referenceImageDataUrl?.trim());
    if (hasPeopleInFrame) {
        if (participantCount > 0) {
            parts.push(
                `重要：画面里只能出现上述这 ${participantCount} 位人物，不要额外添加任何其他人物、旁观者或路人，也不要重复或复制已存在的人物`
            );
        }
    } else {
        // 真正无人（聊天生图全不选 + 无参考图）：强制纯场景，禁止模型凭空加人。
        parts.push("重要：画面中不要出现任何人物，只呈现纯粹的场景、环境或物体，不要凭空加入任何人");
    }
    // 场景/光线仅作“背景参考”，明确降级，避免盖过用户主体描述
    if (input.sceneBackground?.trim()) parts.push(`背景参考：${input.sceneBackground.trim()}`);
    if (input.sceneLighting?.trim()) parts.push(`光线参考：${input.sceneLighting.trim()}`);
    // 参与者外观 / 锁脸裁决指令（participantAppearance）必须始终注入：
    // 它携带「五官长相以参考图为准、文字描述与参考图冲突时以参考图为优先」的锁脸裁决。
    // 旧逻辑只在 participants 为空时才注入，而文字生图前端永远带 participants，导致这段裁决被静默丢弃，
    // 模型改按角色卡文字外观（如「棕色长发」）另画一张脸 → 表现成「脸锁不住 / 出来的是参考图风格而非本人」。
    if (input.participantAppearance?.trim()) {
        parts.push(input.participantAppearance.trim());
    }
    return parts.join("。");
}

// 检测是否含中日韩字符（中文提示词需要翻译给 NAI）
function containsCJK(text: string): boolean {
    return /[一-鿿぀-ヿ㐀-䶿豈-﫿ｦ-ﾟ]/.test(text);
}

// ── v20 分段翻译：英文 tag / 画师串 / 权重语法绝不经翻译 ──
// 旧实现把整段提示词（含用户粘贴的英文画师串）一次性丢给 Google 翻译，后果：
//   ① 画师名与 {tag}、(tag:1.2) 等权重语法被机翻毁掉 → 同一个画师串每次出的风格都不一样；
//   ② 锁脸锚点 {char1} 也可能被译坏 → character_reference 锁脸失效；
//   ③ 免费翻译接口非确定性，导致同一提示词时好时坏。
// 现在按分隔符切段，只翻「含中文」的片段，其余原样保留；片段内的 {} () [] 先占位保护、翻完还原。
function protectTagTokens(text: string): { masked: string; restore: (value: string) => string } {
    const kept: string[] = [];
    const masked = text.replace(/\{[^{}]*\}|\([^()]*\)|\[[^\[\]]*\]/g, (match) => {
        kept.push(match);
        return ` zxq${kept.length - 1}zxq `;
    });
    return {
        masked,
        restore: (value: string) => value.replace(/zxq\s*(\d+)\s*zxq/gi, (_m, index: string) => kept[Number(index)] ?? ""),
    };
}

function splitPromptSegments(text: string): string[] {
    return text
        .split(/[,，、;；|｜\r\n]+/)
        .map((segment) => segment.trim())
        .filter(Boolean);
}

async function translatePromptPreservingTags(text: string): Promise<string> {
    const segments = splitPromptSegments(text);
    if (!segments.length) return text;
    const out: string[] = [];
    for (const segment of segments) {
        // 纯英文 / danbooru tag / 画师串：一律原样保留，不送翻译
        if (!containsCJK(segment)) {
            out.push(segment);
            continue;
        }
        const guard = protectTagTokens(segment);
        const translated = await translateToEnglish(guard.masked);
        const restored = guard.restore(translated).replace(/\s{2,}/g, " ").trim();
        out.push(restored || segment);
    }
    return out.join(", ");
}

// ── 多源中文→英文翻译（NAI 不识别中文 tag）──
// 优先级：Google Translate 免费接口 → MyMemory → 保留原文
// 所有翻译失败都不阻断生图（返回原文让 NAI 尝试）
async function translateToEnglish(text: string): Promise<string> {
    // 源1：Google Translate 免费接口（非官方但广泛使用、速度快）
    try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gsl&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
        const res = await externalFetch(url, { 
            method: "GET",
            headers: { "User-Agent": "Mozilla/5.0" },
            signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
            const json = await res.json() as unknown;
            // Google 返回格式：[[["translated text","original text",...],...],...]
            if (Array.isArray(json) && Array.isArray(json[0])) {
                const translated = (json[0] as unknown[][])
                    .map((segment: unknown[]) => segment?.[0] as string)
                    .filter(Boolean)
                    .join("");
                if (translated && translated !== text) {
                    console.log("[TRANSLATE] google ok:", text.slice(0, 50), "→", translated.slice(0, 50));
                    return translated.trim();
                }
            }
        }
    } catch (err) {
        console.log("[TRANSLATE] google failed:", typeof err === "object" && err instanceof Error ? err.message : String(err));
    }

    // 源2：MyMemory 免费翻译（fallback）
    try {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=zh|en`;
        const res = await externalFetch(url, { 
            method: "GET", 
            signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
            const data = await res.json() as { responseData?: { translatedText?: string } };
            const t = data.responseData?.translatedText;
            if (t && t.trim() && t.trim() !== text) {
                console.log("[TRANSLATE] mymemory ok:", text.slice(0, 50), "→", t.trim().slice(0, 50));
                return t.trim();
            }
        }
    } catch (err) {
        console.log("[TRANSLATE] mymemory failed:", typeof err === "object" && err instanceof Error ? err.message : String(err));
    }

    // 全部失败，返回原文（不阻断）
    console.log("[TRANSLATE] all failed, keeping original:", text.slice(0, 50));
    return text;
}

// ── NAI V4.5 官方 Character Reference（Director Reference）请求结构 ──
// 五个数组长度必须一致；descriptions[i].caption.base_caption 用 "character"（只取人）
// 或 "character&style"（连画风一起取）。
type NaiDirectorReference = {
    images: string[];
    descriptions: Array<{ caption: { base_caption: string; char_captions: unknown[] }; legacy_uc: boolean }>;
    infoExtracted: number[];
    strengths: number[];
    fidelities: number[];
};

// ── NAI character_reference 的 char_caption：必须是英文外观描述 ──
// v1.7.107：旧实现把「苏程晓（女生，银白短发…）」整段中文塞进 char_caption，
// NAI 分词器不认中文 → caption 等于没写，锁脸只能靠裸图，脸随缘。
// 这里翻成英文、去掉中文人名（名字对模型无意义，只挤占 caption 权重）、截断防止过长。
async function buildNaiCharCaption(raw: string): Promise<string> {
    const text = (raw || "").trim();
    if (!text) return "";
    let out = text;
    if (containsCJK(text)) {
        try {
            out = await translateToEnglish(text);
        } catch {
            out = text;
        }
    }
    // 翻译失败仍含中文：只保留英文片段，中文残留对 NAI 纯属噪音
    if (containsCJK(out)) {
        out = out.replace(/[一-鿿぀-ヿ㐀-䶿豈-﫿ｦ-ﾟ]+/g, " ");
    }
    return out
        .replace(/\s+/g, " ")
        .replace(/\s*,\s*/g, ", ")
        .replace(/^[,\s]+|[,\s]+$/g, "")
        .slice(0, 140);
}

export async function runNovelAIImageGeneration(input: ImageGenerationRequest): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const naiKey = input.novelaiKey?.trim();
    // 空白 = 内置官方地址（与棉花糖机一致：地址写死、用户无需填写）
    const naiUrl = (input.novelaiUrl?.trim() || "https://image.novelai.net");
    const rawPrompt = input.prompt?.trim();

    if (!naiKey) return { status: 400, body: { error: "缺少 NovelAI API Key" } };
    if (!rawPrompt) return { status: 400, body: { error: "缺少提示词" } };

    // ── 结构化场景提示词拼装（v19：NAI 与 OpenAI 共用 buildStructuredChinesePrompt）──
    const rawChinese = buildStructuredChinesePrompt(input);

    // 整段中文翻译为英文（NAI 不识别中文 tag；翻译失败则保留原文）
    let finalUserPrompt = rawChinese;
    const hasCJK = containsCJK(rawChinese);
    if (hasCJK) {
        try {
            finalUserPrompt = await translatePromptPreservingTags(rawChinese);
            console.log("[NAI-PROMPT] translated scene:", { from: rawChinese.slice(0, 80), to: finalUserPrompt.slice(0, 80), changed: finalUserPrompt !== rawChinese });
        } catch (e) {
            console.log("[NAI-PROMPT] translate error:", e);
        }
    }

    const baseUrl = naiUrl.replace(/\/+$/, "");
    const url = `${baseUrl}/ai/generate-image`;
    const sizeStr = input.novelaiSize || "832x1216";
    const [width, height] = NAI_SIZE_MAP[sizeStr] || ([832, 1216] as [number, number]);
    let finalPrompt = buildNaiPrompt(finalUserPrompt, input);

    // NSFW 后缀：仅当开启 nsfw 且用户填写了后缀时，追加到提示词末尾，引导成人内容
    if (input.novelaiNsfw && input.novelaiNsfwSuffix?.trim()) {
      finalPrompt = `${finalPrompt} ${input.novelaiNsfwSuffix.trim()}`;
    }

    // ── 参考图锁脸预处理（NAI V4.5 Director Reference + 锚点注入）──
    // NAI 锁脸靠锚点 token {charN}，不是人物名字。必须注入锚点，否则写名字锁不住脸。
    //
    // ⚠️ v1.7.108 根因修复：旧实现发的是 `character_reference` 对象，而**这个字段在 NovelAI API 里
    // 根本不存在**（官方 OpenAPI image.novelai.net/docs/doc.json 里没有它），只会被服务端静默忽略
    // ——所以「锁脸」从上线起就从未生效过，用户看到的「像参考图」只是巧合。
    // 官方 Character Reference 对应的是一组平行的 director_reference_* 字段：
    //   director_reference_images                    base64 图（要求 1024x1536 / 1536x1024 / 1472x1472，黑边补齐）
    //   director_reference_descriptions              [{ caption: { base_caption: "character"|"character&style", char_captions: [] }, legacy_uc: false }]
    //   director_reference_information_extracted     0-1
    //   director_reference_strength_values           0-1（整体强度：姿势/构图对参考图的模仿）
    //   director_reference_secondary_strength_values 0-1（fidelity：脸有多像本人）
    let naiCharRef: NaiDirectorReference | null = null;
    /** v4_prompt.caption.char_captions：{charN} 必须在这里有对应条目，否则锚点是死 token */
    let naiCharCaptions: Array<{ char_caption: string; centers: Array<{ x: number; y: number }> }> = [];
    if (input.referenceImages?.length) {
        const dataUrls = (input.referenceImages as string[])
            .filter((d) => typeof d === "string" && d.startsWith("data:"))
            .slice(0, 4);
        if (dataUrls.length) {
            const charKeys = dataUrls.map((_, i) => `char${i + 1}`);
            // v1.5.12：每张参考图的 caption 写对应人物名+锚点，帮 NAI 精确理解"charN=谁"
            // v1.7.31 锁脸错位修复：caption 按「有参考图的参与者序列」对齐 dataUrls 顺序，
            // 而非按 participants 原始索引——缺图者不再挤占，char1 一定对应第一张参考图的主人。
            const knownRefs = (input.participants || []).some((p) => p.hasReference !== undefined);
            const refParticipants = knownRefs
                ? (input.participants || []).filter((p) => p.hasReference === true)
                : (input.participants || []).slice(0, dataUrls.length);
            // v1.7.107：caption 改英文外观标签（只翻 anchor，不带中文人名）
            // v1.7.108：只有「有参考图的人」数量与图数严格相等时才用 anchor 对齐，
            // 否则用中性 caption——宁可少给信息，也不能把 A 的脸配上 B 的外貌描述。
            // 另外只取 anchor 的第一段（性别/人数），**不写发型发色等细节**：
            // 那些细节来自角色卡，常和锁脸照片对不上，写进 caption 会和参考图打架，
            // 模型于是按文字重画一张脸——正是「锁不住」的另一种表现。
            const captionAligned = refParticipants.length === dataUrls.length;
            const rawCaptions = charKeys.map((_, i) => {
                if (!captionAligned) return "";
                const anchor = (refParticipants[i]?.anchor || "").trim();
                return anchor.split(/[，,;；]/)[0]?.trim() || "";
            });
            const translatedCaptions = await Promise.all(rawCaptions.map((c) => buildNaiCharCaption(c)));
            // ── v1.7.107 锁脸参数校准（用户报「锁脸失败 + 出来的是参考图那个风格」）──
            // 官方参数的语义是分开的：
            //   · strength  = 整体视觉线索（画风、配色、表情角度、姿势）对参考图的模仿强度
            //   · fidelity  = 脸部/角色外观与参考图的保真度
            //   · type      = "character" 只取角色外观 / "character&style" 连画风一起取（默认值！）
            // 旧值 strength:1 + fidelity:0.75 + 不传 type（默认 character&style）=
            //   「整体极度像参考图、连画风一起搬」，但脸只算中等保真 → 正是用户看到的现象。
            // 新值：只要角色、不要画风；整体模仿降到中低（姿势/背景跟文字走）；脸部保真拉高。
            naiCharRef = {
                // 官方要的是纯 base64（不带 data:image/...;base64, 前缀），带前缀会被判为非法图
                images: dataUrls.map((d) => d.replace(/^data:[^;]+;base64,/, "")),
                // base_caption 用 "character" = 只取角色外观、**不搬画风**（"character&style" 会连画风一起抄）
                descriptions: dataUrls.map(() => ({
                    caption: { base_caption: "character", char_captions: [] },
                    legacy_uc: false,
                })),
                infoExtracted: dataUrls.map(() => 1),
                // strength 0.7：角色特征迁移要够强脸才像；fidelity 0.95：脸保真拉满
                strengths: dataUrls.map(() => 0.7),
                fidelities: dataUrls.map(() => 0.95),
            };
            // 每张参考图在 v4_prompt 里都要有一条 char_caption，{charN} 才认得它；
            // 空数组会让 {char1} 变成死 token（这也是旧版「锚点写了却没锁上」的原因之一）。
            naiCharCaptions = translatedCaptions.map((cap, i) => ({
                char_caption: cap || "1person",
                centers: [{ x: (i + 1) / (translatedCaptions.length + 1), y: 0.5 }],
            }));
            // 自动把锚点写进提示词，确保锁脸真正生效（用户写场景/名字也能锁）
            if (!finalPrompt.includes("{char1}")) {
                const anchors = charKeys.map((k) => `{${k}}`).join(" ");
                finalPrompt = `${finalPrompt} ${anchors}`.trim();
            }
            console.log("[NAI-PROMPT] director_reference 注入数量:", dataUrls.length, "锚点:", charKeys.join(","), "captions:", JSON.stringify(translatedCaptions));
        }
    }

    const seedValue = (typeof input.novelaiSeed === "string" && input.novelaiSeed ? parseInt(input.novelaiSeed, 10) : 0) || Math.floor(Math.random() * 2 ** 53);
    // ── 完全对齐 7xrk/novelai-api（权威SDK源码）──
    // 参考：https://github.com/7xrk/novelai-api/blob/main/src/high_level/generateImage.ts
    //       https://github.com/7xrk/novelai-api/blob/main/src/high_level/consts.ts
    // v9: 逐字段对照SDK的getGenerateImageParams()，消除所有差异

    // Sampler 名称映射（必须带 k_ 前缀）
    const rawSampler = input.novelaiSampler || "euler_ancestral";
    const samplerMap: Record<string, string> = {
      "euler": "k_euler", "k_euler": "k_euler",
      "euler_ancestral": "k_euler_ancestral", "k_euler_ancestral": "k_euler_ancestral",
      "dpmpp_2m": "k_dpmpp_2m", "k_dpmpp_2m": "k_dpmpp_2m",
      "dpmpp_2m_sde": "k_dpmpp_2m_sde", "k_dpmpp_2m_sde": "k_dpmpp_2m_sde",
      "dpmpp_2s_ancestral": "k_dpmpp_2s_ancestral", "k_dpmpp_2s_ancestral": "k_dpmpp_2s_ancestral",
    };
    const apiSampler = samplerMap[rawSampler] || "k_euler";

    // noise_schedule（小写）
    const rawNoise = input.novelaiNoiseSchedule || "karras";
    const noiseMap: Record<string, string> = {
      "native": "native", "karras": "karras",
      "exponential": "exponential", "polyexponential": "polyexponential",
    };
    let apiNoise = noiseMap[rawNoise] || "karras";
    // SDK行为：V4X模型下native自动转karras
    if (apiNoise === "native") apiNoise = "karras";

    const parameters: Record<string, unknown> = {
      // ── 基础参数（与SDK完全一致）──
      nsfw: input.novelaiNsfw === true,   // NSFW 模式：true 向 NAI 关闭内容过滤，允许成人内容（默认 false = 启用过滤）
      cfg_rescale: 0,
      controlnet_strength: 1,
      dynamic_thresholding: true,
      skip_cfg_above_sigma: null,
      legacy: false,
      legacy_uc: false,
      legacy_v3_extend: false,
      n_samples: 1,
      negative_prompt: input.novelaiNegativePrompt || "",
      params_version: 3,
      noise_schedule: apiNoise,
      qualityToggle: false,
      sampler: apiSampler,
      scale: typeof input.novelaiCfgScale === "number" ? input.novelaiCfgScale : 5,
      seed: seedValue,
      sm: false,           // V4.5模型不支持smea
      sm_dyn: false,
      autoSmea: false,
      steps: typeof input.novelaiSteps === "number" ? Math.max(1, Math.min(50, input.novelaiSteps)) : 28,
      width,
      height,

      // ── V4/V4.5 模型额外参数 ──
      use_coords: false,
      prefer_brownian: true,
      deliberate_euler_ancestral_bug: false,   // ⚠️ SDK用false，不是true！

      // ── V4/V4.5 必需的结构化提示词（严格按SDK格式）──
      v4_negative_prompt: {
        legacy_uc: false,
        caption: { base_caption: input.novelaiNegativePrompt || "", char_captions: [] },
      },
      v4_prompt: {
        use_coords: false,
        use_order: true,
        // v1.7.108：char_captions 必须与提示词里的 {charN} 一一对应，空数组会让锚点变成死 token
        caption: { base_caption: finalPrompt, char_captions: naiCharCaptions },
      },
      // ⚠️ 不发送ucPreset！SDK只在客户端用它拼接negative_prompt标签，不传给NAI API
    };

    // ── 参考图锁脸（NAI V4.5 官方 Director Reference；锚点已在上方注入提示词）──
    // v1.7.108：旧代码挂的 `character_reference` 是**不存在的字段**，被服务端静默丢弃 → 锁脸从未生效。
    // 官方 OpenAPI 只认这 5 个平行数组，长度必须一致，否则整个请求会被拒。
    // director_reference_* 仅 V4.5 支持：选了 V4/V3 时硬发过去会被拒，这里按模型放行。
    const charRefModelSupported = /4-5/.test(input.novelaiModel || "nai-diffusion-4-5-full");
    if (naiCharRef && charRefModelSupported) {
        const p = parameters as Record<string, unknown>;
        p.director_reference_images = naiCharRef.images;
        p.director_reference_descriptions = naiCharRef.descriptions;
        p.director_reference_information_extracted = naiCharRef.infoExtracted;
        p.director_reference_strength_values = naiCharRef.strengths;
        p.director_reference_secondary_strength_values = naiCharRef.fidelities;
    } else if (naiCharRef) {
        console.log("[NAI-PROMPT] 当前模型不支持 Character Reference，已跳过参考图:", input.novelaiModel);
    }
    const body = JSON.stringify({
      input: finalPrompt,
      model: input.novelaiModel || "nai-diffusion-4-5-full",
      action: "generate",
      parameters,
    });

    // ── 诊断日志（Vercel Dashboard → Functions → Logs 可查看）──
    const diag = {
      _codeVersion: "v22",  // v22=改用官方 director_reference_* 锁脸字段 + 填充 char_captions
      ts: new Date().toISOString(),
      model: input.novelaiModel || "nai-diffusion-4-5-full",
      size: `${width}x${height}`,
      sizeStr,
      rawPromptLen: rawPrompt.length,
      promptLen: finalPrompt.length,
      prefixLen: (input.novelaiPositivePrefix || "").length,
      suffixLen: (input.novelaiQualitySuffix || "").length,
      bodySize: body.length,
      steps: typeof input.novelaiSteps === "number" ? input.novelaiSteps : 28,
      sampler: apiSampler,
      noiseSchedule: apiNoise,
      paramsV: 3,
      hasCJK,
      translated: hasCJK ? finalUserPrompt !== rawPrompt : undefined,
      charRef: naiCharRef
        ? {
            count: (naiCharRef.images as string[]).length,
            mode: "director_reference",
            strength: naiCharRef.strengths,
            fidelity: naiCharRef.fidelities,
            captions: naiCharCaptions.map((c) => c.char_caption),
          }
        : null,
      // director_reference_* 只有 V4.5 模型支持；选了别的模型时参考图会被服务端忽略，
      // 表现就是「人设文字画谁就是谁，锁脸完全不起作用」——打条警告方便排查。
      charRefSupported: /4-5/.test(input.novelaiModel || "nai-diffusion-4-5-full"),
    };
    console.log("[NAI-DIAG] request:", JSON.stringify(diag));

    const controller = new AbortController();
    // v1.5.15：贴着 maxDuration(120s) 留 5s 收尾余量。GPT-Image 实测 60–115s，
    // 100s 会提前掐断“还在生成”的请求 → 客户端收到 This operation was aborted。
    const timeout = setTimeout(() => controller.abort(), 115_000); // 115s
    let res: Response;
    try {
      res = await externalFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${naiKey}`,
        },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      // 上游如果返回 HTML（如代理 502 页面），剥掉标签避免 UI 显示 raw HTML。
      const cleaned = errText
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 300);
      // 收集 NAI 响应头辅助诊断
      const respHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => { respHeaders[k] = v; });
      console.log("[NAI-DIAG] error:", JSON.stringify({
        naiStatus: res.status,
        naiHeaders: respHeaders,
        errBody: errText.slice(0, 1000),
        ...diag,
      }));
      return { status: 502, body: {
        error: `NovelAI API 错误 ${res.status}：${cleaned || "无详细内容"}。通常是上游节点/代理超时或不可用，请检查 URL 或稍后重试。`,
        _diag: {
          promptPreview: finalPrompt.slice(0, 200),
          model: diag.model,
          size: diag.size,
          bodySize: diag.bodySize,
          naiResponseHeaders: respHeaders,
        },
      } };
    }

    // ── NAI 响应解析 ──
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    console.log("[NAI-DIAG] response:", JSON.stringify({
      ...diag,
      naiStatus: res.status,
      contentType,
      contentLength: res.headers.get("content-length"),
    }));

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { status: 502, body: {
        error: `NovelAI API 错误 ${res.status}: ${errText.slice(0, 400)} [DIAG: ${diag._codeVersion} model=${diag.model} size=${diag.size} sampler=${diag.sampler} noise=${diag.noiseSchedule} paramsV=${diag.paramsV} bodySize=${diag.bodySize} hasCJK=${diag.hasCJK} translated=${diag.translated}]`,
      } };
    }

    const arrayBuffer = await res.arrayBuffer();

    // 情况1：ZIP 文件（NAI 默认返回格式，内含 image_0.png）
    if (
      contentType.includes("application/zip") ||
      contentType.includes("application/octet-stream") ||
      !contentType.startsWith("application/json")
    ) {
      try {
        const zip = await JSZip.loadAsync(arrayBuffer);
        // 优先找 image_0.png，其次首个 png 文件
        let pngFile =
          zip.file("image_0.png") ||
          Object.values(zip.files).find(
            (f) => !f.dir && /\.png$/i.test(f.name)
          );
        if (pngFile) {
          const pngBuffer = await pngFile.async("nodebuffer");
          const b64 = pngBuffer.toString("base64");
          console.log("[NAI-DIAG] success ZIP:", JSON.stringify({ ...diag, imgSize: pngBuffer.length, fileName: pngFile.name }));
          return { status: 200, body: { b64, mimeType: "image/png", revisedPrompt: finalPrompt } };
        }
        // ZIP 里没有 png — 尝试把整个 ZIP 当二进制图片（罕见情况）
        const b64 = Buffer.from(arrayBuffer).toString("base64");
        console.log("[NAI-DIAG] success binary:", JSON.stringify({ ...diag, imgSize: arrayBuffer.byteLength }));
        return { status: 200, body: { b64, mimeType: "image/png", revisedPrompt: finalPrompt } };
      } catch (zipErr) {
        console.log("[NAI-DIAG] zip_parse_err:", String(zipErr));
        // ZIP 解析失败，降级尝试 JSON
      }
    }

    // 情况2：JSON 响应 {artifacts:[{base64}]}
    try {
      const json = await res.json() as Record<string, unknown>;
      const artifacts = json.artifacts as Array<Record<string, unknown>> | undefined;
      if (artifacts && artifacts.length) {
        const b64 = artifacts[0].base64 as string | undefined;
        if (b64) {
          console.log("[NAI-DIAG] success JSON:", JSON.stringify({ ...diag, imgSize: (b64.length * 3 / 4) >>> 0 }));
          return { status: 200, body: { b64, mimeType: (artifacts[0].type as string) || "image/png", revisedPrompt: finalPrompt } };
        }
      }
      return { status: 502, body: { error: `NovelAI 返回格式异常：${JSON.stringify(Object.keys(json)).slice(0, 200)}` } };
    } catch {
      return { status: 502, body: { error: `NovelAI 响应无法解析 [contentType=${contentType}]` } };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isAbort = message.toLowerCase().includes("abort") || (err instanceof Error && err.name === "AbortError");
    const status = isAbort ? 504 : 502;
    return {
      status,
      body: {
        error: isAbort
          ? `生图请求超时（115 秒内未完成）：上游生图太慢或连接中断。请稍后重试，或换用更快的模型/节点。`
          : message,
      },
    };
  }
}

// ── Google Imagen 服务端生图（OpenAI 兼容端点）─────────────────────
const GOOGLE_IMAGEN_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/images:generations";

export async function runGoogleImagenImageGeneration(input: ImageGenerationRequest): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const apiKey = input.googleKey?.trim();
    const prompt = input.prompt?.trim();
    if (!apiKey) return { status: 400, body: { error: "缺少 Google API Key" } };
    if (!prompt) return { status: 400, body: { error: "缺少提示词" } };

    const model = input.googleModel?.trim() || "imagen-3.0-generate-002";
    const width = typeof input.googleWidth === "number" ? input.googleWidth : 1024;
    const height = typeof input.googleHeight === "number" ? input.googleHeight : 1024;

    const body: Record<string, unknown> = {
      model,
      prompt,
      n: 1,
      size: `${width}x${height}`,
      response_format: "b64_json",
    };
    if (input.googleNegativePrompt?.trim()) body.negative_prompt = input.googleNegativePrompt.trim();
    if (input.googleAspectRatio?.trim()) body.aspect_ratio = input.googleAspectRatio.trim();
    if (input.googlePersonGeneration?.trim()) body.person_generation = input.googlePersonGeneration.trim();

    const controller = new AbortController();
    // v1.5.15：贴着 maxDuration(120s) 留 5s 收尾余量，避免提前 abort。
    const timeout = setTimeout(() => controller.abort(), 115_000); // 115s
    let res: Response;
    try {
      res = await externalFetch(GOOGLE_IMAGEN_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const cleaned = errText
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 300);
      return {
        status: 502,
        body: {
          error: `Google Imagen API 错误 ${res.status}：${cleaned || "无详细内容"}。通常是上游节点/代理超时或不可用，请检查 URL 或稍后重试。`,
        },
      };
    }

    const json = await res.json() as Record<string, unknown>;
    const extracted = extractFromObject(json);
    if (!extracted) {
      return { status: 502, body: { error: `Google Imagen 返回格式异常：${JSON.stringify(Object.keys(json || {})).slice(0, 200)}` } };
    }
    if (extracted.kind === "url") {
      const downloaded = await fetchImageUrl(extracted.url);
      return { status: 200, body: { ...downloaded, revisedPrompt: extracted.revisedPrompt } };
    }
    return {
      status: 200,
      body: { b64: extracted.b64, mimeType: extracted.mimeType || "image/png", revisedPrompt: extracted.revisedPrompt },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isAbort = message.toLowerCase().includes("abort") || (err instanceof Error && err.name === "AbortError");
    const status = isAbort ? 504 : 502;
    return {
      status,
      body: {
        error: isAbort
          ? `生图请求超时（115 秒内未完成）：上游生图太慢或连接中断。请稍后重试，或换用更快的模型/节点。`
          : message,
      },
    };
  }
}

// OpenAI 兼容风格预设后缀（自然语种，仅 provider=openai 且 openaiStylePreset≠none 时追加到提示词）
const OAI_STYLE_PRESETS: Record<string, string> = {
    auto: "Cinematic lighting, soft volumetric rim light, refined natural skin rendering, strong yet balanced contrast, shallow depth of field, deliberate dynamic composition, ultra-detailed, 8k, professional color grading, photorealistic.",
    tension: "Cinematic composition with dramatic lighting, strong contrast, rim light, shallow depth of field, dynamic camera angle, intense expressive mood, film grain, photorealistic.",
    cinematic: "Cinematic film still, anamorphic lens flare, film grain, depth of field, moody atmospheric lighting, photorealistic.",
    portrait: "Elegant portrait photography, soft refined lighting, delicate details, magazine aesthetic, photorealistic.",
    neo_noir: "Neon-noir mood, rain-slick streets, colored rim lights, high contrast, volumetric fog, cinematic, photorealistic.",
};

// ── 原有 OpenAI 兼容生图 ──────────────────────────────────────────

export async function runImageGeneration(input: ImageGenerationRequest): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const apiKey = input.apiKey?.trim();
    const baseUrl = input.baseUrl?.trim();
    const model = input.model?.trim();
    const rawPrompt = input.prompt?.trim();
    const animatedGif = input.animatedGif === true;

    if (!rawPrompt) return { status: 400, body: { error: "缺少提示词" } };

    // ── 结构化场景提示词拼装（与 NAI 一致：背景 + 光源 + 人物名(锚点) + 动作 + 用户原文）──
    // v20：与 NAI 一致，只翻中文片段，英文 tag / 画师串原样保留。
    const rawChinese = buildStructuredChinesePrompt(input);
    let finalPrompt = rawChinese;
    const hasCJK = containsCJK(rawChinese);
    if (hasCJK) {
      try {
        finalPrompt = await translatePromptPreservingTags(rawChinese);
        console.log("[OAI-PROMPT] translated:", { from: rawChinese.slice(0, 80), to: finalPrompt.slice(0, 80) });
      } catch (e) {
        console.log("[OAI-PROMPT] translate error:", e);
      }
    }

    // 解析实际要附带的参考图数量（锁脸图 referenceImageDataUrl 或 participants 的 referenceImages）
    const refImagesForCount = (input.referenceImages?.length
      ? input.referenceImages
      : (input.referenceImageDataUrl?.trim() ? [input.referenceImageDataUrl] : [])) as string[];
    const refCount = refImagesForCount.filter(Boolean).length;
    const hasReference = refCount > 0;
    // 关键修复：gpt-image / 部分第三方 relay 在 edits 带多张人脸参考图时，会弱化处理文字 prompt、
    // 直接把参考图拼回输出（表现就是「关键词不读 + 两张参考图拼接」）。
    // 这里显式声明：参考图 ONLY 用于匹配外貌/风格，文字描述才是画面主导指令，且禁止照搬参考图的构图/姿势/背景。
    // v1.5.13：多参考图时显式映射"第几张参考图 = 哪个人"，降低 OAI 张冠李戴概率。
    // （gpt-image 系 edits 接口无法给 image[] 单独打标，只能靠上传顺序约定 + 提示词显式映射）
    const orderHint = (() => {
      // v1.7.31 锁脸错位修复：顺序提示只映射「有参考图的参与者」→ 参考图上传顺序，
      // 避免中间缺图者挤占索引、把参考图对应的脸标错人（"reference image 1 = 你" 实为角色图）。
      const knownRefs = (input.participants || []).some((p) => p.hasReference !== undefined);
      const refParticipants = knownRefs
        ? (input.participants || []).filter((p) => p.hasReference === true)
        : (input.participants || []);
      const list = refParticipants.slice(0, refCount);
      if (list.length < 1) return "";
      const orderParts = list.map((p, i) =>
        `reference image ${i + 1} = ${p.name || "person " + (i + 1)}${p.anchor ? " (" + p.anchor + ")" : ""}`
      );
      return ` The reference images are provided in this exact order: ${orderParts.join("; ")}. Reproduce each person's face STRICTLY from their corresponding reference image.`;
    })();
    // ── OAI 风格预设：给翻译后的英文提示词追加电影感后缀（仅 provider=openai 且非 none）──
    // OAI 没有 NAI 的 qualitySuffix/negativePrompt 体系，画面张力 100% 靠文本提示词；
    // 故用自然语种后缀补足「电影张力/电影感」等，弥补中文描述机翻后平淡、缺镜头语言的问题。
    // 默认 auto = 给所有 OAI 生图追加轻度电影感基线（栖所走统一管道且不传 settings -> 收 none，不受影响）。
    const oaiPreset = (input.openaiStylePreset || "none");
    if (oaiPreset !== "none" && OAI_STYLE_PRESETS[oaiPreset]) {
      finalPrompt = `${finalPrompt}, ${OAI_STYLE_PRESETS[oaiPreset]}`;
    }
    // 锁脸时是否允许「参考图的光影/氛围渗进来」：仅当开了风格预设（非 none）才放开。
    // 默认 auto 即放开——这是 OAI 锁脸图追平别人小手机张力的关键（别人小手机默认就让参考图氛围参与）。
    // none（关闭）保持原严格语义：背景/姿势/衣服一律跟描述、不抄参考图。
    const allowMoodBleed = oaiPreset !== "none";

    if (hasReference) {
      // 锁脸（面部一致性）必须保留：参考图的核心作用是锁定「面部特征与身份」。
      // 场景、动作、构图必须由下方文字描述主导，禁止照搬参考图原背景/姿势/衣服，也禁止左右拼贴。
      // v1.5.14：配合下方 form 里设的 input_fidelity=high（gpt-image-2/1.5+ 专属），
      // 让模型「保人脸 + 换场景」——官方文档明确 high 适合"换背景/微调衣着"场景，正好对应"你+C 新场景但锁脸"。
      const bleed = allowMoodBleed
        ? " You MAY also borrow the reference image's photographic mood, lighting, color grade, and lens feel to enrich the atmosphere, as long as the face stays locked to the reference."
        : "";
      // v1.7.118：人物数量硬约束（英文，锁脸指令层直接钉死）。
      // 带参考图时模型偶尔会顺手加一个伴舞/路人或把同一个人复制一份，
      // 表现为「选 1 人出 2 人」。这里显式要求「最终画面里只有这些被参考的人，不得多出任何人」。
      const personConstraint = refCount > 1
        ? ` The final image must contain ONLY these ${refCount} referenced people and nobody else — do not add bystanders, duplicates, or any extra individuals.`
        : ` The final image must contain ONLY this single referenced person and nobody else — do not add any additional people, bystanders, or duplicates.`;
      // v1.7.171：outfit 从「跟描述走」升级为「显式禁止照搬参考图衣服」。edits 模式常把参考图衣服
      // 当成身份特征一起画进来，旧措辞压不住；只禁衣服，光影/色调 bleed 仍保留（在用功能不动）。
      const noOutfitLeak = " The clothes, garments and outfit worn in the reference image must NEVER be reproduced, imitated or carried over — ignore the reference's clothing entirely; what each person wears comes ONLY from the text description.";
      const refNote = refCount > 1
        ? `LOCK and faithfully reproduce each person's exact facial features and identity from the provided reference images.${orderHint} Then compose them into ONE coherent, brand-new scene that strictly follows the description below. The background and pose must follow the description, NOT the reference images.${noOutfitLeak} Do NOT paste the reference images side-by-side as a collage.${bleed}${personConstraint}`
        : `LOCK and faithfully reproduce the person's exact facial features and identity (face shape, eyes, nose, lips, contours) from the provided reference image — keep the exact same person. Follow the text description for hairstyle and hair colour when the text specifies them; otherwise keep the reference image's hair. Do NOT redesign the face or identity.${orderHint} Generate ONE brand-new image that strictly follows the description below. The background and pose must follow the description, NOT the reference image.${noOutfitLeak}${bleed}${personConstraint}`;
      finalPrompt = `${refNote} Description: ${finalPrompt}`;
    }
    console.log("[OAI-PROMPT] final:", {
      hasReference,
      refCount,
      // v1.7.110：锁脸裁决是否真的送达（此前 OAI 链路一直丢，等于没有）
      appearanceLen: input.participantAppearance?.length ?? 0,
      hasCJK,
      endpoint: (hasReference || animatedGif) ? "edits" : "generations",
      animatedGif,
      model,
      promptPreview: finalPrompt.slice(0, 400),
      len: finalPrompt.length,
    });

    if (!apiKey) return { status: 400, body: { error: "缺少 API Key" } };
    if (!baseUrl) return { status: 400, body: { error: "缺少 Base URL" } };
    if (!model) return { status: 400, body: { error: "缺少模型名" } };

    // 动图请求固定走 /images/edits 一侧（不留「自动」、绝不走聊天接口，避免退回静图或换计费口径）。
    const useEditsEndpoint = hasReference || animatedGif;
    const url = buildImageUrl(baseUrl, useEditsEndpoint ? "edits" : "generations");
    const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };
    let body: BodyInit;

    if (useEditsEndpoint) {
      const refImages = (input.referenceImages?.length ? input.referenceImages : [input.referenceImageDataUrl || ""])
        .filter(Boolean);
      // 无锁脸参考图时补 1×1 透明 PNG 占位，保证 edits 接口至少有一张 image，
      // 不让动图请求掉回 generations。
      const uploadRefs = refImages.length ? refImages : (animatedGif ? [GIF_EDIT_PLACEHOLDER_PNG] : []);
      if (!uploadRefs.length) return { status: 400, body: { error: "参考图格式无效" } };
      const form = new FormData();
      form.set("model", model);
      form.set("prompt", finalPrompt);
      if (input.size && input.size !== "auto") form.set("size", input.size);
      if (input.quality && input.quality !== "auto") form.set("quality", input.quality);
      if (animatedGif) {
        form.set("output_format", "gif");
        form.set("frame_count", String(ANIMATED_GIF_FRAME_COUNT));
        form.set("frame_duration_ms", String(ANIMATED_GIF_FRAME_DURATION_MS));
      }
      // v1.5.14 关键修复：gpt-image-1 / gpt-image-1.5 支持 input_fidelity 参数。
      // high = 尽力保留输入图的人脸/主体特征（官方文档：适合"换背景/微调衣着"场景），
      // 正好对应"你+C 在新场景但锁脸"的需求。不设则默认 low → 模型把参考图当风格参考、
      // 不锁脸，生成两个陌生人。gpt-image-1-mini / dall-e 不支持该参数，必须跳过避免报错。
      // v1.7.33：gpt-image-2 的 input_fidelity 已 disabled（默认即高保真），传入会报错，
      // 故仅对 1/1.5 系传参（兼容带前缀的中转模型名，只看结尾）。
      // v1.7.109：input_fidelity=high 对全部 gpt-image 系（1/1.5/2/2.5，含带前缀与快照名如
      // gpt-image-2-2026-04-21、gpt-image-2.5-sunburst/flare）都发，仅 gpt-image-1-mini 不支持（跳过）。
      // 官方指南称 gpt-image-2「默认即高保真、可省略」，但官方 cookbook 仍在其上显式设 high，且 OpenAPI spec 写明
      // 「gpt-image-1 与 1.5 及之后模型均支持」——显式发 high 既不报错，又把身份保真钉死，是 OpenAI 锁脸最关键的一档。
      // 个别第三方中转若严格拒绝未知参数，把该中转模型名加进下方排除正则即可。
      if (/gpt-image/i.test((model || "").trim()) && !/mini/i.test((model || "").trim())) {
        form.set("input_fidelity", "high");
      }
      for (const ref of uploadRefs) {
        const converted = dataUrlToBlob(ref);
        if (!converted) continue;
        form.append("image", converted.blob, `reference.${converted.mimeType.split("/")[1] || "png"}`);
      }
      body = form;
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({
        model,
        prompt: finalPrompt,
        ...(input.size && input.size !== "auto" ? { size: input.size } : {}),
        ...(input.quality && input.quality !== "auto" ? { quality: input.quality } : {}),
      });
    }

    const controller = new AbortController();
    // v1.5.15：贴着 maxDuration(120s) 留 5s 收尾余量，避免提前 abort。
    const timeout = setTimeout(() => controller.abort(), 115_000); // 115s
    let res: Response;
    try {
      res = await externalFetch(url, { method: "POST", headers, body, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      // 上游如果返回 HTML（如 nginx 502 页面），把标签剥掉，避免 UI 显示 raw HTML。
      const cleaned = errText
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 300);
      return {
        status: 502,
        body: {
          error: `上游生图 API 返回错误 ${res.status}：${cleaned || "无详细内容"}。通常是上游节点/代理超时或不可用，请检查 base URL 或稍后重试。`,
        },
      };
    }

    if (contentType.startsWith("image/")) {
      const buffer = Buffer.from(await res.arrayBuffer());
      const b64 = buffer.toString("base64");
      return { status: 200, body: { b64, mimeType: sniffImageMimeFromBase64(b64) || contentType } };
    }

    const json = await res.json();
    const extracted = extractFromObject(json);
    if (!extracted) {
      return { status: 502, body: { error: `生图 API 返回中没有找到图片字段：${JSON.stringify(Object.keys(json || {})).slice(0, 200)}` } };
    }

    if (extracted.kind === "url") {
      const downloaded = await fetchImageUrl(extracted.url);
      return { status: 200, body: { ...downloaded, revisedPrompt: extracted.revisedPrompt } };
    }

    return {
      status: 200,
      body: {
        b64: extracted.b64,
        mimeType: extracted.mimeType || sniffImageMimeFromBase64(extracted.b64) || (animatedGif ? "image/gif" : "image/png"),
        revisedPrompt: extracted.revisedPrompt,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isAbort = message.toLowerCase().includes("abort") || (err instanceof Error && err.name === "AbortError");
    const status = isAbort ? 504 : 502;
    return {
      status,
      body: {
        error: isAbort
          ? `生图请求超时（115 秒内未完成）：上游生图太慢或连接中断。请稍后重试，或换用更快的模型/节点。`
          : message,
      },
    };
  }
}

const IMAGE_STREAM_RESULT_MARKER = "@@RESULT@@";

export async function POST(req: NextRequest) {
  let input: ImageGenerationRequest;
  try {
    input = await req.json() as ImageGenerationRequest;
  } catch {
    return NextResponse.json({ error: "请求体不是有效 JSON" }, { status: 400 });
  }

  // ── Provider 路由：NovelAI 走专属逻辑 ──
  if (input.provider === "novelai") {
    // 心跳流式模式同样支持
    if (req.headers.get("x-stream-heartbeat") === "1") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let finished = false;
          const heartbeat = setInterval(() => {
            if (!finished) {
              try { controller.enqueue(encoder.encode(" ")); } catch { /* */ }
            }
          }, 3000);
          runNovelAIImageGeneration(input)
            .then(({ status, body }) => {
              controller.enqueue(encoder.encode("\n" + IMAGE_STREAM_RESULT_MARKER + JSON.stringify({ httpStatus: status, ...body })));
            })
            .catch((err) => {
              const message = err instanceof Error ? err.message : String(err);
              try {
                controller.enqueue(encoder.encode("\n" + IMAGE_STREAM_RESULT_MARKER + JSON.stringify({ httpStatus: 502, error: message })));
              } catch { /* */ }
            })
            .finally(() => {
              finished = true;
              clearInterval(heartbeat);
              try { controller.close(); } catch { /* */ }
            });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    const { status, body } = await runNovelAIImageGeneration(input);
    return NextResponse.json(body, { status });
  }

  // ── Google Imagen（OpenAI 兼容端点）──
  if (input.provider === "google-imagen") {
    if (req.headers.get("x-stream-heartbeat") === "1") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let finished = false;
          const heartbeat = setInterval(() => {
            if (!finished) {
              try { controller.enqueue(encoder.encode(" ")); } catch { /* */ }
            }
          }, 3000);
          runGoogleImagenImageGeneration(input)
            .then(({ status, body }) => {
              controller.enqueue(encoder.encode("\n" + IMAGE_STREAM_RESULT_MARKER + JSON.stringify({ httpStatus: status, ...body })));
            })
            .catch((err) => {
              const message = err instanceof Error ? err.message : String(err);
              try {
                controller.enqueue(encoder.encode("\n" + IMAGE_STREAM_RESULT_MARKER + JSON.stringify({ httpStatus: 502, error: message })));
              } catch { /* */ }
            })
            .finally(() => {
              finished = true;
              clearInterval(heartbeat);
              try { controller.close(); } catch { /* */ }
            });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    const { status, body } = await runGoogleImagenImageGeneration(input);
    return NextResponse.json(body, { status });
  }

  // ── OpenAI 兼容（原有逻辑）──
  // 这样托管平台(Netlify 等)按"流式响应"计时,不会因为上游生图慢(30~120s)
  // 而在缓冲模式的 10~26s 上限处直接 504。旧客户端不带该头时行为不变。
  if (req.headers.get("x-stream-heartbeat") === "1") {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let finished = false;
        const heartbeat = setInterval(() => {
          if (!finished) {
            try { controller.enqueue(encoder.encode(" ")); } catch { /* 流已关闭 */ }
          }
        }, 3000);
        runImageGeneration(input)
          .then(({ status, body }) => {
            controller.enqueue(encoder.encode("\n" + IMAGE_STREAM_RESULT_MARKER + JSON.stringify({ httpStatus: status, ...body })));
          })
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            try {
              controller.enqueue(encoder.encode("\n" + IMAGE_STREAM_RESULT_MARKER + JSON.stringify({ httpStatus: 502, error: message })));
            } catch { /* 流已关闭 */ }
          })
          .finally(() => {
            finished = true;
            clearInterval(heartbeat);
            try { controller.close(); } catch { /* 已关闭 */ }
          });
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  const { status, body } = await runImageGeneration(input);
  return NextResponse.json(body, { status });
}
