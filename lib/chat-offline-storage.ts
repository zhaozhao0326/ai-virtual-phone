import { loadChatSessions } from "./chat-storage";
import { formatChatTimestamp } from "./llm-prompt-assembler";
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";

const CHAT_OFFLINE_TURNS_PREFIX = "ai_phone_chat_offline_turns:";
registerDynamicPrefix(CHAT_OFFLINE_TURNS_PREFIX);

export type ChatOfflineTurn = {
    id: string;
    sessionId: string;
    userContent: string;
    assistantContent: string;
    summary: string;
    summaryTag: string;
    rawText?: string;
    reasoningText?: string; // 模型思维链（reasoning/CoT）内容
    /** 线下状态栏：[状态栏]...[/状态栏] 块的原文（未启用状态栏时为空）。
     *  单独存，渲染时交给 CustomStatusFrame，正文里不出现。 */
    statusRaw?: string;
    /** 线下「经典画面」：用户点「生成当下经典画面」后，AI 把这一刻定格成的图。
     *  只存 IndexedDB 资源 id（不存巨大 base64），渲染时再懒加载；与锁脸参考图同套机制。 */
    imageAssetId?: string;
    /** 定格这一帧时导演写出的画面提示词（仅用于展示/下载命名，不参与剧情摘要）。 */
    framePrompt?: string;
    createdAt: string;
};

export type ChatOfflineProjectionEntry = {
    id: string;
    sessionId: string;
    groupSessionId?: string;
    timestamp: string;
    content: string;
};

export type ParsedOfflineResponse = {
    rawText: string;
    content: string;
    summary: string;
    summaryTag: string;
    /** [状态栏]...[/状态栏] 块原文，已从 content 里剥离；未启用时为空串 */
    statusRaw: string;
    /** 自动加入判定：模型在回复里用 [join:角色名] 标记应加入在场集合的角色名 */
    pendingJoins?: string[];
    /** 自动加入判定：模型用 [leave:角色名] 标记应离场的角色名 */
    pendingLeaves?: string[];
    /** 自动加入建议：模型认为此刻合适但该角色未开白名单，用 [suggest:角色名] 提出（仅建议，不会自动拉入，供 UI 给温柔提示） */
    pendingSuggests?: string[];
};

function storageKey(sessionId: string): string {
    return `${CHAT_OFFLINE_TURNS_PREFIX}${sessionId}`;
}

function createTurnId(): string {
    return `offline_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeTurn(value: unknown): ChatOfflineTurn | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Partial<ChatOfflineTurn>;
    if (typeof item.id !== "string" || typeof item.sessionId !== "string") return null;
    if (typeof item.userContent !== "string" || typeof item.assistantContent !== "string") return null;
    if (typeof item.createdAt !== "string") return null;
    return {
        id: item.id,
        sessionId: item.sessionId,
        userContent: item.userContent,
        assistantContent: item.assistantContent,
        summary: typeof item.summary === "string" ? item.summary : "",
        summaryTag: typeof item.summaryTag === "string" && item.summaryTag.trim() ? item.summaryTag.trim() : "summary",
        rawText: typeof item.rawText === "string" ? item.rawText : undefined,
        statusRaw: typeof item.statusRaw === "string" ? item.statusRaw : undefined,
        imageAssetId: typeof item.imageAssetId === "string" ? item.imageAssetId : undefined,
        framePrompt: typeof item.framePrompt === "string" ? item.framePrompt : undefined,
        createdAt: item.createdAt,
    };
}

export function loadChatOfflineTurns(sessionId: string): ChatOfflineTurn[] {
    try {
        const raw = kvGet(storageKey(sessionId));
        const parsed = raw ? JSON.parse(raw) as unknown : [];
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeTurn)
            .filter((turn): turn is ChatOfflineTurn => Boolean(turn))
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch {
        return [];
    }
}

export function saveChatOfflineTurns(sessionId: string, turns: ChatOfflineTurn[]): void {
    const normalized = turns
        .map(normalizeTurn)
        .filter((turn): turn is ChatOfflineTurn => Boolean(turn))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    kvSet(storageKey(sessionId), JSON.stringify(normalized));
}

export function clearChatOfflineTurns(sessionId: string): void {
    kvRemove(storageKey(sessionId));
}

export function appendChatOfflineTurn(input: {
    sessionId: string;
    userContent: string;
    assistantContent: string;
    summary: string;
    summaryTag: string;
    rawText?: string;
    reasoningText?: string;
    statusRaw?: string;
    imageAssetId?: string;
    framePrompt?: string;
}): ChatOfflineTurn {
    const turn: ChatOfflineTurn = {
        id: createTurnId(),
        sessionId: input.sessionId,
        userContent: input.userContent,
        assistantContent: input.assistantContent,
        summary: input.summary,
        summaryTag: input.summaryTag.trim() || "summary",
        rawText: input.rawText,
        reasoningText: input.reasoningText,
        statusRaw: input.statusRaw,
        imageAssetId: input.imageAssetId,
        framePrompt: input.framePrompt,
        createdAt: new Date().toISOString(),
    };
    saveChatOfflineTurns(input.sessionId, [...loadChatOfflineTurns(input.sessionId), turn]);
    return turn;
}

export function updateChatOfflineTurn(
    sessionId: string,
    turnId: string,
    patch: Partial<Pick<ChatOfflineTurn, "userContent" | "assistantContent" | "summary" | "summaryTag" | "rawText" | "reasoningText" | "statusRaw" | "imageAssetId" | "framePrompt">>,
): ChatOfflineTurn | null {
    let updated: ChatOfflineTurn | null = null;
    const turns = loadChatOfflineTurns(sessionId).map((turn) => {
        if (turn.id !== turnId) return turn;
        updated = {
            ...turn,
            ...patch,
            summaryTag: patch.summaryTag?.trim() || turn.summaryTag || "summary",
        };
        return updated;
    });
    if (updated) saveChatOfflineTurns(sessionId, turns);
    return updated;
}

export function deleteChatOfflineTurn(sessionId: string, turnId: string): ChatOfflineTurn[] {
    const next = loadChatOfflineTurns(sessionId).filter((turn) => turn.id !== turnId);
    saveChatOfflineTurns(sessionId, next);
    return next;
}

export function deleteChatOfflineTurnsFrom(sessionId: string, turnId: string): ChatOfflineTurn[] {
    const turns = loadChatOfflineTurns(sessionId);
    const idx = turns.findIndex((turn) => turn.id === turnId);
    if (idx < 0) return turns;
    const next = turns.slice(0, idx);
    saveChatOfflineTurns(sessionId, next);
    return next;
}

function compactProjectionText(text: string, maxLen: number): string {
    const plain = text
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/[#>*_`-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!plain) return "";
    return plain.length > maxLen ? `${plain.slice(0, maxLen)}...` : plain;
}

export function loadChatOfflineProjectionEntries(
    characterId: string,
    options?: { afterTimestamp?: string; excludeSessionId?: string },
): ChatOfflineProjectionEntry[] {
    // v1.7.170：被邀请进别人的线下场景后「没有记忆」的根因在这里。
    // 旧实现只认 session.contactId === characterId（1:1）或群成员 participantIds，
    // 而「在 A 的单聊线下里把 C 邀请进来」是 A 的会话 + session.offlineParticipants=[A,C]，
    // C 既不是 contactId 也不是群成员 → 这段线下时光对 C 完全不存在，
    // 回到 C 自己的线下聊天时当然还停在「等你吃饭」。
    // 修法：非群会话里，只要 offlineParticipants 含该角色，就把这段场景投影给它；
    // 并在文本里标注「你当时也在场」，避免它误以为自己单独和用户相处。
    const invitedSceneSessions = new Set<string>();
    const sessions = loadChatSessions().filter((session) => {
        if (session.id === options?.excludeSessionId) return false;
        if (session.isGroup) return session.participantIds?.includes(characterId);
        if (session.contactId === characterId) return true;
        const offlineParts = Array.isArray(session.offlineParticipants) ? session.offlineParticipants : [];
        if (offlineParts.includes(characterId)) {
            invitedSceneSessions.add(session.id);
            return true;
        }
        return false;
    });

    const entries: ChatOfflineProjectionEntry[] = [];
    for (const session of sessions) {
        for (const turn of loadChatOfflineTurns(session.id)) {
            if (options?.afterTimestamp && turn.createdAt <= options.afterTimestamp) continue;
            const summaryText = compactProjectionText(turn.summary, 500);
            if (!summaryText) continue;
            const ts = formatChatTimestamp(turn.createdAt);
            const invited = invitedSceneSessions.has(session.id);
            entries.push({
                id: `chat_offline_projection_${turn.id}_${characterId}`,
                sessionId: session.id,
                ...(session.isGroup ? { groupSessionId: session.id } : {}),
                timestamp: turn.createdAt,
                content: `[事件 ${ts}] ${invited ? "（你当时也在场）" : ""}${summaryText}`,
            });
        }
    }

    return entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function escapeTagName(tag: string): string {
    return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractXmlField(rawText: string, tags: string[]): string {
    const candidates = tags
        .map((tag) => tag.trim())
        .filter(Boolean)
        .filter((tag, index, list) => list.indexOf(tag) === index);
    for (const tag of candidates) {
        const escaped = escapeTagName(tag);
        const match = rawText.match(new RegExp(`<${escaped}>([\\s\\S]*?)</${escaped}>`, "i"));
        const content = match?.[1]?.trim();
        if (content) return content;
    }
    return "";
}

function stripXmlField(rawText: string, tag: string): string {
    if (!tag.trim()) return rawText;
    const escaped = escapeTagName(tag.trim());
    return rawText.replace(new RegExp(`<${escaped}>[\\s\\S]*?</${escaped}>`, "gi"), "").trim();
}

/**
 * 线下模式标签兜底清洗：即使模型违规输出线上图片协议，也不要让它以文本形式污染正文。
 * 删除 [照片:...]（含使用/不使用参考图两种写法）和 [相册]...[/相册] 块。
 */
function stripOfflineImageTags(text: string): string {
    return text
        .replace(/\[照片[：:]使用参考图[：:][^\]]+\]/g, "")
        .replace(/\[照片[：:]不使用参考图[：:][^\]]+\]/g, "")
        .replace(/\[照片[：:][^\]]+\]/g, "")
        .replace(/\[相册\][\s\S]*?\[\/相册\]/g, "")
        // 只压缩行内连续空格/制表符，保留换行与段落空行，防止线下模式正文融成一团
        .replace(/[ \t]{2,}/g, " ")
        .trim();
}

export function parseOfflineResponse(rawText: string, summaryTag: string): ParsedOfflineResponse {
    const trimmed = rawText.trim();
    const effectiveSummaryTag = summaryTag.trim() || "summary";
    const summary = extractXmlField(trimmed, [effectiveSummaryTag, "summary"]);
    const content = stripOfflineImageTags(
        extractXmlField(trimmed, ["content"])
        || stripXmlField(stripXmlField(trimmed, effectiveSummaryTag), "summary"),
    );
    // 状态栏：契约要求模型用 [状态栏]...[/状态栏] 包一块结构化数据，
    // 必须摘出来交给 CustomStatusFrame 渲染，不能留在正文里当文字显示。
    // 兼容模型把它写在 <content> 内或 XML 外两种情况，所以正文匹配不到时回退到整段原文。
    const statusMatch = content.match(/\[状态栏\]([\s\S]*?)\[\/状态栏\]/)
        || trimmed.match(/\[状态栏\]([\s\S]*?)\[\/状态栏\]/);
    const statusRaw = statusMatch?.[1]?.trim() || "";
    const cleanedContent = statusRaw
        ? content.replace(/\[状态栏\][\s\S]*?\[\/状态栏\]/g, "")
        : content;
    // 自动加入判定标记：[join:角色名] / [leave:角色名] 可能写在正文内或正文外，
    // 无论哪种都要从展示正文里剥掉，只留给调用方做在场集合增减。
    const contentWithoutJoinMarks = cleanedContent
        .replace(/^\s*\[join:\s*[^\]\n]+?\s*\]\s*$/gm, "")
        .replace(/^\s*\[leave:\s*[^\]\n]+?\s*\]\s*$/gm, "")
        .replace(/^\s*\[suggest:\s*[^\]\n]+?\s*\]\s*$/gm, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    // 自动加入判定标记：[join:角色名] / [leave:角色名]（不影响正文/摘要，仅给调用方做在场集合增减）
    const pendingJoins = [...trimmed.matchAll(/\[join:\s*([^\]\n]+?)\s*\]/g)].map(m => m[1].trim()).filter(Boolean);
    const pendingLeaves = [...trimmed.matchAll(/\[leave:\s*([^\]\n]+?)\s*\]/g)].map(m => m[1].trim()).filter(Boolean);
    // 自动加入建议标记：[suggest:角色名]（不自动拉入，仅给 UI 提示用户「差一步就能让 TA 进场」）
    const pendingSuggests = [...trimmed.matchAll(/\[suggest:\s*([^\]\n]+?)\s*\]/g)].map(m => m[1].trim()).filter(Boolean);
    return {
        rawText: trimmed,
        content: contentWithoutJoinMarks,
        summary: summary.trim(),
        summaryTag: effectiveSummaryTag,
        statusRaw,
        pendingJoins: pendingJoins.length ? pendingJoins : undefined,
        pendingLeaves: pendingLeaves.length ? pendingLeaves : undefined,
        pendingSuggests: pendingSuggests.length ? pendingSuggests : undefined,
    };
}
