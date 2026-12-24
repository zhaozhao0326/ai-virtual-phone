"use client";

import { forwardRef, Fragment, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChatSession, ChatMessage, DirectorMessage, CHAT_APP_SETTINGS_UPDATED_EVENT, CHAT_INITIAL_VISIBLE_MESSAGE_COUNT, CHAT_LOAD_MORE_MESSAGE_COUNT, CHAT_REQUEST_REPLY_EVENT, loadChatAppSettings, loadChatMessages, loadChatContacts, loadChatSessions, saveChatSessions, pushChatMessage, updateChatMessage, deleteChatMessage, deleteChatMessagesFrom, deleteChatMessagesByIds, retractChatMessage, editChatMessage, updateMessageMediaData, replaceResponseBatchWithParts, replaceGroupResponseRound, isReadingDiscussMessage, isSystemInstructionMessage, createResponseBatchId, createResponseRoundId, getLatestStateValues, getLatestCharacterStateValues, compareChatMessages, getOfflineParticipants, updateOfflineParticipants, updateOfflineFrameIncludeSelf, resolveOfflineParticipantChanges, updateChatSession, getChatSessionById } from "@/lib/chat-storage";
import type { StateValue } from "@/lib/chat-storage";
import { appendCheckPhoneUserPhoto, USER_CLASSIC_FRAMES_ALBUM_ID, USER_CLASSIC_FRAMES_ALBUM_TITLE, USER_TEXT_PHOTO_ALBUM_ID, USER_TEXT_PHOTO_ALBUM_TITLE } from "@/lib/checkphone-user-photos";
import { parseStateValues, mergeStateValues } from "@/lib/state-value-parser";
import { parseAIResponse, CREATE_GROUP_TAG_RE, ADD_FRIEND_TAG_RE, SCHEDULE_UPDATE_TAG_RE, MEETING_INVITE_TAG_RE, parseMeetingInvite, type ParsedMeetingInvite, type ParsedMessagePart } from "@/lib/rich-message-parser";
import { applyScheduleUpdateForCharacter } from "@/lib/calendar-storage";
import { isKnownStickerLabel } from "@/lib/sticker-data";
import { translateReasoningText } from "@/lib/reasoning-translate";
import { sanitizeHandGestures } from "@/lib/image-frame-spec";
import { MessageBubble, MediaDetailModal, prewarmStickerCache, BilingualTextBlock, isStandaloneHtmlPreviewContent, normalizeTextBubbleContent } from "./message-bubble";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { PhotoInputModal, VoiceRecordModal, RedPacketModal, LocationInputModal, SystemInstructionModal } from "./rich-input-modals";
import { EmojiPanel, StickerPanel } from "./emoji-panel";
import { StickerSearchSuggest } from "./sticker-search-suggest";
import { StateValuesPanel } from "./state-values-panel";
import { generateChatCompletion, generateOfflineChatCompletion, flattenCompletionResult, ChatEngineError } from "@/lib/chat-engine";
import { generateDirectorReply } from "@/lib/director-engine";
import { formatOfflineTurnXml as formatOfflineTurnXmlShared, buildOfflinePromptHistory as buildOfflinePromptHistoryShared } from "@/lib/offline-prompt-builder";
import { getStatusRegionConfig, isCustomStatusRegionActive, resolveOfflineRenderHtml, STATUS_REGION_UPDATED_EVENT } from "@/lib/chat-status-region";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { ChatLoveLetterNotice } from "@/components/chat/love-letter-notice";
import { OfflineSpeechControls } from "@/components/chat/offline-speech-button";
import { sendBrowserNotification } from "@/lib/browser-notification";
import { dispatchChatMessageNotice } from "@/lib/chat-notification-events";
import { shouldSendChatInputOnEnter } from "@/lib/chat-input-keyboard";
import { useChatBottomReserve } from "./use-chat-bottom-reserve";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import { createPortal } from "react-dom";

import { loadCharacters } from "@/lib/character-storage";
import { getCharacterWorldGroup } from "@/lib/character-world-storage";
import { Character } from "@/lib/character-types";
import { loadCustomAppChatPlusActions, type RegisteredCustomAppChatPlusAction } from "@/lib/custom-app-chat-directives";
import { CUSTOM_APPS_UPDATED_EVENT, getInstalledCustomApp } from "@/lib/custom-app-storage";
import { toCustomAppIconId, type InstalledCustomApp } from "@/lib/custom-app-types";
import { CustomAppRunner } from "@/components/app-market/custom-app-runner";
import { CustomAppForegroundBoundary } from "@/components/app-market/custom-app-failure";

import { ChatSettingsPanel } from "./chat-settings-panel";
import { VoiceCallScreen } from "./voice-call-screen";
import { VideoCallScreen } from "./video-call-screen";
import { GroupCallScreen } from "./group-call-screen";
import { TransferTargetModal } from "./transfer-target-modal";
import { GiftPickerModal } from "./gift-picker-modal";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import { deleteWeixinCloudMessagesFromCloud } from "@/lib/weixin-cloud-sync";
import { loadApiConfigs, loadBindingConfig, loadRegexes, resolveBinding, resolveUserIdentity, resolveWorldIdForGroup } from "@/lib/settings-storage";
import { generateGroupChatCompletion, generateGroupOfflineChatCompletion, parseGroupChatResponse, buildEditableGroupRoundText } from "@/lib/group-chat-engine";
import { appendChatOfflineTurn, deleteChatOfflineTurn, deleteChatOfflineTurnsFrom, loadChatOfflineTurns, parseOfflineResponse, saveChatOfflineTurns, updateChatOfflineTurn, type ChatOfflineTurn } from "@/lib/chat-offline-storage";
import { recordOfflineSceneToMemory } from "@/lib/chat-offline-memory";
import { extractGroupBubbles, realizeOfflineTurnsToGroup, type ExtractedBubble } from "@/lib/group-offline-realize";
import { applyDisplayRegex, applyEditRegex } from "@/lib/llm-prompt-assembler";
import { scheduleFollowUp, cancelFollowUp, cancelBackgroundGeneration, isBackgroundReplyGenerating } from "@/lib/follow-up-service";
import { useKeyboardDismissAutoSend } from "@/components/chat/use-keyboard-dismiss-auto-send";
import { cancelBailoutKey } from "@/lib/push-bailout-client";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import { addFriendRequest, getPendingFriendRequests, dispatchFriendRequestUpdated } from "@/lib/friend-request-storage";
import type { UserIdentity } from "@/components/settings/user-identity";
import { AlertCircle, Blocks, Bookmark, Camera, Check, Trash2, User, ChevronLeft, ChevronRight, Clapperboard, Clock, Gift, Languages, Loader2, MoreHorizontal, X } from "lucide-react";
import { setDebugChatState } from "@/lib/debug-store";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { setChatActive } from "@/lib/music-action-queue";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { findPlayableMatch, getNeteaseLyrics, getNeteaseSongDetail } from "@/lib/music-service";
import { approveMemoryWriteRequest } from "@/lib/tool-executor";
import type { MemoryWriteRequest, ToolResult } from "@/lib/tool-executor";
import { formatChatUiTime } from "@/lib/chat-time";
import { parseActionTags } from "@/lib/action-parser";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { creditWalletBalance, payWithWalletBalance } from "@/lib/wallet-storage";
import { loadDeliveredShoppingGifts, type ShoppingGiftCandidate } from "@/lib/shopping-gift-utils";
import { settleShoppingPaymentRequest } from "@/lib/shopping-payment-request";
import type { RegexConfig } from "@/lib/settings-types";
import { MacroEngine } from "@/lib/macro-engine";
import {
    createPendingChatGeneratedImageData,
    generateAndApplyChatGeneratedImage,
    isPendingChatGeneratedImageMessage,
} from "@/lib/generated-image-retry";
import { generateImageFromConfiguredApi, normalizeReferenceImageForEdit, generatedImageFilename } from "@/lib/image-generation-service";
import { loadImageGenerationSettings } from "@/lib/settings-storage";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { simpleLLMCall } from "@/lib/api-helpers";
import { TextPhotoModal, type TextPhotoParticipant } from "./rich-input-modals";
import { scrollElementWithinContainer } from "@/lib/dom-scroll";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import { ChatScreenEffectOverlay, type ActiveScreenEffect } from "./chat-screen-effect";
import {
    formatChatDiceResultMessage,
    isDiceOnlyMessage,
    matchChatScreenEffectRule,
    rollChatDiceFace,
} from "@/lib/chat-screen-effects";
import { abortableDelay, throwIfAborted } from "@/lib/abort-utils";
import { GROUP_SELF_KEY, getGroupOwnerKey, canGroupAdminAct, applyGroupAdminAction, applyAIProactiveGroupCreate, buildGroupAdminNoticeText, getGroupMemberDisplayName, getGroupMuteRemainingMs, getGroupRole, isGroupMuted, formatMuteRemainingLabel, resolveGroupMemberKeyByName, type GroupAdminAction } from "@/lib/group-admin";
import { extractTextToolDirectiveText } from "@/lib/text-tool-protocol";
import { emitChatPluginEvent, getChatPluginHookBus, runChatPluginTransform } from "@/lib/chat-plugin-hooks";
import { CHAT_PLUGIN_TOAST_EVENT, getChatPluginRuntime } from "@/lib/chat-plugin-runtime";
import { ChatPluginSlot } from "@/components/chat/chat-plugin-slot";
import { buildEmotionChipText } from "@/lib/character-emotion";

// ── v1.5.11 性别词提取：Character 没有独立 gender 字段，从 persona/briefPersona 里捞"男生/女生/男性/女性"作 anchor 前缀
function extractGenderHintFromPersona(persona?: string | null, briefPersona?: string | null): string | null {
    const text = `${persona ?? ""}\n${briefPersona ?? ""}`;
    if (!text.trim()) return null;
    // 优先级：男性类词 > 女性类词（避免"她和姐姐一起"误判）
    if (/(男生|男性|男\)|少年|男士|公子|先生|他(?![和跟与给])|少年感)/.test(text)) return "男生";
    if (/(女生|女性|女\)|少女|女士|小姐|姑娘|她(?![和跟与给]))/.test(text)) return "女生";
    return null;
}

// ── Call system message detection ──────────────────────────
// Call messages are stored with user/assistant role for correct prompt alternation,
// but should render as centered system notifications in the UI.
const CALL_SYS_RE = /\[我(?:向.+)?(?:发起了|挂断了|拒绝了|取消了)(?:群?(?:语音|视频)通话)/;
function isCallSysMsg(msg: ChatMessage): boolean {
    return CALL_SYS_RE.test(msg.content);
}
/** Returns the effective UI role: call messages render as "system" regardless of stored role */
const ACTION_MEDIA_TYPES = new Set(["poke", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request", "group_admin_notice"]);
// 拍一拍/群管理通知/通话留痕渲染成灰色系统小字，没有 💭 面板入口——
// 状态栏/内心独白/状态值挂上去会被显示层吞掉，挂载时必须跳过它们
function canCarryFoldedPanel(part: { content?: string; mediaType?: ChatMessage["mediaType"] }): boolean {
    if (part.mediaType === "poke" || part.mediaType === "group_admin_notice") return false;
    return !CALL_SYS_RE.test(part.content || "");
}
function uiRole(msg: ChatMessage): string {
    if (msg.role === "system" || ACTION_MEDIA_TYPES.has(msg.mediaType || "")) return "system";
    if (isCallSysMsg(msg)) return "system";
    return msg.role;
}

function isChatRoomElementVisible(element: HTMLElement | null): boolean {
    if (!element || !element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
}

function splitOfflineParagraphs(text: string): string[] {
    const normalized = text.replace(/\r\n?/g, "\n").trim();
    if (!normalized) return [];
    const splitPlainText = (value: string) => value
        .split(/\n\s*\n+/)
        .map(part => part.trim())
        .filter(Boolean);

    const parts: string[] = [];
    const fenceRx = /(^|\n)([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?\n[ \t]*\3(?=\n|$)/g;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = fenceRx.exec(normalized)) !== null) {
        const fenceStart = match.index + match[1].length;
        const before = normalized.slice(cursor, fenceStart);
        parts.push(...splitPlainText(before));

        const fencedBlock = normalized.slice(fenceStart, fenceRx.lastIndex).trim();
        if (fencedBlock) parts.push(fencedBlock);
        cursor = fenceRx.lastIndex;
    }

    parts.push(...splitPlainText(normalized.slice(cursor)));
    return parts;
}

function hasOfflineHtmlPreview(text: string): boolean {
    return splitOfflineParagraphs(text).some(part => isStandaloneHtmlPreviewContent(part));
}

const OfflineAssistantTextBlock = memo(function OfflineAssistantTextBlock({
    text,
    defaultExpanded,
}: {
    text: string;
    defaultExpanded: boolean;
}) {
    const paragraphs = useMemo(() => splitOfflineParagraphs(text), [text]);
    if (paragraphs.length <= 1) {
        return <BilingualTextBlock text={text} mode="markdown" defaultExpanded={defaultExpanded} htmlFrameVariant="offline" />;
    }
    return (
        <div className="chat-offline-paragraph-stack">
            {paragraphs.map((paragraph, index) => (
                <div className="chat-offline-paragraph" key={`${index}-${paragraph.slice(0, 16)}`}>
                    <BilingualTextBlock text={paragraph} mode="markdown" defaultExpanded={defaultExpanded} htmlFrameVariant="offline" />
                </div>
            ))}
        </div>
    );
});

const CHAT_VISUAL_MEDIA_TYPES = new Set([
    "sticker",
    "dice",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "contact_card",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "app_card",
    "audio",
    "video",
    "quote",
    "media_file",
]);

const WEIXIN_CLOUD_DELETE_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
        promise.then(
            value => {
                window.clearTimeout(timer);
                resolve(value);
            },
            error => {
                window.clearTimeout(timer);
                reject(error);
            },
        );
    });
}

function getWeixinCloudDeleteTargetCount(messages: ChatMessage[]): number {
    const targets = new Set<string>();
    for (const message of messages) {
        const sync = message.cloudSync;
        if (sync?.source !== "weixin-cloud") continue;
        if (!sync.botId || !sync.externalId) continue;
        targets.add(`${sync.botId}\u0000${sync.externalId}`);
    }
    return targets.size;
}

const CHAT_MEDIA_BUBBLE_TYPES = new Set([
    "sticker",
    "dice",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "contact_card",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "app_card",
    "media_file",
]);

const STANDALONE_CARD_BUBBLE_STYLE = {
    background: "transparent",
    border: "none",
    boxShadow: "none",
    backdropFilter: "none",
    WebkitBackdropFilter: "none",
    padding: 0,
    overflow: "visible",
} as const;

function getChatFlowVisibleContent(msg: ChatMessage, displayContent?: string): string {
    return normalizeTextBubbleContent(displayContent ?? msg.content);
}

function isChatVisualMedia(msg: ChatMessage): boolean {
    return !!msg.mediaType && CHAT_VISUAL_MEDIA_TYPES.has(msg.mediaType);
}
/** 思维链触发条的单行摘要：取首个非空行并剥离 markdown 标记（**、`、# 等），避免星号原样显示 */
function reasoningPreviewLine(text: string): string {
    for (const rawLine of text.split("\n")) {
        const line = rawLine
            .replace(/```+/g, "")
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/__([^_]+)__/g, "$1")
            .replace(/\*([^*]+)\*/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/^\s*#{1,6}\s+/, "")
            .replace(/^\s*>\s+/, "")
            .replace(/^\s*[-*+]\s+/, "")
            .replace(/[*`]+/g, "")
            .trim();
        if (line) return line;
    }
    return "思考过程";
}

function isHiddenChatFlowMessage(msg: ChatMessage, displayContent?: string): boolean {
    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return true;
    return !isChatVisualMedia(msg)
        && !getChatFlowVisibleContent(msg, displayContent)
        && uiRole(msg) !== "system"
        && !msg.statusPanel
        && !msg.innerMonologue
        && !msg.reasoningText;
}

// ── Background generation tracking ──────────────────────────
const GENERATING_PREFIX = "chat-generating:";
const CHAT_BG_COMPLETE = "chat-bg-complete";
const CHAT_OFFLINE_MODE_PREFIX = "chat-offline-mode:";
const CHAT_THEATER_MODE_PREFIX = "chat-theater-mode:";
const GENERATING_LOCK_TTL_MS = 5 * 60 * 1000;
const OFFLINE_INITIAL_LOAD = 10;
const OFFLINE_LOAD_MORE_COUNT = 10;

// v1.7.116：线下「定格这一帧」的固定摄影规格。
// 为什么要有这层：AI 导演总结只是一段文字描述，模型（尤其 gpt-image 走 /images/edits 带参考图时）
// 会默认套用参考图那种「两人并排正脸、一起看镜头」的合影构图——这就是「明明是搂着聊天，出来像摆拍」的根因。
// 这段规格是确定性执行的硬约束（不依赖导演是否写全），只作用于定格，不影响角色发图/自拍（自拍本来就该看镜头）。
//
// 为什么故意写成英文：这段会和中文描述一起进 /api/image-generation，服务端会把**含中文的片段**逐段机翻，
// 「越肩视角」「焦平面」这类摄影术语一翻就废，构图约束等于白写。纯英文片段服务端原样保留不翻译，
// 所以英文既最准、又省掉十几次翻译请求（生图前少等好几秒）。前置的半角逗号确保它和中文描述分成两段。
const OFFLINE_FRAME_SPEC_COMMON = [
    ", cinematic film still, candid photographic moment rather than a posed group photo; ",
    "NOBODY looks at the camera, no front-facing symmetrical lineup, every gaze falls on the other person, on their own hands, or on something inside the scene; ",
    "light comes from the upper side of the frame (window light or a warm lamp, 3200-4200K), clear light-to-shadow contrast, a cool rim light along one edge, small catchlights in the eyes; ",
    "realistic skin with subtle specular highlights, hair edges catching the light, natural fabric folds, believable bedding, textiles and props; ",
    // v1.7.138：手部单独一层硬约束。原先只有一句「手和手指自然、解剖正确」，压不住「抓脸/捏下颌/探入发间」
    // 这类多关节手势——模型会画成「五指当梳子」（拇指不对立）、手指根部粘连拉长、手腕悬空接不上前臂、
    // 手比脸还大。这一层的每一条都对应一种实测失败模式。
    "hands must be anatomically exact: exactly five digits on each hand, the thumb clearly opposed and visible on the opposite side of whatever the hand holds, grips or cups; fingers must not merge, elongate, duplicate or bend backwards; a hand must never be larger than the face it touches, and every wrist must connect visibly to a forearm — no disembodied, floating or extra hand; keep hands relaxed and slightly curled instead of splayed with all fingers spread wide; if a hand is mostly hidden by bedding, fabric or another body, draw only the visible part rather than inventing a whole hand; ",
    // v1.7.135：遮挡 + 解剖铁律。原先只写了「手和手指要自然正确」，没约束「被遮挡物的形状」，
    // 模型会把「裹在被子里只露头」画成一坨有肩线/胸廓的变形身体（用户实测的典型失败）。
    // 这段是纯约束、不动机位与光影，所以不会改变已经满意的构图风格。
    "anatomy and occlusion must stay physically correct: every limb clearly attached and plausibly placed, no extra limbs, no merged, floating or duplicated hands, no twisted joints, real human proportions; ",
    "when a body is wrapped in a quilt, blanket, duvet or loose clothing, the fabric must read as fabric — soft thick folds and a believable bundle shape — the covered body must NOT show through as a bulging or distorted torso, no shoulder line, chest shape or waist silhouette poking out of the wrapping; only the head and the skin the scene actually exposes are visible, and the visible parts must join up into one anatomically plausible body; ",
    "35mm cinema lens, shallow depth of field with soft bokeh, fine film grain, professional color grading, full framing with nobody cropped, ultra detailed, 8k",
].join("");

// v1.7.148：线上生图专用电影感规格。
// 线下定格的 buildOfflineFrameSpec 写了「NOBODY looks at the camera / rather than posing for the lens」——
// 那是线下抓拍专用，按铁律绝不进线上发图链路（线上群照/自拍本来就该看镜头，强套会让人不望镜头、构图诡异）。
// 所以线上单独做一份：只取质量/光线/皮肤/解剖/遮挡/8k 胶片感这些「提升质感」的部分，去掉不看镜头约束，
// 并加一句中性构图提示（避免僵硬一字排开），让群照既电影感又不别扭。同样纯英文，避免被机翻改废。
const ONLINE_CINEMATIC_SPEC = [
    ", cinematic film still, natural and lively composition with gentle depth variation rather than a flat rigid row; ",
    "light comes from the upper side of the frame (window light or a warm lamp, 3200-4200K), clear light-to-shadow contrast, a cool rim light along one edge, small catchlights in the eyes; ",
    "realistic skin with subtle specular highlights, hair edges catching the light, natural fabric folds, believable textiles and props; ",
    "hands must be anatomically exact: exactly five digits on each hand, the thumb clearly opposed and visible on the opposite side of whatever the hand holds, grips or cups; fingers must not merge, elongate, duplicate or bend backwards; a hand must never be larger than the face it touches, and every wrist must connect visibly to a forearm — no disembodied, floating or extra hand; keep hands relaxed and slightly curled instead of splayed with all fingers spread wide; if a hand is mostly hidden by fabric or another body, draw only the visible part rather than inventing a whole hand; ",
    "anatomy and occlusion must stay physically correct: every limb clearly attached and plausibly placed, no extra limbs, no merged, floating or duplicated hands, no twisted joints, real human proportions; ",
    "when a body is wrapped in a quilt, blanket, duvet or loose clothing, the fabric must read as fabric — soft thick folds and a believable bundle shape — the covered body must NOT show through as a bulging or distorted torso, no shoulder line, chest shape or waist silhouette poking out of the wrapping; only the head and the skin the scene actually exposes are visible, and the visible parts must join up into one anatomically plausible body; ",
    "35mm cinema lens, shallow depth of field with soft bokeh, fine film grain, professional color grading, full framing with nobody cropped, ultra detailed, 8k",
].join("");

// 双人：重点是「朝向彼此」与前后层次，专门反制并排正脸。
const OFFLINE_FRAME_SPEC_TWO = [
    ", camera at a three-quarter over-the-shoulder angle slightly from the side, one person in the near foreground softly out of focus and the other in the focal plane, clear front-to-back layering; ",
    "their bodies angled toward each other, never standing side by side facing the lens; the physical relationship shown honestly (an arm around the shoulder or waist, leaning into the crook of a neck, looking down at the person in the arms)",
].join("");
// 单人：没有第二个人时，用环境和视线方向补足画面层次。
const OFFLINE_FRAME_SPEC_SOLO = [
    ", camera at a slight three-quarter angle, the person placed on a rule-of-thirds line with the body turned half away, gaze directed at one specific thing inside the scene (the window, what is in their hand, the doorway), a layer of soft foreground bokeh",
].join("");
// 亲密姿态（搂抱/依偎/躺在一起）：改从侧后方 45 度越肩拍。
// 这类剧情正面拍必然退化成「并排合影」；越肩机位能让「谁搂着谁、谁在看谁」一眼看清。
const OFFLINE_FRAME_SPEC_INTIMATE = [
    ", camera from behind the shoulder at about 45 degrees: the nearer person is seen over the back of their shoulder with only the profile of the face showing, the other person is held in the embrace facing deeper into the frame and tilting their head up to look at him, both profiles and the line of sight clearly readable; ",
    "the intimate pose rendered as described in the story, one arm wrapped around the other from behind, chin near the top of the other's head, the other leaning in naturally instead of stiffly",
].join("");
// 三人及以上（群聊线下）：同样的反摆拍约束，但措辞不能再写「一人在前景、另一人在焦平面」。
const OFFLINE_FRAME_SPEC_GROUP = [
    ", camera at a three-quarter angle with clear front-to-back layering, people placed across the frame at different depths instead of lining up shoulder to shoulder, each one focused on what is happening in the scene rather than posing for the lens, the nearest figure softly out of focus in the foreground",
].join("");
// 动作关键词：命中即切「越肩亲密机位」。只在双人时生效（单人走 solo，三人以上走 group）。
const OFFLINE_FRAME_INTIMATE_RE = /(搂|抱住|抱紧|抱着|拥抱|揽|拥在|靠在|靠进|靠向|依偎|怀里|怀中|躺在|躺进|枕|贴在|贴进|相依|膝上|腿上|吻|亲吻|拥吻|啵)/;
function buildOfflineFrameSpec(mode: "solo" | "pair" | "intimate" | "group"): string {
    const body = mode === "solo" ? OFFLINE_FRAME_SPEC_SOLO
        : mode === "intimate" ? OFFLINE_FRAME_SPEC_INTIMATE
            : mode === "group" ? OFFLINE_FRAME_SPEC_GROUP
                : OFFLINE_FRAME_SPEC_TWO;
    return `${OFFLINE_FRAME_SPEC_COMMON}${body}`;
}

// v1.7.141：导演提示词改为「人数感知」。
// 原先写死「两人」，群聊多人场景导演只会突出主角、把其余人画成背景板贴图。
// 现在按实际在场名单与人数动态生成「单人 / 双人 / 群像」三类要求，多人时强制群像。
function buildDirectorSystem(castNames: string[], userName: string): string {
    const n = Math.max(1, castNames.length);
    const peopleLine =
        n <= 1 ? `画面中只有 ${castNames[0] || "对方"} 一个人`
            : n === 2 ? `画面中是 ${castNames[0]} 与 ${castNames[1]} 两人`
                : `画面中共有 ${n} 人同框，依次是：${castNames.join("、")}`;
    const bodyLine =
        n <= 1 ? `他/她的位置、姿态、正在做的具体动作`
            : n === 2 ? `两人的相对位置、身体朝向、正在做的具体动作（谁靠近谁、谁的手搭在谁身上），要能从文字里一眼看出他们的关系姿态`
                : `这 ${n} 人的相对位置与空间关系——每个人都要有自己清晰的肢体动作、姿态和与他人的互动或距离，不要只突出其中一两个人而把其余人画成没有动作的背景板或贴图；构图要让 ${n} 人自然分布在画面的不同深度与位置`;
    const eyeLine =
        n <= 1 ? `视线落在场景里的某一处（窗、手中的物、门口），不要看镜头`
            : `每个人的视线都要有落点——看向对方、看向手中的东西、或看向场景某处，没有人看镜头（这是抓拍不是合影）；多人时注意让不同人的视线各有去向，形成自然的视线网络而非整齐望向同一处`;
    const clothLine =
        n <= 1 ? `他/她穿什么、什么颜色与材质`
            : `${n === 2 ? "两人各" : "每人各"}穿什么、什么颜色与材质`;
    const groupExtra =
        n > 2
            ? `\n- 这是 ${n} 人群像，务必让每个人都“活”在画面里：各有动作、各有视线落点、彼此之间有真实的物理空间关系与前后景层次；严禁有人只是僵硬地并列、悬浮在背景里，或像后来贴上去的图。`
            : "";
    return [
        "你是电影分镜导演，同时负责摄影指导。下面是一条「线下剧情」的片段（用户与角色的一问一答）。",
        "请就这一条，写一段用于 AI 生图的电影感画面描述（中文）。",
        "",
        `【出场人物】${peopleLine}（共 ${n} 人）。`,
        "",
        "必须逐项写清楚（这是这段描述能被画对的关键）：",
        "1. 机位与景别：镜头在哪个角度、什么景别，谁在前景、谁在后一层。",
        `2. 身体位置与动作：${bodyLine}。手部只写「哪只手大致放在哪个位置」（例如「他一只手扶着她的脸颊」），不要细分手指的动作与角度。`,
        `3. 视线：${eyeLine}。`,
        "4. 光线：主光来自哪个方向、什么颜色温度、明暗对比怎样，边缘光落在哪一侧。",
        "5. 场景与细节：环境里具体的物件、材质、布料褶皱、空气中的浮尘或光斑。",
        `6. 服装与配饰：${clothLine}，衣料随着姿势怎么起褶皱（家居服、睡衣、外套都按剧情写实）。`,
        "7. 氛围：这一刻的情绪，用构图、距离和光影表达。",
        "",
        "写作要求：",
        "- 绝对不要描写人物五官、脸型等具体长相——脸由参考图锁定，生图时会自动贴合本人。但发型与发色要按【这一条剧情里实际写到的】来画：如果角色在对话里提到自己换了发型或发色（比如剪短、剪了、烫卷、染了什么颜色、弄了头发、换了新发型），就照剧情里描述的当下模样写进画面，不要套用角色卡里没提到的旧模样，也不要凭空编造。",
        `- 用真实姓名代指人物（${castNames.join("、")}），不要编造新名字。`,
        "- 当角色被被子、毯子或宽松衣物包裹时，只描写织物的柔软褶皱与包裹出的蓬松轮廓，绝不要描写被遮住的身体轮廓（不要写肩线、胸廓、腰线或躯干形状），被遮住的部位就让它在布料里自然隐没；",
        "- 手部接触写得越复杂，画面越容易把手画错（多指、断指、手接不上手臂都是这么来的）：如果这段剧情里出现了「手指探入发间 / 捏住下颌 / 张开的五指 / 手指扣住腰 / 指尖描摹」这类多关节复杂手势，你写画面时一律改写成安全手势——改为「手掌轻轻贴着对方脸颊、拇指自然落在下颌一侧、其余手指放松微屈」，或「一只手揽着腰 / 扶着肩」，绝不要照抄原句的复杂手姿；也不要让手挡住对方大半张脸。",
        "- 写成一个连贯的电影画面，不是分点清单，也不要出现编号。",
        "- 描写尺度放宽、自然就好：可以写亲吻（轻吻、吻额头/脸颊、双唇相贴这类亲密但非暴露的动作）、拥抱、依偎、肌肤自然相贴、居家松弛的穿着（如男生赤裸上身或仅着睡裤的居家状态、肩颈与手臂自然裸露）；只要不是直白的性行为、暴露的性器官描绘或血腥暴力，都可以如实写进画面。用光影、距离与构图承载情绪，而非直白刻画私处。",
        "- 画面描述只输出正文，不要标题、引号或编号，控制在 180 字以内。",
        `- 画面描述写完后，另起一行，用【背面留言】开头，以本条剧情里主角（${castNames[0] || "他"}）的第一人称口吻，写一句会写在这张照片背面的手写留言：贴合这一刻的心情与两人之间的感觉，像随手写下的只属于此刻的一句话，20~40 字，自然、有活人感，不要套话。只写这一句留言本身，不要标题、引号或解释。`,
        groupExtra,
    ].join("\n");
}

// v1.7.173：把导演同一次输出拆成「画面提示词」+「照片背面留言」。
// 导演被要求用【背面留言】标记分隔；这里对全角/半角、英文、冒号等变体做容错。
// 解析不到就整段当提示词、留言留空——与旧行为完全一致，绝不影响出图。
function splitDirectorFrameAndNote(raw: string): { prompt: string; note: string } {
    const text = (raw || "").trim();
    const marker = /(?:【\s*背面留言\s*】|\[\s*背面留言\s*\]|背面留言\s*[:：]|【\s*背面\s*】|photo[\s_-]*back\s*[:：]?)/i;
    const m = marker.exec(text);
    if (!m || m.index === undefined) return { prompt: text, note: "" };
    const prompt = text.slice(0, m.index).trim();
    let note = text.slice(m.index + m[0].length).trim();
    note = note.replace(/^\s*[:：]\s*/, "").replace(/^["「『']+|["」』']+$/g, "").replace(/\s+/g, " ").trim();
    return { prompt: prompt || text, note };
}

// v1.7.176：导演偶尔不按分镜格式输出，而是把输入剧情原文原样复述一遍当"提示词"。
// 照单全收会让画面画成上一段剧情（截图里"金色……青筋浮起"就是原文）。体检判据：
// 真画面描述必然带机位/光影等摄影词、且按 system 要求控制在 180 字内；剧情原文是长篇叙事。
function looksLikeStoryDump(prompt: string): boolean {
    const t = (prompt || "").trim();
    if (!t) return true;
    const cameraWords = /(机位|镜头|景别|光影|光线|光源|前景|后景|背景|构图|景深|胶片|过肩|俯拍|仰拍|特写|中景|远景|侧光|逆光|轮廓光|焦点|画面)/;
    return t.length > 200 && !cameraWords.test(t);
}

// 从圈选片段里挑带动作的句子当画面种子，避免整段照抄、也避免只取开头丢掉关键动作。
function pickExcerptSeed(text: string, limit = 120): string {
    const clean = (text || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    const sentences = clean.match(/[^。！？]+[。！？]?/g) || [clean];
    const actionRe = /(卡住|扳|攥|按住|抵|贴|揽|抚|握|拽|压|倾身|俯身|靠近|抬头|垂眸|吻|抱|扶|搭|跪|撑|捏|扣)/;
    const chosen = sentences.filter((s) => actionRe.test(s));
    const pool = chosen.length ? chosen : sentences.slice(-2);
    const out: string[] = [];
    let total = 0;
    for (const s of pool) {
        if (total + s.length > limit) {
            const rest = s.slice(0, Math.max(0, limit - total));
            if (rest) out.push(rest);
            break;
        }
        out.push(s);
        total += s.length;
    }
    return out.join("").slice(0, limit);
}

// v1.7.141：构图多样性候选库。每次定格随机抽 1–2 个机位倾向交给导演发挥，
// 打破「永远 three-quarter 沙发前坐」的习惯性单一构图。
// 注意：这些只注入给导演看的 userContent（引导思考），不进最终生图 prompt，因此不存在被机翻改坏术语的问题；
// 也只描述机位/光线/景别，绝不碰「禁看镜头」等硬约束。
const OFFLINE_FRAME_SHOT_VARIANTS: string[] = [
    "镜头从侧窗逆光切入，人物轮廓镀上一层暖色边光，室内偏暗",
    "从门口框景，前景虚化，人物落进中景纵深里",
    "低角度仰拍，天光从上方洒下，人物显得舒展放松",
    "利用镜面或玻璃反射，画面里出现一重淡淡的双重影像",
    "顺着过道或长廊的纵深构图，人物沿消失点方向分布",
    "贴近人物肩部的过肩中景，背景是生活场景的横向延展",
    "特写两人的手与交叠的衣料，表情落在焦外柔化",
    "逆光剪影处理，人物轮廓融入环境光，细节让位于情绪",
    "从楼梯上方俯拍下层空间，层高与两层楼都收入构图",
    "侧前方 45 度越肩，前景人物半挡后景，前后层次分明",
    "人物倚在窗边或栏杆上，窗外城市或夜景成为天然背景板",
    "低机位平拍，前景地面与后景墙形成稳定三角构图",
];
// 群聊多人额外可用的「场景纵深」提示，强调利用空间层次而非挤在一团。
const OFFLINE_FRAME_GROUP_SHOT_VARIANTS: string[] = [
    "利用两层楼的层高做纵深，有人在上层回廊、有人在下层活动",
    "把众人分成前后两簇，中间留出空间让画面能呼吸",
    "以沙发或长桌为中轴，人物错落地围坐或倚靠，前后景都有人",
    "让最近的人虚化成前景光斑，其余人沿纵深铺开",
];
function pickShotVariants(isGroup: boolean): string {
    const pool = isGroup
        ? [...OFFLINE_FRAME_SHOT_VARIANTS, ...OFFLINE_FRAME_GROUP_SHOT_VARIANTS]
        : OFFLINE_FRAME_SHOT_VARIANTS;
    const a = pool[Math.floor(Math.random() * pool.length)];
    let b = "";
    if (Math.random() < 0.35) {
        const rest = pool.filter((x) => x !== a);
        b = rest[Math.floor(Math.random() * rest.length)];
    }
    return [a, b].filter(Boolean).join("；");
}

// v1.7.144：线下定格的「景别」可选项。free = 导演自由构图（含随机机位多样性）；
// wide/medium/closeup = 用户显式选定，作为英文硬约束拼进最终生图 prompt（不进导演、不被机翻改坏）。
type FrameShotMode = "free" | "wide" | "medium" | "closeup";
const FRAME_SHOT_MODES: { key: FrameShotMode; label: string }[] = [
    { key: "free", label: "自由构图" },
    { key: "wide", label: "远景" },
    { key: "medium", label: "中景" },
    { key: "closeup", label: "特写" },
];
const FRAME_SHOT_MODE_SPEC: Partial<Record<FrameShotMode, string>> = {
    wide: "WIDE SHOT — full figures and the surrounding environment clearly visible, characters relatively small within the scene, strong sense of space and location, setting prominent.",
    medium: "MEDIUM SHOT — figures framed roughly from the waist up, environment partially visible, balanced subject and setting.",
    closeup: "CLOSE-UP — tightly framed on faces and upper body or key details, background softly blurred, intimate detail emphasized.",
};

type PendingNativeToolCall = {
    id: string;
    name: string;
};

type ActiveGenerationRun = {
    runId: string;
    controller: AbortController;
    pendingNativeToolCalls: PendingNativeToolCall[];
};

type GenerationRunGuard = {
    signal?: AbortSignal;
    isActive?: () => boolean;
};

type AssistantMessageDraft = Omit<ChatMessage, "id" | "createdAt" | "status"> & { status?: ChatMessage["status"] };

type ManagedGenerationOptions = {
    history: ChatMessage[];
    errorPrefix?: string;
    onDecline?: () => void | Promise<void>;
};

const activeGenerationRuns = new Map<string, ActiveGenerationRun>();
const activeOfflineGenerationRuns = new Map<string, Omit<ActiveGenerationRun, "pendingNativeToolCalls">>();

function generationLockKey(sessionId: string): string {
    return GENERATING_PREFIX + sessionId;
}

function setGenerationLock(sessionId: string): void {
    kvSet(generationLockKey(sessionId), JSON.stringify({ startedAt: Date.now() }));
}

function clearGenerationLock(sessionId: string): void {
    kvRemove(generationLockKey(sessionId));
}

function hasActiveGenerationLock(sessionId: string): boolean {
    const key = generationLockKey(sessionId);
    const raw = kvGet(key);
    if (!raw) return false;
    let startedAt = 0;
    try {
        const parsed = JSON.parse(raw);
        startedAt = Number(parsed?.startedAt) || 0;
    } catch {
        startedAt = 0;
    }
    if (!startedAt || Date.now() - startedAt > GENERATING_LOCK_TTL_MS) {
        kvRemove(key);
        return false;
    }
    return true;
}

function createGenerationRun(sessionId: string): ActiveGenerationRun {
    const existing = activeGenerationRuns.get(sessionId);
    existing?.controller.abort();
    const run: ActiveGenerationRun = {
        runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        controller: new AbortController(),
        pendingNativeToolCalls: [],
    };
    activeGenerationRuns.set(sessionId, run);
    return run;
}

function isGenerationRunActive(sessionId: string, runId: string): boolean {
    const run = activeGenerationRuns.get(sessionId);
    return Boolean(run && run.runId === runId && !run.controller.signal.aborted);
}

function finishGenerationRun(sessionId: string, runId: string): boolean {
    const run = activeGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return false;
    activeGenerationRuns.delete(sessionId);
    return true;
}

function trackNativeToolCalls(sessionId: string, runId: string, calls: PendingNativeToolCall[]): void {
    const run = activeGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return;
    const existingIds = new Set(run.pendingNativeToolCalls.map(call => call.id));
    for (const call of calls) {
        if (call.id && !existingIds.has(call.id)) {
            run.pendingNativeToolCalls.push(call);
            existingIds.add(call.id);
        }
    }
}

function resolveNativeToolCall(sessionId: string, runId: string, toolCallId: string): void {
    const run = activeGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return;
    run.pendingNativeToolCalls = run.pendingNativeToolCalls.filter(call => call.id !== toolCallId);
}

function cancelGenerationRun(sessionId: string): ActiveGenerationRun | null {
    const run = activeGenerationRuns.get(sessionId);
    if (!run) return null;
    run.controller.abort();
    activeGenerationRuns.delete(sessionId);
    return run;
}

function isAbortLikeError(error: unknown): boolean {
    if (!error) return false;
    if (error instanceof DOMException && error.name === "AbortError") return true;
    if (error instanceof Error) {
        return error.name === "AbortError" || /aborted|abort/i.test(error.message);
    }
    return false;
}

function throwIfGenerationStopped(guard?: GenerationRunGuard): void {
    throwIfAborted(guard?.signal);
    if (guard?.isActive && !guard.isActive()) {
        throw new DOMException("Aborted", "AbortError");
    }
}

function createOfflineGenerationRun(sessionId: string): Omit<ActiveGenerationRun, "pendingNativeToolCalls"> {
    const existing = activeOfflineGenerationRuns.get(sessionId);
    existing?.controller.abort();
    const run = {
        runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        controller: new AbortController(),
    };
    activeOfflineGenerationRuns.set(sessionId, run);
    return run;
}

function isOfflineGenerationRunActive(sessionId: string, runId: string): boolean {
    const run = activeOfflineGenerationRuns.get(sessionId);
    return Boolean(run && run.runId === runId && !run.controller.signal.aborted);
}

function finishOfflineGenerationRun(sessionId: string, runId: string): boolean {
    const run = activeOfflineGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return false;
    activeOfflineGenerationRuns.delete(sessionId);
    return true;
}

function cancelOfflineGenerationRun(sessionId: string): boolean {
    const run = activeOfflineGenerationRuns.get(sessionId);
    if (!run) return false;
    run.controller.abort();
    activeOfflineGenerationRuns.delete(sessionId);
    return true;
}

// ── Rich media reprocessing on mount ──────────────────────────

const TIME_GAP = 1 * 60 * 1000;

function shouldShowTimestamp(currentMsg: string, prevMsg: string | null): boolean {
    if (!prevMsg) return true; // First message always shows time
    return new Date(currentMsg).getTime() - new Date(prevMsg).getTime() > TIME_GAP;
}

type ChatRoomProps = {
    session: ChatSession;
    onBack: () => void;
    /**
     * 这个聊天室此刻是否真的显示在屏幕上。
     * phone-chat-app 会保活多个会话（隐藏 = display:none），只有当前会话传 true；
     * 情侣空间「写了情书」这类一次性提示必须靠它判定，否则隐藏会话会把提示吞掉。
     * 默认 true，兼容其它调用方与旧用法。
     */
    active?: boolean;
};

type OfflineActionTarget = {
    turnId: string;
    role: "user" | "assistant";
};

type ContextMenuAnchor = {
    x: number;
    y: number;
};

type RenderChatMessage = ChatMessage & {
    displayProjected?: boolean;
    displaySourceId?: string;
};

type ScrollAnchorSnapshot = {
    messageId: string;
    offsetDelta: number;
};

type PendingMessageJump = {
    messageId: string;
    fallbackMessageId?: string;
};

const TRANSIENT_MESSAGE_PREFIX = "ui-transient-";
type RichModalKind = "photo" | "text_photo" | "red_packet" | "transfer" | "location" | "transfer_target" | "voice_msg" | "gift" | "system_instruction";
type ChatTextInputHandle = {
    appendText: (text: string, options?: { focus?: boolean }) => void;
    clear: () => void;
};
type OfflineTextInputHandle = {
    clear: () => void;
    setText: (text: string) => void;
    restoreIfEmpty: (text: string) => void;
};

function isTransientMessage(msg: Pick<ChatMessage, "id"> | string): boolean {
    return (typeof msg === "string" ? msg : msg.id).startsWith(TRANSIENT_MESSAGE_PREFIX);
}

function copyTextToClipboard(text: string): void {
    const fallbackCopy = () => {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try { document.execCommand("copy"); } catch {}
        document.body.removeChild(ta);
    };
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(fallbackCopy);
    } else {
        fallbackCopy();
    }
}

function MemoryWriteRequestCard({
    msg,
    onApprove,
    onIgnore,
}: {
    msg: ChatMessage;
    onApprove: (msg: ChatMessage) => void | Promise<void>;
    onIgnore: (msg: ChatMessage) => void;
}) {
    const status = msg.mediaData?.memoryRequestStatus || "pending";
    const content = msg.mediaData?.memoryContent || msg.content;
    const reason = msg.mediaData?.memoryReason;
    const importance = msg.mediaData?.memoryImportance;
    const statusText = status === "approved" ? "已写入长期记忆" : status === "ignored" ? "已忽略本次写入" : "等待你确认";

    return (
        <div className="w-[280px] rounded-2xl border border-[var(--c-border)] bg-[var(--c-card)]/95 backdrop-blur px-4 py-3 flex flex-col gap-3 ui-bubble-shadow">
            <div className="flex items-center justify-between gap-3">
                <span className="menu-label">对方想记住这件事</span>
                <span className="menu-desc !mt-0 shrink-0">{statusText}</span>
            </div>
            <div className="rounded-xl bg-[var(--c-input)]/70 px-3 py-2">
                <p className="menu-desc !mt-0 leading-6 whitespace-pre-wrap">{content}</p>
            </div>
            {(reason || typeof importance === "number") && (
                <div className="flex flex-col gap-1">
                    {reason && <span className="menu-desc !mt-0">原因：{reason}</span>}
                    {typeof importance === "number" && <span className="menu-desc !mt-0">重要性：{importance.toFixed(2)}</span>}
                </div>
            )}
            {status === "pending" ? (
                <div className="flex gap-2">
                    <button onClick={() => void onApprove(msg)} className="ui-btn ui-btn-primary flex-1">确认写入</button>
                    <button onClick={() => onIgnore(msg)} className="ui-btn ui-btn-outline flex-1">忽略</button>
                </div>
            ) : null}
        </div>
    );
}

function SystemInstructionCard({ content }: { content: string }) {
    return (
        <>
            <div className="chat-system-instruction-head">
                <span className="chat-system-instruction-title">系统指令</span>
            </div>
            <div className="chat-system-instruction-body">{content}</div>
        </>
    );
}

type CustomChatPlusPresentation = "panel" | "modal" | "fullscreen" | "none";

type ActiveCustomChatPlus = {
    app: InstalledCustomApp;
    action: RegisteredCustomAppChatPlusAction;
    presentation: Exclude<CustomChatPlusPresentation, "fullscreen">;
    launchContext: Record<string, unknown>;
};

function getCustomChatPlusPresentation(action: RegisteredCustomAppChatPlusAction): CustomChatPlusPresentation {
    if (action.presentation === "fullscreen" || action.presentation === "app") return "fullscreen";
    if (action.presentation === "modal") return "modal";
    if (action.presentation === "none") return "none";
    return "panel";
}

function normalizeCustomPanelHeight(value: unknown): string | undefined {
    const text = String(value ?? "").trim();
    if (!text) return undefined;
    if (/^\d{2,3}$/.test(text)) return `${Math.max(220, Math.min(680, Number(text)))}px`;
    if (/^\d{2,3}px$/.test(text)) return text;
    if (/^\d{2,3}vh$/.test(text)) return text;
    if (/^calc\([^)]+\)$/.test(text)) return text;
    return undefined;
}

const ChatTextInputBar = memo(forwardRef<ChatTextInputHandle, {
    characterName: string;
    characterId: string;
    stickerCharacterIds?: string[];
    isGroup: boolean;
    isSpectator: boolean;
    muteUntilMs: number;
    isGenerating: boolean;
    theaterMode: boolean;
    enterToSendEnabled: boolean;
    quotingMessage: ChatMessage | null;
    showEmojiPanel: boolean;
    showStickerPanel: boolean;
    showPlusMenu: boolean;
    customPlusActions: RegisteredCustomAppChatPlusAction[];
    onClearQuote: () => void;
    onToggleOfflineMode: () => void;
    offlineMode: boolean;
    onClosePanels: () => void;
    onToggleEmojiPanel: () => void;
    onToggleStickerPanel: () => void;
    onTogglePlusMenu: () => void;
    onToggleTheaterMode: () => void;
    onCloseTheaterMode: () => void;
    onOpenRichModal: (modal: RichModalKind) => void;
    onOpenCustomPlusAction: (action: RegisteredCustomAppChatPlusAction) => void;
    onStartVideoCall: () => void;
    onStartVoiceCall: () => void;
    onSendText: (text: string) => boolean;
    onStopGeneration: () => void;
    onTriggerAIResponse: () => void;
    onSendSticker: (name: string, url?: string) => void;
    // 导演对讲机
    showNarratorDialog: boolean;
    setShowNarratorDialog: (show: boolean) => void;
    session: ChatSession;
}>(function ChatTextInputBar({
    characterName,
    characterId,
    session,
    stickerCharacterIds,
    isGroup,
    isSpectator,
    muteUntilMs,
    isGenerating,
    theaterMode,
    enterToSendEnabled,
    quotingMessage,
    showEmojiPanel,
    showStickerPanel,
    showPlusMenu,
    customPlusActions,
    onClearQuote,
    onToggleOfflineMode,
    offlineMode,
    onClosePanels,
    onToggleEmojiPanel,
    onToggleStickerPanel,
    onTogglePlusMenu,
    onToggleTheaterMode,
    onCloseTheaterMode,
    onOpenRichModal,
    onOpenCustomPlusAction,
    onStartVideoCall,
    onStartVoiceCall,
    onSendText,
    onStopGeneration,
    onTriggerAIResponse,
    onSendSticker,
    // 导演对讲机
    showNarratorDialog,
    setShowNarratorDialog,
}, ref) {
    const [inputText, setInputText] = useState("");
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    // 表情包搜索联想：ESC/失焦置 true 隐藏，输入变化重新开启
    const [suggestClosed, setSuggestClosed] = useState(false);
    // 围观群/被禁言：输入与富媒体入口全部锁定，只留线下切换和生成按钮
    const [muteNowTick, setMuteNowTick] = useState(() => Date.now());
    useEffect(() => {
        if (!muteUntilMs || muteUntilMs <= Date.now()) return;
        const timer = window.setInterval(() => setMuteNowTick(Date.now()), 30000);
        return () => window.clearInterval(timer);
    }, [muteUntilMs]);
    const muteRemainingMs = muteUntilMs > muteNowTick ? muteUntilMs - muteNowTick : 0;
    const inputLocked = isSpectator || muteRemainingMs > 0 || session.dissolved === true;

    // ── 导演对讲机：用户与导演（AI 表演指导）的私密侧聊 ──
    const [directorLog, setDirectorLog] = useState<DirectorMessage[]>([]);
    const [directorDirective, setDirectorDirective] = useState<string>("");
    const [directorInput, setDirectorInput] = useState("");
    const [directorBusy, setDirectorBusy] = useState(false);
    const directorScrollRef = useRef<HTMLDivElement | null>(null);

    // 每次打开面板，从存储读取最新（避免依赖父层可能滞后的 session）
    useEffect(() => {
        if (!showNarratorDialog) return;
        const s = getChatSessionById(session.id);
        setDirectorLog(s?.directorLog ?? []);
        setDirectorDirective(s?.directorDirective ?? "");
        setDirectorInput("");
        setDirectorBusy(false);
    }, [showNarratorDialog, session.id]);

    // 新消息到达或思考中时滚动到底
    useEffect(() => {
        if (!showNarratorDialog) return;
        const el = directorScrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [showNarratorDialog, directorLog, directorBusy]);

    const persistDirector = useCallback((patch: Partial<ChatSession>) => {
        updateChatSession(session.id, patch);
    }, [session.id]);

    const sendDirectorMessage = useCallback(async () => {
        const text = directorInput.trim();
        if (!text || directorBusy) return;
        const userMsg: DirectorMessage = {
            id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            role: "user",
            content: text,
            createdAt: new Date().toISOString(),
        };
        const nextLog = [...directorLog, userMsg];
        setDirectorLog(nextLog);
        setDirectorInput("");
        setDirectorBusy(true);
        persistDirector({ directorLog: nextLog });
        try {
            const res = await generateDirectorReply(session, nextLog);
            if (res.error) {
                const errMsg: DirectorMessage = {
                    id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    role: "assistant",
                    content: `⚠️ 导演暂时没回应：${res.error}`,
                    createdAt: new Date().toISOString(),
                };
                const withErr = [...nextLog, errMsg];
                setDirectorLog(withErr);
                persistDirector({ directorLog: withErr });
                return;
            }
            const dirMsg: DirectorMessage = {
                id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                role: "assistant",
                content: res.reply || "（导演没有更多话要说）",
                createdAt: new Date().toISOString(),
            };
            const withDir = [...nextLog, dirMsg];
            setDirectorLog(withDir);
            if (res.directive) {
                setDirectorDirective(res.directive);
                persistDirector({ directorLog: withDir, directorDirective: res.directive });
            } else {
                persistDirector({ directorLog: withDir });
            }
        } catch (err) {
            const errMsg: DirectorMessage = {
                id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                role: "assistant",
                content: `⚠️ 导演调用出错：${err instanceof Error ? err.message : String(err)}`,
                createdAt: new Date().toISOString(),
            };
            const withErr = [...nextLog, errMsg];
            setDirectorLog(withErr);
            persistDirector({ directorLog: withErr });
        } finally {
            setDirectorBusy(false);
        }
    }, [directorInput, directorBusy, directorLog, session, persistDirector]);

    const stopDirectorDirective = useCallback(() => {
        setDirectorDirective("");
        persistDirector({ directorDirective: "" });
    }, [persistDirector]);

    const clearDirectorLog = useCallback(() => {
        setDirectorLog([]);
        persistDirector({ directorLog: [] });
    }, [persistDirector]);

    const resetTextareaHeight = () => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
    };

    const appendText = useCallback((text: string, options?: { focus?: boolean }) => {
        setInputText(prev => prev + text);
        requestAnimationFrame(() => {
            const ta = textareaRef.current;
            if (!ta) return;
            ta.style.height = "auto";
            ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
            if (options?.focus !== false) ta.focus();
        });
    }, []);

    useImperativeHandle(ref, () => ({
        appendText,
        clear: () => {
            setInputText("");
            resetTextareaHeight();
        },
    }), [appendText]);

    const handleSubmit = () => {
        if (inputLocked) return;
        if (isGenerating) {
            onStopGeneration();
            return;
        }
        const trimmed = inputText.trim();
        if (!trimmed) return;
        if (!onSendText(trimmed)) return;
        setInputText("");
        resetTextareaHeight();
        onClosePanels();
    };

    const panelOpen = showEmojiPanel || showStickerPanel || showPlusMenu;
    const suggestCharacterIds = useMemo(
        () => (isGroup ? (stickerCharacterIds || []) : characterId ? [characterId] : []),
        [isGroup, stickerCharacterIds, characterId],
    );
    const suggestEnabled = !inputLocked && !panelOpen && !suggestClosed && inputText.trim().length > 0;
    const plusMenuItems = [
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="10" y1="10" x2="14" y2="10" /></svg>, label: "召唤小卷", onClick: () => { onClosePanels(); setShowNarratorDialog(true); } },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>, label: "照片墙", onClick: () => onOpenRichModal("photo") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><line x1="7" y1="8" x2="17" y2="8" /><line x1="7" y1="12" x2="14" y2="12" /><line x1="7" y1="16" x2="11" y2="16" /></svg>, label: "文字图片", onClick: () => onOpenRichModal("text_photo") },
        { icon: <AlertCircle size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "系统指令", onClick: () => onOpenRichModal("system_instruction") },
        { icon: <Clapperboard size={22} strokeWidth={1.5} color={theaterMode ? "var(--c-icon-active)" : "var(--c-text)"} />, label: "番外指令模式", active: theaterMode, onClick: onToggleTheaterMode },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" /></svg>, label: "视频通话", onClick: onStartVideoCall },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /></svg>, label: "语音通话", onClick: onStartVoiceCall },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>, label: "红包", onClick: () => onOpenRichModal("red_packet") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><text x="12" y="16" textAnchor="middle" fontSize="12" fill="var(--c-text)" stroke="none">¥</text></svg>, label: "转账", onClick: () => onOpenRichModal(isGroup ? "transfer_target" : "transfer") },
        { icon: <Gift size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "礼物", onClick: () => onOpenRichModal("gift") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>, label: "位置", onClick: () => onOpenRichModal("location") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /><line x1="8" y1="22" x2="16" y2="22" /></svg>, label: "语音条", onClick: () => onOpenRichModal("voice_msg") },
        ...customPlusActions.map(action => ({
            icon: action.appIconDataUrl
                ? <span className="chat-plus-custom-app-icon" style={{ backgroundImage: `url(${action.appIconDataUrl})` }} aria-hidden="true" />
                : <Blocks size={22} strokeWidth={1.5} color="var(--c-text)" />,
            label: action.label,
            onClick: () => onOpenCustomPlusAction(action),
        })),
    ];

    return (
        <div className="chat-input-bar chat-room-main-pane flex flex-col" data-ui="input">
            {theaterMode && (
                <div className="chat-theater-mode-strip" role="status">
                    <span className="chat-theater-mode-icon" aria-hidden="true">
                        <Clapperboard size={16} strokeWidth={1.8} />
                    </span>
                    <span className="chat-theater-mode-title">番外指令模式</span>
                    <button
                        type="button"
                        className="chat-theater-mode-close"
                        onClick={onCloseTheaterMode}
                        aria-label="关闭番外指令模式"
                        title="关闭番外指令模式"
                    >
                        <X size={14} strokeWidth={2} />
                    </button>
                </div>
            )}
            {quotingMessage && (
                <div className="chat-quote-bar">
                    <div className="flex-1 ts-12 text-[var(--c-icon)] overflow-hidden text-ellipsis whitespace-nowrap">
                        引用 {quotingMessage.role === "user" ? "你" : characterName}: {quotingMessage.content.slice(0, 40)}
                    </div>
                    <button onClick={onClearQuote} className="ui-bare-btn text-[var(--c-icon)] ts-16 leading-none p-[2px]">✕</button>
                </div>
            )}

            {suggestEnabled && (
                <StickerSearchSuggest
                    query={inputText}
                    characterIds={suggestCharacterIds}
                    onSend={(name, url) => onSendSticker(name, url)}
                    onClose={() => setSuggestClosed(true)}
                />
            )}
            <textarea
                ref={textareaRef}
                rows={1}
                value={inputText}
                onChange={e => {
                    setInputText(e.target.value);
                    setSuggestClosed(false);
                    e.target.style.height = "auto";
                    e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
                }}
                onFocus={(e) => {
                    if (panelOpen) {
                        e.target.blur();
                        onClosePanels();
                        const target = e.target as HTMLTextAreaElement;
                        requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
                    }
                    setSuggestClosed(false);
                }}
                onBlur={() => setSuggestClosed(true)}
                onKeyDown={e => {
                    if (e.key === "Escape") {
                        setSuggestClosed(true);
                        return;
                    }
                    if (shouldSendChatInputOnEnter(e, enterToSendEnabled)) {
                        e.preventDefault();
                        handleSubmit();
                    }
                }}
                enterKeyHint={enterToSendEnabled ? "send" : "enter"}
                className="chat-input-textarea"
                disabled={inputLocked}
                placeholder={inputLocked
                    ? (session.dissolved ? "该群已解散，聊天记录已保留" : isSpectator ? "围观中，你不在这个群里" : `禁言中，剩余${Math.ceil(muteRemainingMs / 60000)}分钟`)
                    : (theaterMode ? "写下番外指令..." : undefined)}
            />

            <div className="chat-input-actions">
                <button
                    onClick={onToggleOfflineMode}
                    className={`ui-bare-btn text-[var(--c-text)] chat-offline-toggle${offlineMode ? " chat-offline-active" : ""}`}
                    aria-label="线下模式"
                    title={offlineMode ? "线下模式（已开启，点此退出）" : "线下模式（点此进入；进入后可邀请其他角色同框演绎）"}
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z" />
                        <circle cx="12" cy="10" r="3" />
                    </svg>
                    <span className="chat-offline-toggle-label">线下</span>
                </button>
                <button onClick={onToggleEmojiPanel} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" /></svg>
                </button>
                <button onClick={onToggleStickerPanel} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" /><polyline points="14 3 14 8 21 8" /><path d="M8 13h0" /><path d="M16 13h0" /><path d="M10 17c.5.3 1.2.5 2 .5s1.5-.2 2-.5" /></svg>
                </button>
                <button onClick={onTogglePlusMenu} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" /></svg>
                </button>
                <button
                    onClick={handleSubmit}
                    disabled={!isGenerating && (inputLocked || !inputText.trim())}
                    style={inputLocked && !isGenerating ? { opacity: 0.35 } : undefined}
                    className="ui-bare-btn text-[var(--c-text)]"
                    aria-label={isGenerating ? "停止本轮生成" : "发送"}
                    title={isGenerating ? "停止本轮生成" : "发送"}
                >
                    {isGenerating ? (
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" />
                            <rect x="9" y="9" width="6" height="6" rx="1" />
                        </svg>
                    ) : (
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                    )}
                </button>
                {!isGenerating && (
                    <button className="ui-bare-btn text-[var(--c-text)]" onClick={() => { onTriggerAIResponse(); onClosePanels(); }}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.582a.5.5 0 0 1 0 .963L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
                            <path d="M20 3v4" /><path d="M22 5h-4" />
                        </svg>
                    </button>
                )}
            </div>

            {showPlusMenu && (
                <div className="chat-plus-menu">
                    {plusMenuItems.map((item, i) => (
                        <div key={`${item.label}-${i}`} onClick={item.onClick} className="chat-plus-menu-item flex flex-col items-center gap-1.5 cursor-pointer" {...(item.active ? { "data-active": "" } : {})}>
                            <div className="chat-plus-icon-box">
                                {item.icon}
                            </div>
                            <span className="ts-11 text-[var(--c-text)]">{item.label}</span>
                        </div>
                    ))}
                </div>
            )}
            {showPlusMenu && (
                <ChatPluginSlot name="chat.inputToolbar" slotProps={{ isGroup }} className="chat-plugin-input-toolbar" />
            )}

            {/* 召唤小卷 —— 导演对讲机（与导演私密侧聊） */}
            {showNarratorDialog && (
                <div className="absolute bottom-full left-0 right-0 mb-2 mx-3 bg-[var(--c-bg-panel)] border border-[var(--c-border)] rounded-xl shadow-lg z-50 flex flex-col max-h-[70vh]">
                    {/* 头部 */}
                    <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-[var(--c-border)]">
                        <div className="flex flex-col">
                            <span className="ts-13 font-semibold text-[var(--c-text)]">🎬 导演对讲机</span>
                            <span className="ts-11 text-[var(--c-text-subtle)]">与导演私下沟通，调教角色演绎</span>
                        </div>
                        <div className="flex items-center gap-3">
                            <button
                                onClick={clearDirectorLog}
                                className="ts-11 text-[var(--c-text-subtle)] hover:text-[var(--c-accent)]"
                                title="清空对话（不影响主聊天）"
                            >
                                清空
                            </button>
                            <button
                                onClick={() => setShowNarratorDialog(false)}
                                className="w-6 h-6 flex items-center justify-center rounded-full hover:bg-[var(--c-hover)] text-[var(--c-text-subtle)]"
                                aria-label="关闭"
                            >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                            </button>
                        </div>
                    </div>

                    {/* 当前执导指令横幅 */}
                    {directorDirective && (
                        <div className="mx-3 mt-3 px-3 py-2 rounded-lg bg-[var(--c-hover)] border border-[var(--c-accent)]">
                            <div className="flex items-start justify-between gap-2">
                                <div className="ts-11 text-[var(--c-text)]">
                                    <span className="font-semibold">📋 当前执导指令（持续生效）</span>
                                    <p className="ts-12 mt-1 whitespace-pre-wrap">{directorDirective}</p>
                                </div>
                                <button
                                    onClick={stopDirectorDirective}
                                    className="shrink-0 ts-11 px-2 py-1 rounded-md border border-[var(--c-border)] text-[var(--c-text-subtle)] hover:bg-[var(--c-bg)]"
                                >
                                    停止生效
                                </button>
                            </div>
                        </div>
                    )}

                    {/* 消息列表 */}
                    <div ref={directorScrollRef} className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-2 min-h-[120px] max-h-[40vh]">
                        {directorLog.length === 0 && !directorBusy && (
                            <p className="ts-11 text-[var(--c-text-subtle)] text-center mt-6 leading-relaxed">
                                和导演说说你的想法吧——比如「他刚才语气太黏了」「这段情绪不够」。<br />
                                导演会回看演出记录，沟通好后你的下一句剧情就会按执导重新演绎。
                            </p>
                        )}
                        {directorLog.map((m) => (
                            <div key={m.id} className={`flex flex-col max-w-[85%] ${m.role === "user" ? "self-end items-end" : "self-start items-start"}`}>
                                <span className="ts-10 text-[var(--c-text-subtle)] mb-0.5">{m.role === "user" ? "我" : "导演"}</span>
                                <div className={`ts-12 px-3 py-2 rounded-2xl whitespace-pre-wrap ${
                                    m.role === "user"
                                        ? "bg-[var(--c-accent)] text-white rounded-tr-sm"
                                        : "bg-[var(--c-bg)] text-[var(--c-text)] border border-[var(--c-border)] rounded-tl-sm"
                                }`}>
                                    {m.content}
                                </div>
                            </div>
                        ))}
                        {directorBusy && (
                            <div className="self-start flex flex-col max-w-[85%] items-start">
                                <span className="ts-10 text-[var(--c-text-subtle)] mb-0.5">导演</span>
                                <div className="ts-12 px-3 py-2 rounded-2xl rounded-tl-sm bg-[var(--c-bg)] text-[var(--c-text-subtle)] border border-[var(--c-border)]">
                                    导演正在思考…
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 输入区 */}
                    <div className="border-t border-[var(--c-border)] p-3 flex items-end gap-2">
                        <textarea
                            className="flex-1 h-12 max-h-28 border border-[var(--c-border)] rounded-lg p-2.5 ts-12 bg-[var(--c-bg)] text-[var(--c-text)] resize-none focus:outline-none focus:border-[var(--c-accent)]"
                            placeholder="对导演说点什么…（点「发送」）"
                            value={directorInput}
                            onChange={(e) => setDirectorInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey) {
                                    e.preventDefault();
                                    void sendDirectorMessage();
                                }
                            }}
                        />
                        <button
                            onClick={() => void sendDirectorMessage()}
                            disabled={!directorInput.trim() || directorBusy}
                            className="px-3 py-2 ts-12 rounded-lg bg-[var(--c-accent)] text-white disabled:opacity-40 hover:opacity-90"
                        >
                            发送
                        </button>
                    </div>
                </div>
            )}

            {showEmojiPanel && (
                <EmojiPanel
                    onSelect={(emoji) => appendText(emoji, { focus: false })}
                    onEffectSend={(text) => {
                        if (inputLocked || isGenerating) return;
                        onSendText(text);
                        onClosePanels();
                    }}
                />
            )}

            {showStickerPanel && (
                <StickerPanel
                    onSend={onSendSticker}
                    characterId={characterId}
                    characterIds={stickerCharacterIds}
                />
            )}
        </div>
    );
}));

// 离线「经典画面」：按 assetId 从 IndexedDB 懒加载并显示。离线记录永不清空，
// 所以这张定格图会一直留在这段线下时光里。
function OfflineTurnImage({ assetId, onOpen }: { assetId: string; onOpen?: (src: string) => void }) {
    const [src, setSrc] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        getChatImageFromIndexedDB(assetId).then((d) => { if (alive && d) setSrc(d); });
        return () => { alive = false; };
    }, [assetId]);
    if (!src) return <div className="chat-offline-frame-loading">画面加载中…</div>;
    return (
        <img
            className="chat-offline-frame-img"
            src={src}
            alt="经典画面"
            onClick={() => onOpen?.(src)}
        />
    );
}

const OfflineTextInputBar = memo(forwardRef<OfflineTextInputHandle, {
    isOfflineGenerating: boolean;
    isSpectator: boolean;
    showEmojiPanel: boolean;
    enterToSendEnabled: boolean;
    onToggleOfflineMode: () => void;
    onCloseEmojiPanel: () => void;
    onToggleEmojiPanel: () => void;
    onSendText: (text: string) => boolean;
    onStopGeneration: () => void;
    onCaptureFrame: () => void;
    isCapturingFrame: boolean;
    includeSelfInFrame: boolean;
    onToggleIncludeSelf: () => void;
    showFrameSelfToggle: boolean;
    frameShotMode: FrameShotMode;
    onSetFrameShotMode: (m: FrameShotMode) => void;
}>(function OfflineTextInputBar({
    isOfflineGenerating,
    isSpectator,
    showEmojiPanel,
    enterToSendEnabled,
    onToggleOfflineMode,
    onCloseEmojiPanel,
    onToggleEmojiPanel,
    onSendText,
    onStopGeneration,
    onCaptureFrame,
    isCapturingFrame,
    includeSelfInFrame,
    onToggleIncludeSelf,
    showFrameSelfToggle,
    frameShotMode,
    onSetFrameShotMode,
}, ref) {
    const [inputText, setInputText] = useState("");
    const inputTextRef = useRef("");
    const [shotMenuOpen, setShotMenuOpen] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    const resetTextareaHeight = () => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
    };

    const resizeTextarea = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.style.height = "auto";
        ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
    }, []);

    const setTextAndResize = useCallback((text: string) => {
        inputTextRef.current = text;
        setInputText(text);
        requestAnimationFrame(resizeTextarea);
    }, [resizeTextarea]);

    const appendText = useCallback((text: string, options?: { focus?: boolean }) => {
        const nextText = inputTextRef.current + text;
        inputTextRef.current = nextText;
        setInputText(nextText);
        requestAnimationFrame(() => {
            resizeTextarea();
            if (options?.focus !== false) textareaRef.current?.focus();
        });
    }, [resizeTextarea]);

    useImperativeHandle(ref, () => ({
        clear: () => {
            inputTextRef.current = "";
            setInputText("");
            resetTextareaHeight();
        },
        setText: setTextAndResize,
        restoreIfEmpty: (text: string) => {
            if (inputTextRef.current.trim()) return;
            setTextAndResize(text);
        },
    }), [setTextAndResize]);

    const handleSubmit = () => {
        if (isOfflineGenerating) {
            onSendText(inputTextRef.current);
            return;
        }
        const trimmed = inputTextRef.current.trim();
        if (!trimmed && !isSpectator) return;
        if (!onSendText(trimmed)) return;
        inputTextRef.current = "";
        setInputText("");
        resetTextareaHeight();
    };

    return (
        <div className="chat-input-bar chat-room-main-pane flex flex-col" data-ui="input">
            <textarea
                ref={textareaRef}
                rows={1}
                value={inputText}
                onChange={e => {
                    inputTextRef.current = e.target.value;
                    setInputText(e.target.value);
                    e.target.style.height = "auto";
                    e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
                }}
                onFocus={(e) => {
                    if (showEmojiPanel) {
                        e.target.blur();
                        onCloseEmojiPanel();
                        const target = e.target as HTMLTextAreaElement;
                        requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
                    }
                }}
                onKeyDown={e => {
                    if (shouldSendChatInputOnEnter(e, enterToSendEnabled)) {
                        e.preventDefault();
                        handleSubmit();
                    }
                }}
                enterKeyHint={enterToSendEnabled ? "send" : "enter"}
                className="chat-input-textarea"
                disabled={isSpectator}
                placeholder={isSpectator ? "围观中，点右侧按钮推进他们的线下互动" : undefined}
            />
            <div className="chat-input-actions">
                <button
                    type="button"
                    onClick={onToggleOfflineMode}
                    disabled={isOfflineGenerating}
                    className="ui-bare-btn text-[var(--c-text)]"
                    aria-label="返回线上模式"
                    title="返回线上模式"
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" />
                        <path d="M8 9h8" />
                        <path d="M8 13h5" />
                    </svg>
                </button>
                <button
                    onClick={onToggleEmojiPanel}
                    disabled={isSpectator}
                    className="ui-bare-btn text-[var(--c-text)]"
                    style={isSpectator ? { opacity: 0.35 } : undefined}
                    aria-label="表情"
                    title="表情"
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" /></svg>
                </button>
                <button
                    type="button"
                    onClick={() => onCaptureFrame()}
                    disabled={isCapturingFrame || isOfflineGenerating || isSpectator}
                    className="ui-bare-btn text-[var(--c-text)]"
                    style={(isCapturingFrame || isSpectator) ? { opacity: isSpectator ? 0.35 : 0.6 } : undefined}
                    aria-label="定格最新这一条"
                    title={isCapturingFrame ? "正在定格这一帧…" : "定格最新这一条（只总结最后一条回复）"}
                >
                    {isCapturingFrame ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="chat-spin"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                    ) : (
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></svg>
                    )}
                </button>
                {showFrameSelfToggle && (
                    <button
                        type="button"
                        onClick={onToggleIncludeSelf}
                        disabled={isCapturingFrame || isOfflineGenerating}
                        className={`chat-frame-self-toggle${includeSelfInFrame ? " is-on" : ""}`}
                        title={includeSelfInFrame ? "定格时会把你画进画面（点一下只定格角色们）" : "定格时只画角色们（点一下把自己也画进去）"}
                    >
                        {includeSelfInFrame ? "含你" : "无你"}
                    </button>
                )}
                <div className="frame-shot-wrap">
                    <button
                        type="button"
                        onClick={() => setShotMenuOpen((v) => !v)}
                        disabled={isCapturingFrame || isOfflineGenerating}
                        className={`chat-frame-shot-toggle${frameShotMode !== "free" ? " is-on" : ""}`}
                        title="选择定格的景别：默认「自由构图」由导演自主发挥；也可强制远景 / 中景 / 特写"
                    >
                        {FRAME_SHOT_MODES.find((m) => m.key === frameShotMode)?.label ?? "自由构图"}
                        <span className="frame-shot-caret">▾</span>
                    </button>
                    {shotMenuOpen && (
                        <>
                            <div className="frame-shot-menu-backdrop" onClick={() => setShotMenuOpen(false)} />
                            <div className="frame-shot-menu" role="listbox">
                                {FRAME_SHOT_MODES.map((m) => (
                                    <button
                                        key={m.key}
                                        type="button"
                                        className={`frame-shot-menu-item${frameShotMode === m.key ? " is-active" : ""}`}
                                        onClick={() => { onSetFrameShotMode(m.key); setShotMenuOpen(false); }}
                                    >
                                        {m.label}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}
                </div>
                <button
                    type="button"
                    onClick={() => { if (isOfflineGenerating) onStopGeneration(); else handleSubmit(); }}
                    disabled={!isOfflineGenerating && !isSpectator && !inputText.trim()}
                    className="ui-bare-btn text-[var(--c-text)]"
                    aria-label={isOfflineGenerating ? "停止线下生成" : "发送"}
                    title={isOfflineGenerating ? "停止线下生成" : "发送"}
                >
                    {isOfflineGenerating ? (
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" />
                            <rect x="9" y="9" width="6" height="6" rx="1" />
                        </svg>
                    ) : (
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                    )}
                </button>
            </div>
            {showEmojiPanel && (
                <EmojiPanel onSelect={(emoji) => appendText(emoji, { focus: false })} />
            )}
        </div>
    );
}));
// ── 文字图片生图：把用户/角色脸图压到 768px JPEG（减小 base64 体积、避开 Vercel 中转 4.5MB 上限）──
function compressImageDataUrlForChat(dataUrl: string, maxSize = 768): Promise<string | null> {
    return new Promise((resolve) => {
        if (typeof window === "undefined" || typeof document === "undefined") { resolve(null); return; }
        try {
            const img = new Image();
            img.onload = () => {
                const w0 = img.naturalWidth || img.width;
                const h0 = img.naturalHeight || img.height;
                if (!w0 || !h0) { resolve(null); return; }
                const scale = Math.min(1, maxSize / Math.max(w0, h0));
                const w = Math.max(1, Math.round(w0 * scale));
                const h = Math.max(1, Math.round(h0 * scale));
                const canvas = document.createElement("canvas");
                canvas.width = w; canvas.height = h;
                const ctx = canvas.getContext("2d");
                if (!ctx) { resolve(null); return; }
                ctx.drawImage(img, 0, 0, w, h);
                try {
                    const out = canvas.toDataURL("image/jpeg", 0.85);
                    // 压完反而更大就保留原图（极少见：原图已很小或已是 PNG 小图）
                    resolve(out.length < dataUrl.length ? out : dataUrl);
                } catch {
                    resolve(null);
                }
            };
            img.onerror = () => resolve(null);
            img.src = dataUrl;
        } catch {
            resolve(null);
        }
    });
}

// 把 data URL 转成 Blob（用于把生成的「经典画面」存进 IndexedDB，离线记录只存资源 id）。
function dataUrlToBlob(dataUrl: string): Blob | null {
    try {
        const idx = dataUrl.indexOf(",");
        if (idx < 0) return null;
        const meta = dataUrl.slice(0, idx);
        const b64 = dataUrl.slice(idx + 1);
        const mime = (meta.match(/data:([^;]+)/) || [])[1] || "image/png";
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type: mime });
    } catch {
        return null;
    }
}

/** 生图是否被内容安全审核拦下（OpenAI：moderation_blocked / rejected by the safety system）。
 *  这不是网络/额度/token 问题，而是画面描述被判为不宜生成——处理方式是「把镜头拉远」而不是重试原样。 */
function isModerationBlocked(error: unknown): boolean {
    const m = (error instanceof Error ? error.message : String(error)).toLowerCase();
    // v1.7.169：补齐 OpenAI 兼容接口的标准拦截返回 —— content_policy_violation / moderation_blocked
    // 是官方与多数中转的实际错误码，以前不在名单里，导致「被拦→自动换远景重试」永远不触发，
    // 线下定格（提示词含整段剧情，远比线上手填短句容易触发审核）直接报错收场。
    return m.includes("moderation")
        || m.includes("moderation_blocked")
        || m.includes("content_policy_violation")
        || m.includes("content policy")
        || m.includes("content_filter")
        || m.includes("policy violation")
        || m.includes("safety system")
        || m.includes("safety_violation")
        || m.includes("safety_violations")
        || m.includes("rejected by the safety");
}

export function ChatRoom({ session, onBack, active = true }: ChatRoomProps) {
    const [liveCSS, setLiveCSS] = useState(session.customCSS || "");
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [transientMessages, setTransientMessages] = useState<ChatMessage[]>([]);
    // 角色此刻的状态（持续情绪+精力），名字下方小标注；60s 刷新（状态随时间衰减漂移）
    const [emotionChip, setEmotionChip] = useState<string | null>(null);
    useEffect(() => {
        const refresh = () => setEmotionChip(session.isGroup ? null : (buildEmotionChipText(session.contactId) ?? null));
        refresh();
        const timer = setInterval(refresh, 60000);
        return () => clearInterval(timer);
    }, [session.id, session.isGroup, session.contactId]);
    const [stickerReady, setStickerReady] = useState(false);
    // 最新一条角色回复的原始文本（含 WRITE_LETTER 这类隐藏标记）。
    // 情侣空间「TA 写了情书」提示只判断这一条，不必每轮去扫整份聊天记录。
    const latestAssistantContent = useMemo(() => {
        for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m.role === "assistant" && typeof m.content === "string" && m.content) return m.content;
        }
        return "";
    }, [messages]);
    const [character, setCharacter] = useState<Character | null>(() => {
        const chars = loadCharacters();
        return chars.find(c => c.id === session.contactId) || null;
    });
    const [isGenerating, setIsGenerating] = useState(false);
    const [lifelikeWaiting, setLifelikeWaiting] = useState(false);
    const [offlineMode, setOfflineMode] = useState(false);
    // 线下「在场角色」本地镜像：props.session 不可变，这里维护在场集合，写回 storage 同步
    const [offlineParticipants, setOfflineParticipants] = useState<string[]>(() => getOfflineParticipants(session));
    // 用户真实肖像（锁脸图/头像）是否存在，决定「把自己画进画面」开关是否有意义
    const userPortraitIdentity = useMemo(() => resolveUserIdentity(), []);
    const hasUserPortrait = !!(userPortraitIdentity?.faceLockUrl?.trim() || userPortraitIdentity?.avatarUrl?.trim());
    // 线下「定格经典画面」是否把自己也画进画面：默认跟随旧行为（有肖像就进镜），可在工具栏临时切换并落盘
    const [includeSelfInFrame, setIncludeSelfInFrame] = useState<boolean>(() => session.offlineFrameIncludeSelf ?? true);
    // v1.7.144：线下定格景别选择（默认自由构图=导演自主；可选远景/中景/特写作为强制硬约束）
    const [frameShotMode, setFrameShotMode] = useState<FrameShotMode>("free");
    // v1.7.175：线下正文圈选片段 → 浮出「用这段生图」。text/turnId 在选中时就锁进 state，
    // 点按钮会塌掉原生选区，所以清空要延迟一点（由 clearTimerRef 守着），否则按钮还没 onClick 就被卸载。
    const [excerptGen, setExcerptGen] = useState<{ turnId: string; text: string; x: number; y: number } | null>(null);
    const excerptClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyFrameIncludeSelf = useCallback((value: boolean) => {
        setIncludeSelfInFrame(value);
        updateOfflineFrameIncludeSelf(session.id, value);
    }, [session.id]);
    const [showOfflineInviteMenu, setShowOfflineInviteMenu] = useState(false);
    // 邀请候选池：按「跟当前线下主角色」的关联度分三档——有明确关系的 → 同世界的 → 其他。
    // 有关系的人排最前并带关系标签，避免一打开就是一堆跟主角色毫无关系的人。
    const [showOfflineInviteOthers, setShowOfflineInviteOthers] = useState(false);
    const offlineInviteGroups = useMemo(() => {
        const chars = loadCharacters();
        const worldGroup = getCharacterWorldGroup(session.contactId);
        const members = new Set(worldGroup?.memberIds || []);
        // 同群线索：主角色所在的未解散群聊里，其他成员也算「跟 TA 有关系」（关系网没填时的兜底）
        const sameGroupLabels = new Map<string, string>();
        for (const s of loadChatSessions()) {
            if (!s.isGroup || s.dissolved) continue;
            const pids = s.participantIds || [];
            if (!pids.includes(session.contactId)) continue;
            for (const pid of pids) {
                if (pid === session.contactId || pid === "self") continue;
                if (!sameGroupLabels.has(pid)) sameGroupLabels.set(pid, s.groupName || "群聊");
            }
        }
        const linked: { char: Character; relationLabel: string }[] = [];
        const sameWorld: Character[] = [];
        const others: Character[] = [];
        for (const c of chars) {
            if (c.id === session.contactId) continue;
            const rel = worldGroup?.relations?.find(
                (r) => (r.fromCharacterId === session.contactId && r.toCharacterId === c.id)
                    || (r.toCharacterId === session.contactId && r.fromCharacterId === c.id)
            );
            const groupName = sameGroupLabels.get(c.id);
            if (rel?.label && rel.label.trim()) linked.push({ char: c, relationLabel: rel.label.trim() });
            else if (groupName) linked.push({ char: c, relationLabel: `同群 · ${groupName}` });
            else if (members.has(c.id)) sameWorld.push(c);
            else others.push(c);
        }
        return { linked, sameWorld, others, worldName: worldGroup?.name || "" };
    }, [session.contactId]);
    const applyOfflineParticipants = useCallback((ids: string[]) => {
        updateOfflineParticipants(session.id, ids);
        setOfflineParticipants([...ids]);
    }, [session.id]);
    // 点一下加进来、再点一下移出去；菜单不关闭，能在列表里直接看到「✓ 已在场」的选中态
    const toggleOfflineParticipant = useCallback((characterId: string) => {
        if (characterId === session.contactId) return;
        if (offlineParticipants.includes(characterId)) {
            applyOfflineParticipants(offlineParticipants.filter((id) => id !== characterId));
            return;
        }
        // 单聊时在场名单需含主角色本身（contactId）；群聊时 contactId 是「群」不是人物，
        // 绝不能把它加进 offlineParticipants，否则群 id 会污染在场名单、连带定格 cast 算出群名当人名。
        const base = session.isGroup
            ? [...offlineParticipants]
            : (offlineParticipants.includes(session.contactId) ? [...offlineParticipants] : [session.contactId, ...offlineParticipants]);
        base.push(characterId);
        applyOfflineParticipants(base);
    }, [offlineParticipants, session.contactId, applyOfflineParticipants]);
    // 邀请菜单里的一行：头像 + 名字 + 关系标签 + 「✓ 在场」选中态（再点一下移出）
    const renderOfflineInviteRow = (c: Character, relationLabel?: string) => {
        const active = offlineParticipants.includes(c.id);
        return (
            <button
                key={c.id}
                type="button"
                className={`chat-offline-invite-item${active ? " is-active" : ""}${relationLabel ? "" : " is-plain"}`}
                onClick={() => toggleOfflineParticipant(c.id)}
            >
                {c.avatar ? (
                    <img className="chat-offline-invite-avatar" src={c.avatar} alt={c.name} />
                ) : (
                    <span className="chat-offline-invite-avatar chat-offline-invite-avatar-fallback">{c.name.slice(0, 1)}</span>
                )}
                <span className="chat-offline-invite-name">{c.name}</span>
                {relationLabel ? <span className="chat-offline-invite-tag">{relationLabel}</span> : null}
                {active ? <span className="chat-offline-invite-check">✓ 在场</span> : null}
            </button>
        );
    };
    const removeOfflineParticipantLocal = useCallback((characterId: string) => {
        applyOfflineParticipants(offlineParticipants.filter((id) => id !== characterId));
    }, [offlineParticipants, applyOfflineParticipants]);
    // 一键回到只跟主角色的单人线下（移除所有非主角色）
    const resetOfflineToMainLocal = useCallback(() => {
        applyOfflineParticipants([session.contactId]);
    }, [session.contactId, applyOfflineParticipants]);
    // 自动加入的「温和建议」：模型认为应出现但未开白名单的角色，解析成角色对象（仅提示，不自动拉入）
    const [offlineSuggests, setOfflineSuggests] = useState<Character[]>([]);
    const resolveOfflineSuggestChars = useCallback((names: string[]): Character[] => {
        if (!names.length) return [];
        const chars = loadCharacters();
        const present = new Set(offlineParticipants);
        const seen = new Set<string>();
        const out: Character[] = [];
        for (const n of names) {
            const t = n.trim();
            if (!t) continue;
            const c = chars.find(ch => ch.name === t || ch.name.toLowerCase() === t.toLowerCase() || ch.id === t);
            if (!c) continue;
            if (present.has(c.id) || c.id === session.contactId) continue;
            if (seen.has(c.id)) continue;
            seen.add(c.id);
            out.push(c);
        }
        return out;
    }, [offlineParticipants, session.contactId]);
    // 把在场角色 id 解析成角色对象，供状态栏 chips 显示
    const offlineParticipantChars = useMemo(() => {
        const chars = loadCharacters();
        return offlineParticipants.map((id) => chars.find((c) => c.id === id)).filter(Boolean) as Character[];
    }, [offlineParticipants]);
    const [theaterMode, setTheaterMode] = useState(() => kvGet(CHAT_THEATER_MODE_PREFIX + session.id) === "1");
    const [offlineTurns, setOfflineTurns] = useState<ChatOfflineTurn[]>([]);
    // 线下「生成经典画面」：定格中态 + 生成后的预览（灯箱）。点按钮才触发，非后台自动。
    const [isCapturingFrame, setIsCapturingFrame] = useState(false);
    // v1.7.116：记录「正在定格的是哪一条」，好让只有被点的那条显示骨架占位，
    // 而不是所有条目一起转圈（生图要几十秒，用户得看清是哪一帧在画）。
    const [capturingTurnId, setCapturingTurnId] = useState<string | null>(null);
    // v1.7.141：framePreview 扩展存储出镜阵容与摄影规格后缀，便于「可编辑提示词 + 重生成」闭环
    const [framePreview, setFramePreview] = useState<{
        dataUrl: string;
        prompt: string;
        shootSpec: string;
        castIds: string[];
        hairOverride?: Record<string, string>;
        turnId: string;
    } | null>(null);
    // 可编辑的提示词草稿 + 重生成 loading 态
    const [frameDraft, setFrameDraft] = useState("");
    const [frameRegenerating, setFrameRegenerating] = useState(false);
    // 线下状态栏：同一时刻只展开一条，且只在展开时才挂载沙盒 iframe（避免长历史里一堆 iframe 空跑）
    // 线下状态栏浮层：存点击那一刻的快照（状态栏原文 / 渲染 HTML / 摘要），null = 关闭。
    // 做成浮层而不是行内展开，聊天记录不再被撑长；沙盒 iframe 只在浮层打开时才挂载。
    const [statusSheet, setStatusSheet] = useState<{ statusRaw: string; render: string; summary: string; summaryTag: string } | null>(null);
    const [offlineVisibleCount, setOfflineVisibleCount] = useState(OFFLINE_INITIAL_LOAD);
    const [pendingOfflineUserText, setPendingOfflineUserText] = useState("");
    const [isOfflineGenerating, setIsOfflineGenerating] = useState(false);
    const [activeOfflineTarget, setActiveOfflineTarget] = useState<OfflineActionTarget | null>(null);
    const [editingOfflineTarget, setEditingOfflineTarget] = useState<OfflineActionTarget | null>(null);
    const [editingOfflineContent, setEditingOfflineContent] = useState("");
    // 「群聊线下剧情 → 真实群聊」桥：落成弹窗状态
    const [realizeOpen, setRealizeOpen] = useState(false);
    const [realizeLoading, setRealizeLoading] = useState(false);
    const [realizeBubbles, setRealizeBubbles] = useState<ExtractedBubble[]>([]);
    const realizeRoster = useMemo(() => {
        const chars = loadCharacters();
        return (session.participantIds || []).map((id) => {
            const c = chars.find((ch) => ch.id === id);
            return { id, name: c?.name || id };
        });
    }, [session.participantIds]);
    const [regexRevision, setRegexRevision] = useState(0);
    // 小卷/设置面板改写自定义状态栏后，强制聊天窗口重读 getStatusRegionConfig 刷新状态栏渲染
    const [statusRegionRevision, setStatusRegionRevision] = useState(0);
    useEffect(() => {
        const onExternal = () => setStatusRegionRevision(v => v + 1);
        window.addEventListener(STATUS_REGION_UPDATED_EVENT, onExternal);
        return () => window.removeEventListener(STATUS_REGION_UPDATED_EVENT, onExternal);
    }, []);
    // Whether there are unsent user messages waiting for AI generation
    const [pendingGenerate, setPendingGenerate] = useState(false);
    const [chatToast, setChatToast] = useState<string | null>(null);
    const chatToastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    // 自动生图失败：弹一次弹窗提示，关掉即消失（同一轮里多张失败只提示第一条）
    const [imageGenerationFailure, setImageGenerationFailure] = useState<string | null>(null);
    const [cloudDeletePending, setCloudDeletePending] = useState<{ count: number } | null>(null);
    const [showPlusMenu, setShowPlusMenu] = useState(false);
    const [showNarratorDialog, setShowNarratorDialog] = useState(false);
    const [customPlusActions, setCustomPlusActions] = useState<RegisteredCustomAppChatPlusAction[]>(() => loadCustomAppChatPlusActions());
    const [activeCustomChatPlus, setActiveCustomChatPlus] = useState<ActiveCustomChatPlus | null>(null);
    const [showSettings, setShowSettings] = useState(false);
    const [showVoiceCall, setShowVoiceCall] = useState(false);
    const [showVideoCall, setShowVideoCall] = useState(false);
    const [callInitiator, setCallInitiator] = useState<"user" | "character">("user");
    const [callInitiatorName, setCallInitiatorName] = useState<string>("");
    const [userIdentity, setUserIdentity] = useState<UserIdentity | null>(null);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(() => loadChatAppSettings().enterToSendEnabled === true);

    // Rich media input modals
    const [richModal, setRichModal] = useState<RichModalKind | null>(null);
    const [transferTarget, setTransferTarget] = useState<Character | null>(null);
    // Media detail modal (red packet / transfer detail view)
    const [mediaDetailMsg, setMediaDetailMsg] = useState<ChatMessage | null>(null);
    // Quote reply
    const [quotingMessage, setQuotingMessage] = useState<ChatMessage | null>(null);
    // Emoji panel
    const [showEmojiPanel, setShowEmojiPanel] = useState(false);
    const [showStickerPanel, setShowStickerPanel] = useState(false);
    const chatTextInputRef = useRef<ChatTextInputHandle | null>(null);
    const offlineTextInputRef = useRef<OfflineTextInputHandle | null>(null);

    useEffect(() => {
        const syncEnterToSend = () => {
            setEnterToSendEnabled(loadChatAppSettings().enterToSendEnabled === true);
        };
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
        return () => window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
    }, []);

    useEffect(() => {
        const syncCustomPlusActions = () => setCustomPlusActions(loadCustomAppChatPlusActions());
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, syncCustomPlusActions);
        return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, syncCustomPlusActions);
    }, []);

    useEffect(() => {
        setTheaterMode(kvGet(CHAT_THEATER_MODE_PREFIX + session.id) === "1");
    }, [session.id]);

    // 聊天插件：进入聊天广播 session.opened
    useEffect(() => {
        emitChatPluginEvent("session.opened", { sessionId: session.id, isGroup: !!session.isGroup });
    }, [session.id, session.isGroup]);

    // 聊天插件：监听插件 toast（支持常驻加载态 + 手动关闭）
    const chatToastIdRef = useRef<string | null>(null);
    useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent<{ id?: string; text: string; durationMs?: number; close?: boolean }>).detail || { text: "" };
            // 关闭请求：仅当关闭的是当前正在显示的那条时才清除
            if (detail.close) {
                if (chatToastIdRef.current === detail.id) {
                    clearTimeout(chatToastTimer.current);
                    setChatToast(null);
                    chatToastIdRef.current = null;
                }
                return;
            }
            if (!detail.text) return;
            clearTimeout(chatToastTimer.current);
            chatToastIdRef.current = detail.id ?? null;
            setChatToast(detail.text);
            // durationMs <= 0 表示常驻（加载态），不自动消失；缺省用 2400ms
            if (detail.durationMs === undefined || detail.durationMs > 0) {
                chatToastTimer.current = setTimeout(() => {
                    setChatToast(null);
                    chatToastIdRef.current = null;
                }, detail.durationMs ?? 2400);
            }
        };
        window.addEventListener(CHAT_PLUGIN_TOAST_EVENT, handler);
        return () => window.removeEventListener(CHAT_PLUGIN_TOAST_EVENT, handler);
    }, []);

    const [bgImageResolved, setBgImageResolved] = useState<string | null>(null);
    const [bgLoading, setBgLoading] = useState(!!session.backgroundImage);
    const [groupInfoOpen, setGroupInfoOpen] = useState(false); // 群信息区（公告/待办）折叠态

    const wrapperRef = useRef<HTMLDivElement>(null);

    // 全屏特效：命中触发词的新消息播放表情雨/礼花（微信同款）
    const [activeScreenEffect, setActiveScreenEffect] = useState<ActiveScreenEffect | null>(null);
    const screenFxSeenRef = useRef<Set<string>>(new Set());
    const screenFxMountedAtRef = useRef(Date.now());

    useEffect(() => {
        const seen = screenFxSeenRef.current;
        let fired = activeScreenEffect !== null;
        for (const msg of messages) {
            if (seen.has(msg.id)) continue;
            seen.add(msg.id);
            if (msg.role !== "user" && msg.role !== "assistant") continue;
            // 只对本次打开聊天室之后产生的消息生效，历史加载/翻页不触发
            if (new Date(msg.createdAt).getTime() < screenFxMountedAtRef.current) continue;
            // 骰子气泡：气泡自己翻滚定格，这里同步播全屏骰子（点数一致）
            if (msg.mediaType === "dice") {
                if (fired) continue;
                const face = Math.min(6, Math.max(1, Number(msg.mediaData?.diceFace) || 1));
                setActiveScreenEffect({ runId: msg.id, effect: "dice", emojis: "", diceFace: face });
                fired = true;
                continue;
            }
            if (msg.mediaType || !msg.content) continue;
            const hit = matchChatScreenEffectRule(msg.content);
            if (!hit) continue;
            if (hit.effect === "dice") {
                // 单独一条骰子图标（角色发的）：原地转成骰子气泡（内容保持图标），
                // 点数由系统旁白公布，避免结果挂在角色消息上被模仿
                const face = rollChatDiceFace();
                const patch = {
                    mediaType: "dice" as const,
                    mediaData: { ...msg.mediaData, diceFace: face },
                };
                updateChatMessage(msg.id, patch);
                setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, ...patch } : m)));
                const diceAside = pushChatMessage({
                    sessionId: session.id,
                    role: "system",
                    content: formatChatDiceResultMessage(face),
                });
                setMessages(prev => [...prev, diceAside]);
                if (!fired) {
                    setActiveScreenEffect({ runId: msg.id, effect: "dice", emojis: "", diceFace: face });
                    fired = true;
                }
                continue;
            }
            if (fired) continue;
            setActiveScreenEffect({ runId: msg.id, ...hit });
            fired = true;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages]);

    useEffect(() => {
        if (!session.backgroundImage) {
            setBgImageResolved(null);
            setBgLoading(false);
            return;
        }
        if (session.backgroundImage.startsWith("data:") || session.backgroundImage.startsWith("http")) {
            setBgImageResolved(session.backgroundImage);
            setBgLoading(false);
            return;
        }
        // It's an ID — load from IndexedDB
        setBgLoading(true);
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(session.backgroundImage!).then(dataUrl => {
                if (dataUrl) {
                    setBgImageResolved(dataUrl);
                }
                setBgLoading(false);
            });
        });
    }, [session.backgroundImage]);

    // Message Actions state
    const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
    const [contextMenuAnchor, setContextMenuAnchor] = useState<ContextMenuAnchor | null>(null);
    const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
    const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
    const [showConfirmMultiDelete, setShowConfirmMultiDelete] = useState(false);
    const [expandedMonologueId, setExpandedThinkingId] = useState<string | null>(null);
    // 思维链底部弹窗：存当前查看的 reasoning 文本，null = 关闭
    const [reasoningSheetText, setReasoningSheetText] = useState<string | null>(null);
    // 思维链翻译（弹窗内点击翻译按钮生成，切换弹窗内容时重置）
    const [reasoningTranslation, setReasoningTranslation] = useState<string | null>(null);
    const [reasoningTranslating, setReasoningTranslating] = useState(false);
    const [reasoningTranslateError, setReasoningTranslateError] = useState<string | null>(null);
    // 译文显示模式：对照（中文在上）/ 仅中文 / 仅原文
    const [reasoningViewMode, setReasoningViewMode] = useState<"both" | "zh" | "orig">("both");
    useEffect(() => {
        setReasoningTranslation(null);
        setReasoningTranslating(false);
        setReasoningTranslateError(null);
        setReasoningViewMode("both");
    }, [reasoningSheetText]);
    const handleTranslateReasoning = async () => {
        if (!reasoningSheetText || reasoningTranslating) return;
        if (reasoningTranslation) { setReasoningTranslation(null); setReasoningViewMode("both"); return; }
        setReasoningTranslating(true);
        setReasoningTranslateError(null);
        try {
            const result = await translateReasoningText(reasoningSheetText);
            if (result.content) { setReasoningTranslation(result.content); setReasoningViewMode("both"); }
            else setReasoningTranslateError(result.error || "翻译失败，请重试");
        } catch {
            setReasoningTranslateError("翻译失败，请重试");
        } finally {
            setReasoningTranslating(false);
        }
    };
    const [voiceTextIds, setVoiceTextIds] = useState<Set<string>>(new Set());
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [editingContent, setEditingContent] = useState("");
    const [editingResponseBatchId, setEditingResponseBatchId] = useState<string | null>(null);
    const [editingResponseRoundId, setEditingResponseRoundId] = useState<string | null>(null);
    const [editingResponseContent, setEditingResponseContent] = useState("");
    const [expandedVoiceCallIds, setExpandedVoiceCallIds] = useState<Set<string>>(new Set());
    const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const INITIAL_LOAD = CHAT_INITIAL_VISIBLE_MESSAGE_COUNT;
    const LOAD_MORE_COUNT = CHAT_LOAD_MORE_MESSAGE_COUNT;


    const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
    const startPosRef = useRef<{ x: number, y: number } | null>(null);
    const longPressTriggeredRef = useRef(false);

    const scrollRef = useRef<HTMLDivElement>(null);
    const mountedRef = useRef(true);
    const isGeneratingRef = useRef(false);
    const lifelikeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lifelikeSkipRef = useRef<(() => void) | null>(null);
    const visibleMessagesRef = useRef<ChatMessage[]>([]);
    const hasMoreRef = useRef(false);
    const offlineGenerationInputRef = useRef("");
    useEffect(() => () => { mountedRef.current = false; }, []);
    useEffect(() => () => {
        if (lifelikeTimerRef.current) clearTimeout(lifelikeTimerRef.current);
    }, []);
    useEffect(() => { visibleMessagesRef.current = messages; }, [messages]);
    useEffect(() => { hasMoreRef.current = hasMore; }, [hasMore]);
    useChatBottomReserve(
        wrapperRef,
        scrollRef,
        `${session.id}:${offlineMode}:${isMultiSelectMode}:${showEmojiPanel}:${showStickerPanel}:${showPlusMenu}:${theaterMode}:${!!quotingMessage}`,
    );

    const selectStoredMessageWindow = useCallback((allMsgs: ChatMessage[]) => {
        if (allMsgs.length <= INITIAL_LOAD) {
            return { nextMessages: allMsgs, nextHasMore: false };
        }

        const visibleStoredMessages = visibleMessagesRef.current.filter(msg => !isTransientMessage(msg));
        const currentVisibleCount = Math.max(visibleStoredMessages.length, INITIAL_LOAD);

        if (!hasMoreRef.current && visibleStoredMessages.length >= allMsgs.length) {
            return { nextMessages: allMsgs, nextHasMore: false };
        }

        const firstVisibleId = visibleStoredMessages[0]?.id;
        const firstVisibleIndex = firstVisibleId
            ? allMsgs.findIndex(msg => msg.id === firstVisibleId)
            : -1;
        const startIndex = firstVisibleIndex >= 0
            ? firstVisibleIndex
            : Math.max(0, allMsgs.length - currentVisibleCount);

        return {
            nextMessages: allMsgs.slice(startIndex),
            nextHasMore: startIndex > 0,
        };
    }, []);

    const applyStoredMessageWindow = useCallback((allMsgs: ChatMessage[]) => {
        const { nextMessages, nextHasMore } = selectStoredMessageWindow(allMsgs);
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [selectStoredMessageWindow]);

    const syncMessagesFromStorage = useCallback(() => {
        applyStoredMessageWindow(loadChatMessages(session.id));
    }, [applyStoredMessageWindow, session.id]);

    const closeContextMenu = () => {
        setActiveMessageId(null);
        setActiveOfflineTarget(null);
        setContextMenuAnchor(null);
    };

    const openMessageContextMenu = (msgId: string, anchor: ContextMenuAnchor) => {
        setActiveOfflineTarget(null);
        setContextMenuAnchor(anchor);
        setActiveMessageId(msgId);
    };

    const openOfflineContextMenu = (target: OfflineActionTarget, anchor: ContextMenuAnchor) => {
        setActiveMessageId(null);
        setContextMenuAnchor(anchor);
        setActiveOfflineTarget(target);
    };

    const getContextMenuInitialStyle = () => {
        const anchor = contextMenuAnchor;
        if (!anchor) return { left: 0, top: 0 };
        return { left: anchor.x, top: Math.max(8, anchor.y - 90) };
    };

    const positionFloatingContextMenu = (el: HTMLDivElement | null) => {
        if (!el || !contextMenuAnchor) return;
        const margin = 8;
        const gap = 12;
        const anchor = contextMenuAnchor;
        const menuW = el.offsetWidth;
        const menuH = el.offsetHeight;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        let left = anchor.x - menuW / 2;
        left = Math.max(margin, Math.min(left, viewportW - menuW - margin));
        const placeBelow = anchor.y - menuH - gap < margin;
        let top = placeBelow ? anchor.y + gap : anchor.y - menuH - gap;
        top = Math.max(margin, Math.min(top, viewportH - menuH - margin));
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        const tri = el.querySelector("[data-menu-triangle]") as HTMLElement | null;
        if (tri) {
            const triLeft = Math.max(14, Math.min(anchor.x - left, menuW - 14));
            tri.style.left = `${triLeft}px`;
            tri.style.right = "auto";
            tri.style.transform = "translateX(-50%)";
            if (placeBelow) {
                tri.style.top = "-6px";
                tri.style.bottom = "auto";
                tri.style.borderTop = "none";
                tri.style.borderBottom = "6px solid var(--ctx-menu-bg, #2c2c2c)";
            } else {
                tri.style.top = "auto";
                tri.style.bottom = "-6px";
                tri.style.borderBottom = "none";
                tri.style.borderTop = "6px solid var(--ctx-menu-bg, #2c2c2c)";
            }
        }
    };

    // --- Music action queue: send music operations as system messages ---
    useEffect(() => {
        const flushCallback = (text: string) => {
            const sysMsg = pushChatMessage({ sessionId: session.id, role: "system", content: text });
            setMessages(prev => [...prev, sysMsg]);
        };
        setChatActive(true, flushCallback);
        return () => { setChatActive(false); };
    }, [session.id]);

    // --- Follow-up: listen for background service events ---
    useEffect(() => {
        const onStarted = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                console.log("[ChatRoom] followup-started received, setting isGenerating=true");
                setIsGenerating(true);
            }
        };
        const onMessageSaved = (e: Event) => {
            const detail = (e as CustomEvent<{ sessionId?: string; message?: ChatMessage }>).detail;
            if (detail?.sessionId !== session.id || !detail.message) return;
            setMessages(prev => (
                prev.some(item => item.id === detail.message!.id)
                    ? prev
                    : [...prev, detail.message!]
            ));
        };
        const onFired = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                console.log("[ChatRoom] followup-fired received, reloading messages, setting isGenerating=false");
                // Reload messages from storage (the service already saved them)
                syncMessagesFromStorage();
                setIsGenerating(false);
            }
        };
        window.addEventListener("followup-started", onStarted);
        window.addEventListener("followup-message-saved", onMessageSaved);
        window.addEventListener("followup-fired", onFired);
        // 生成中途才进入聊天室会错过 followup-started 事件，
        // 挂载时主动查一次后台生成状态，把「正在输入」补回来
        if (isBackgroundReplyGenerating(session.id)) {
            setIsGenerating(true);
        }
        return () => {
            window.removeEventListener("followup-started", onStarted);
            window.removeEventListener("followup-message-saved", onMessageSaved);
            window.removeEventListener("followup-fired", onFired);
        };
    }, [session.id, syncMessagesFromStorage]);

    // Listen for live CSS updates from 小卷
    useEffect(() => {
        const onCSSUpdate = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                setLiveCSS(detail.css || "");
            }
        };
        window.addEventListener("chat-session-css-updated", onCSSUpdate);
        return () => window.removeEventListener("chat-session-css-updated", onCSSUpdate);
    }, [session.id]);

    // Listen for WeChat bridge: reload from storage (preserves rich formatting)
    useEffect(() => {
        const onWeixinUpdate = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                syncMessagesFromStorage();
            }
        };
        const onWeixinGenerating = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                setIsGenerating(Boolean(detail.generating));
                isGeneratingRef.current = Boolean(detail.generating);
            }
        };
        window.addEventListener("weixin-messages-updated", onWeixinUpdate);
        window.addEventListener("weixin-generating", onWeixinGenerating);
        return () => {
            window.removeEventListener("weixin-messages-updated", onWeixinUpdate);
            window.removeEventListener("weixin-generating", onWeixinGenerating);
        };
    }, [session.id, syncMessagesFromStorage]);

    // Listen for messages inserted by other apps, such as share-to-chat cards.
    useEffect(() => {
        const onExternalMessageUpdate = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                syncMessagesFromStorage();
            }
        };
        window.addEventListener("chat-messages-updated", onExternalMessageUpdate);
        return () => window.removeEventListener("chat-messages-updated", onExternalMessageUpdate);
    }, [session.id, syncMessagesFromStorage]);

    // --- Background generation: reload messages when a bg API call completes ---
    useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                syncMessagesFromStorage();
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
            }
        };
        window.addEventListener(CHAT_BG_COMPLETE, handler);
        return () => window.removeEventListener(CHAT_BG_COMPLETE, handler);
    }, [session.id, syncMessagesFromStorage]);


    // Group chat: map of characterId → Character for quick lookup
    const groupCharMap = useMemo(() => {
        if (!session.isGroup) return new Map<string, Character>();
        const chars = loadCharacters();
        const map = new Map<string, Character>();
        for (const id of session.participantIds || []) {
            const c = chars.find(ch => ch.id === id);
            if (c) map.set(id, c);
        }
        return map;
    }, [session.isGroup, session.participantIds]);

    // Flat array of group characters for components that need it
    const groupCharacters = useMemo(() => [...groupCharMap.values()], [groupCharMap]);
    const groupCharacterNames = useMemo(() => groupCharacters.map(item => item.name).filter(Boolean).join("、"), [groupCharacters]);

    const activeRegexes = useMemo<RegexConfig[]>(() => {
        const bindings = loadBindingConfig();
        const activeSlot = resolveBinding(bindings, session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
        const allRegexes = loadRegexes();
        return (activeSlot.regexIds || [])
            .map(id => allRegexes.find(regex => regex.id === id))
            .filter((regex): regex is RegexConfig => Boolean(regex));
    }, [regexRevision, session.contactId, session.isGroup]);

    const displayRegexMacroEngine = useMemo(() => {
        const charName = session.isGroup
            ? (session.groupName || groupCharacterNames || "群聊")
            : (character?.name || "对方");
        const engine = new MacroEngine(charName, userIdentity?.name || "你");
        engine.group = groupCharacterNames || (session.isGroup ? (session.groupName || "群聊") : "");
        return engine;
    }, [character?.name, groupCharacterNames, session.groupName, session.isGroup, userIdentity?.name]);

    const getRegexActiveTags = useCallback((isOffline: boolean) => (
        session.isGroup
            ? ["group_chat", isOffline ? "offline" : "text"]
            : ["chat", isOffline ? "offline" : "text"]
    ), [session.isGroup]);

    const renderDisplayText = useCallback((
        text: string,
        placement: 1 | 2 | 5 | 6,
        isOffline = false,
    ) => {
        if (!text || activeRegexes.length === 0) return text;
        return applyDisplayRegex(text, activeRegexes, placement, {
            macroEngine: displayRegexMacroEngine,
            activeTags: getRegexActiveTags(isOffline),
        });
    }, [activeRegexes, displayRegexMacroEngine, getRegexActiveTags]);

    const getMessageDisplayContent = useCallback((message: RenderChatMessage): string => (
        message.displayProjected
            ? message.content
            : renderDisplayText(message.content, message.role === "user" ? 1 : 2, false)
    ), [renderDisplayText]);

    const applyEditTextRegex = useCallback((
        text: string,
        placement: 1 | 2 | 5 | 6,
        isOffline = false,
    ) => {
        if (!text || activeRegexes.length === 0) return text;
        return applyEditRegex(text, activeRegexes, placement, {
            macroEngine: displayRegexMacroEngine,
            activeTags: getRegexActiveTags(isOffline),
        });
    }, [activeRegexes, displayRegexMacroEngine, getRegexActiveTags]);

    // 「丢弃角色输出的无效表情包」开关：滤除名称不在角色表情包/内置表情中的 sticker part
    const stripInvalidStickerParts = useCallback((parts: ParsedMessagePart[], senderCharacterId?: string): ParsedMessagePart[] => {
        if (session.discardInvalidStickers !== true) return parts;
        const characterIds = senderCharacterId
            ? [senderCharacterId]
            : (session.isGroup ? (session.participantIds ?? []) : [session.contactId]);
        return parts.filter(part => part.mediaType !== "sticker"
            || isKnownStickerLabel(part.mediaData?.label || "", characterIds));
    }, [session.discardInvalidStickers, session.isGroup, session.participantIds, session.contactId]);

    const normalizeDisplayParts = useCallback((parts: ReturnType<typeof parseAIResponse>["parts"]) => {
        const charN = character?.name || "对方";
        const userN = userIdentity?.name || "你";
        return parts.flatMap(part => {
            if (
                part.mediaType === "voice_call" ||
                part.mediaType === "video_call" ||
                part.mediaType === "accept_red_packet" ||
                part.mediaType === "decline_red_packet" ||
                part.mediaType === "accept_transfer" ||
                part.mediaType === "decline_transfer" ||
                part.mediaType === "accept_payment_request" ||
                part.mediaType === "decline_payment_request"
            ) {
                return [];
            }
            if (part.mediaType === "music") {
                const title = part.mediaData?.musicTitle || part.mediaData?.label;
                return title ? [{ content: `[音乐:${title}]` }] : [];
            }
            if (part.mediaType === "group_admin_notice") {
                const d = part.mediaData;
                if (!d?.adminAction || !d.adminActorName) return [];
                return [{
                    content: buildGroupAdminNoticeText(d.adminAction, d.adminActorName, d.adminTargetName || "", d.adminMuteMinutes),
                    mediaType: "group_admin_notice" as const,
                    mediaData: d,
                }];
            }
            if (part.mediaType === "poke") {
                const pokeSender = (part.mediaData?.pokeSender === "我" ? charN : part.mediaData?.pokeSender) || charN;
                const pokeTarget = part.mediaData?.pokeTarget || userN;
                return [{
                    content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                    mediaType: "poke" as const,
                    mediaData: { pokeSender, pokeTarget },
                }];
            }
            return [part];
        }).filter(part => part.mediaType || part.content.trim());
    }, [character?.name, userIdentity?.name]);

    useEffect(() => {
        const refreshRegexes = () => setRegexRevision(value => value + 1);
        window.addEventListener("settings-regexes-updated", refreshRegexes);
        window.addEventListener("settings-bindings-updated", refreshRegexes);
        return () => {
            window.removeEventListener("settings-regexes-updated", refreshRegexes);
            window.removeEventListener("settings-bindings-updated", refreshRegexes);
        };
    }, []);

    const availableShoppingGifts = useMemo(
        () => loadDeliveredShoppingGifts(),
        [messages],
    );

    useEffect(() => {
        const groupWorldId = session.isGroup ? resolveWorldIdForGroup(session.participantIds) : undefined;
        setUserIdentity(resolveUserIdentity(session.contactId, session.isGroup ? "group_chat" : "chat", groupWorldId));
        // 打开会话即视为已读：清零该会话未读红点（角色主动私聊等场景累加）
        {
            const sessList = loadChatSessions();
            const sIdx = sessList.findIndex(s => s.id === session.id);
            if (sIdx !== -1 && sessList[sIdx].unreadCount) {
                sessList[sIdx] = { ...sessList[sIdx], unreadCount: 0 };
                saveChatSessions(sessList);
                window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
            }
        }
        setTransientMessages([]);
        setOfflineMode(kvGet(CHAT_OFFLINE_MODE_PREFIX + session.id) === "1");
        setOfflineVisibleCount(OFFLINE_INITIAL_LOAD);
        offlineTextInputRef.current?.clear();
        setPendingOfflineUserText("");
        setIsOfflineGenerating(false);
        setActiveOfflineTarget(null);
        setContextMenuAnchor(null);
        setIsMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setShowConfirmMultiDelete(false);
        setEditingOfflineTarget(null);
        setEditingOfflineContent("");
        setOfflineTurns(loadChatOfflineTurns(session.id));

        // Prewarm sticker cache for all relevant characters, then load messages
        const allMsgs = loadChatMessages(session.id);
        const msgs = allMsgs.length > INITIAL_LOAD ? allMsgs.slice(-INITIAL_LOAD) : allMsgs;
        const nextHasMore = allMsgs.length > INITIAL_LOAD;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        const charIds = session.isGroup && session.participantIds
            ? session.participantIds
            : [session.contactId];
        Promise.all(charIds.map(id => prewarmStickerCache(id))).then(() => {
            setStickerReady(true);
            needsInitialScrollRef.current = true;
            prevMsgCountRef.current = 0;
            visibleMessagesRef.current = msgs;
            setMessages(msgs);
        });

        // If a background generation is still in progress, show loading indicator.
        // Old or expired locks are cleared so the room cannot stay frozen forever.
        if (hasActiveGenerationLock(session.id)) {
            isGeneratingRef.current = true;
            setIsGenerating(true);
        } else {
            isGeneratingRef.current = false;
            setIsGenerating(false);
        }

        // Auto-reply logic for newly added friends with a greeting
        const freshSession = loadChatSessions().find(s => s.id === session.id);
        const alreadyReplied = freshSession?.autoReplied;

        if (session.isGroup && !alreadyReplied && msgs.length === 1 && msgs[0].role === "system") {
            // Group chat initial greeting: single API call for all members
            const sessions2 = loadChatSessions();
            const sessIdx2 = sessions2.findIndex(s => s.id === session.id);
            if (sessIdx2 !== -1) {
                sessions2[sessIdx2].autoReplied = true;
                saveChatSessions(sessions2);
            }

            void runManagedGeneration({ history: msgs });
        } else if (!session.isGroup && !alreadyReplied &&
            msgs.length === 2 &&
            msgs[0].role === "system" && msgs[0].content.includes("已添加了") &&
            msgs[1].role === "user") {

            const sessions = loadChatSessions();
            const sessIdx = sessions.findIndex(s => s.id === session.id);
            if (sessIdx !== -1) {
                sessions[sessIdx].autoReplied = true;
                saveChatSessions(sessions);
            }

            void runManagedGeneration({ history: msgs, onDecline: triggerReply });
        }

        // Friend request accepted: trigger AI reply (localStorage flag set by handleAcceptFriendRequest)
        const pendingKey = PENDING_REPLY_PREFIX + session.id;
        if (kvGet(pendingKey)) {
            kvRemove(pendingKey);
            void runManagedGeneration({ history: msgs, onDecline: triggerReply });
        }
    }, [session.id]);

    const needsInitialScrollRef = useRef(true);
    const prevMsgCountRef = useRef(0);
    const loadingMoreRef = useRef(false);
    const loadMoreScrollRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const offlineLoadMoreRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const loadMoreAnchorRef = useRef<ScrollAnchorSnapshot | null>(null);
    const loadMoreResizeObserverRef = useRef<ResizeObserver | null>(null);
    const loadMoreAnchorTimerRef = useRef<number | null>(null);
    const initialScrollVersionRef = useRef(0);
    const pendingSearchJumpRef = useRef<PendingMessageJump | null>(null);
    const searchJumpHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const stopLoadMoreAnchorTracking = useCallback(() => {
        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }
        loadMoreAnchorRef.current = null;
    }, []);

    useEffect(() => stopLoadMoreAnchorTracking, [stopLoadMoreAnchorTracking]);
    useEffect(() => () => {
        if (searchJumpHighlightTimerRef.current) clearTimeout(searchJumpHighlightTimerRef.current);
    }, []);

    const flashMessageHighlight = useCallback((messageId: string) => {
        setHighlightMessageId(messageId);
        if (searchJumpHighlightTimerRef.current) {
            clearTimeout(searchJumpHighlightTimerRef.current);
        }
        searchJumpHighlightTimerRef.current = setTimeout(() => {
            setHighlightMessageId(current => current === messageId ? null : current);
            searchJumpHighlightTimerRef.current = null;
        }, 2000);
    }, []);

    const captureScrollAnchor = useCallback((): ScrollAnchorSnapshot | null => {
        const el = scrollRef.current;
        if (!el) return null;
        const containerRect = el.getBoundingClientRect();
        const candidates = Array.from(el.querySelectorAll<HTMLElement>('[id^="message-"]'));
        for (const candidate of candidates) {
            const rect = candidate.getBoundingClientRect();
            if (rect.bottom <= containerRect.top) continue;
            if (rect.top >= containerRect.bottom) continue;
            return {
                messageId: candidate.id.replace(/^message-/, ""),
                offsetDelta: candidate.offsetTop - el.scrollTop,
            };
        }
        return null;
    }, []);

    const restoreScrollAnchor = useCallback((anchor: ScrollAnchorSnapshot | null): boolean => {
        const el = scrollRef.current;
        if (!el || !anchor) return false;
        const target = document.getElementById(`message-${anchor.messageId}`);
        if (!target) return false;
        el.scrollTop = target.offsetTop - anchor.offsetDelta;
        return true;
    }, []);

    const watchLoadMoreAnchorImages = useCallback((anchor: ScrollAnchorSnapshot | null) => {
        const el = scrollRef.current;
        if (!el || !anchor) {
            stopLoadMoreAnchorTracking();
            return;
        }
        const target = document.getElementById(`message-${anchor.messageId}`);
        if (!target) {
            stopLoadMoreAnchorTracking();
            return;
        }

        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }

        const targetTop = target.getBoundingClientRect().top;
        const imagesAboveAnchor = Array.from(el.querySelectorAll("img"))
            .filter(img => img.getBoundingClientRect().top < targetTop);

        if (imagesAboveAnchor.length === 0) {
            stopLoadMoreAnchorTracking();
            return;
        }

        const restoreAfterImageResize = () => {
            if (loadMoreAnchorRef.current !== anchor) return;
            restoreScrollAnchor(anchor);
            requestAnimationFrame(() => restoreScrollAnchor(anchor));
        };

        if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver(restoreAfterImageResize);
            imagesAboveAnchor.forEach(img => observer.observe(img));
            loadMoreResizeObserverRef.current = observer;
        }

        imagesAboveAnchor.forEach(img => {
            img.addEventListener("load", restoreAfterImageResize, { once: true });
            img.addEventListener("error", restoreAfterImageResize, { once: true });
            img.decode?.().then(restoreAfterImageResize).catch(() => {});
        });

        loadMoreAnchorTimerRef.current = window.setTimeout(() => {
            if (loadMoreAnchorRef.current === anchor) {
                stopLoadMoreAnchorTracking();
            }
        }, 3000);
    }, [restoreScrollAnchor, stopLoadMoreAnchorTracking]);

    const loadMore = useCallback(() => {
        if (!hasMore || loadingMoreRef.current) return;
        stopLoadMoreAnchorTracking();
        loadingMoreRef.current = true;
        initialScrollVersionRef.current += 1;
        const el = scrollRef.current;
        if (el) {
            loadMoreAnchorRef.current = captureScrollAnchor();
            loadMoreScrollRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        const allMsgs = loadChatMessages(session.id);
        const currentCount = messages.length;
        const nextCount = Math.min(currentCount + LOAD_MORE_COUNT, allMsgs.length);
        if (nextCount <= currentCount) {
            hasMoreRef.current = false;
            setHasMore(false);
            stopLoadMoreAnchorTracking();
            loadMoreScrollRestoreRef.current = null;
            loadingMoreRef.current = false;
            return;
        }
        const nextMessages = allMsgs.slice(-nextCount);
        const nextHasMore = nextCount < allMsgs.length;
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [captureScrollAnchor, hasMore, messages.length, session.id, stopLoadMoreAnchorTracking]);
    // useLayoutEffect: runs synchronously after DOM mutation, before browser paint
    // Prevents flash of wrong scroll position, works reliably under transform: scale()
    const displayMessages = useMemo(() => {
        return [...messages, ...transientMessages]
            .map((msg, index) => ({ msg, index }))
            .sort((a, b) => {
                const orderDiff = compareChatMessages(a.msg, b.msg);
                return orderDiff !== 0 ? orderDiff : a.index - b.index;
            })
            .map(item => item.msg);
    }, [messages, transientMessages]);

    useLayoutEffect(() => {
        const el = scrollRef.current;
        const anchor = loadMoreAnchorRef.current;
        const loadMoreRestore = loadMoreScrollRestoreRef.current;
        if (loadMoreRestore) {
            if (el && !restoreScrollAnchor(anchor)) {
                el.scrollTop = loadMoreRestore.scrollTop + (el.scrollHeight - loadMoreRestore.scrollHeight);
            }
            loadMoreScrollRestoreRef.current = null;
            loadingMoreRef.current = false;
            prevMsgCountRef.current = displayMessages.length;
            watchLoadMoreAnchorImages(anchor);
            return;
        }

        const pendingJump = pendingSearchJumpRef.current;
        if (pendingJump && el) {
            const jumpIds = pendingJump.fallbackMessageId && pendingJump.fallbackMessageId !== pendingJump.messageId
                ? [pendingJump.messageId, pendingJump.fallbackMessageId]
                : [pendingJump.messageId];
            const targetId = jumpIds.find(id => document.getElementById(`message-${id}`));
            const target = targetId ? document.getElementById(`message-${targetId}`) as HTMLElement | null : null;
            if (targetId && target) {
                pendingSearchJumpRef.current = null;
                scrollElementWithinContainer(el, target, { behavior: "smooth", block: "center" });
                flashMessageHighlight(targetId);
            } else {
                pendingSearchJumpRef.current = null;
            }
            prevMsgCountRef.current = displayMessages.length;
            return;
        }

        if (needsInitialScrollRef.current && displayMessages.length > 0 && el) {
            needsInitialScrollRef.current = false;
            prevMsgCountRef.current = displayMessages.length;
            const scrollVersion = ++initialScrollVersionRef.current;

            // Wait for all images inside the scroll container to finish loading, then scroll once
            const imgs = Array.from(el.querySelectorAll("img"));
            const pending = imgs.filter(img => !img.complete);
            console.log(`[SCROLL] imgs total=${imgs.length}, pending=${pending.length}`);

            if (pending.length === 0) {
                el.scrollTop = el.scrollHeight;
                console.log(`[SCROLL] done (no pending), sH=${el.scrollHeight}`);
            } else {
                let loaded = 0;
                const onDone = () => {
                    loaded++;
                    if (loaded >= pending.length) {
                        if (initialScrollVersionRef.current !== scrollVersion || loadingMoreRef.current) return;
                        el.scrollTop = el.scrollHeight;
                        console.log(`[SCROLL] done (all loaded), sH=${el.scrollHeight}`);
                    }
                };
                for (const img of pending) {
                    img.addEventListener("load", onDone, { once: true });
                    img.addEventListener("error", onDone, { once: true });
                }
            }
        } else if (displayMessages.length > prevMsgCountRef.current && el) {
            el.scrollTop = el.scrollHeight;
        }
        prevMsgCountRef.current = displayMessages.length;
    }, [displayMessages, flashMessageHighlight, restoreScrollAnchor, watchLoadMoreAnchorImages]);

    useLayoutEffect(() => {
        if (!offlineMode) return;
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [offlineMode, offlineTurns.length, isOfflineGenerating, pendingOfflineUserText]);

    // Sync current session+messages to debug store for DebugPromptPanel
    useEffect(() => {
        setDebugChatState({ session, messages });
        return () => { setDebugChatState(null); };
    }, [session, messages]);

    // Listen for AI-initiated call triggers from follow-up service
    useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                // Only handle call if this ChatRoom is currently visible
                if (!isChatRoomElementVisible(wrapperRef.current)) return;
                setCallInitiator("character");
                if (detail.type === "voice") setShowVoiceCall(true);
                else if (detail.type === "video") setShowVideoCall(true);
                // Dismiss the global incoming-call bar (if showing)
                window.dispatchEvent(new CustomEvent("incoming-call-dismiss"));
            }
        };
        window.addEventListener("ai-call-trigger", handler);
        return () => window.removeEventListener("ai-call-trigger", handler);
    }, [session.id]);

    // Helper: handle AI accepting/declining user's red packet or transfer
    const buildAssistantActionEditMeta = (rawResponseText: string) => ({
        responseBatchId: createResponseBatchId(),
        rawResponseText,
    });

    const handleAIMediaAction = (actionType: string, charN: string, userN: string) => {
        // Find the target message in current messages (most recent matching user message with pending status)
        const targetMediaType = actionType.includes("payment_request")
            ? "payment_request"
            : actionType.includes("red_packet") ? "red_packet" : "transfer";
        const targetMsg = [...messages].reverse().find(
            m => m.role === "user" && m.mediaType === targetMediaType && m.mediaData?.status === "pending"
        );
        if (!targetMsg) return;

        let newStatus: "opened" | "received" | "declined" | "paid";
        let sysText: string;
        let rawResponseText: string;
        if (actionType === "accept_red_packet") {
            newStatus = "opened";
            const amt = targetMsg.mediaData?.amount;
            const amtStr = amt != null ? `，金额:${amt}元` : "";
            sysText = `${charN}领取了${userN}的红包${amtStr}`;
            rawResponseText = `[${charN}领取了${userN}的红包]`;
        } else if (actionType === "decline_red_packet") {
            newStatus = "declined";
            sysText = `${charN}退回了${userN}的红包`;
            rawResponseText = `[${charN}退回了${userN}的红包]`;
        } else if (actionType === "accept_transfer") {
            newStatus = "received";
            sysText = `${charN}领取了${userN}的转账`;
            rawResponseText = `[${charN}领取了${userN}的转账]`;
        } else if (actionType === "accept_payment_request") {
            newStatus = "paid";
            sysText = `${charN}接受了${userN}的代付请求`;
            rawResponseText = `[${charN}接受了${userN}的代付]`;
            settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: true,
                payerCharacterId: session.contactId,
                payerCharacterName: charN,
            });
        } else if (actionType === "decline_payment_request") {
            newStatus = "declined";
            sysText = `${charN}拒绝了${userN}的代付请求`;
            rawResponseText = `[${charN}拒绝了${userN}的代付]`;
            settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: false,
                payerCharacterId: session.contactId,
                payerCharacterName: charN,
            });
        } else {
            newStatus = "declined";
            sysText = `${charN}拒收了${userN}的转账`;
            rawResponseText = `[${charN}拒收了${userN}的转账]`;
        }

        const refundReason = actionType === "decline_red_packet" ? "红包退回" : actionType === "decline_transfer" ? "转账退回" : null;
        const updatedMediaData = {
            ...(refundReason ? refundOutgoingMoneyMessage(targetMsg, refundReason) : targetMsg.mediaData),
            status: newStatus,
            ...(targetMediaType === "payment_request" ? {
                paymentResolvedAt: new Date().toISOString(),
                paymentPayerId: session.contactId,
                paymentPayerName: charN,
            } : {}),
        };
        updateMessageMediaData(targetMsg.id, updatedMediaData);
        setMessages(prev => prev.map(m =>
            m.id === targetMsg.id ? { ...m, mediaData: updatedMediaData } : m
        ));
        // Insert action notification (correct role + mediaType for prompt formatting)
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: sysText,
            mediaType: actionType as ChatMessage["mediaType"],
            ...buildAssistantActionEditMeta(rawResponseText),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    // ── 群聊红包/转账动作处理 ──
    // 获取消息发送人显示名（user→用户名，assistant→角色名）
    const getMsgSender = (m: ChatMessage) =>
        m.role === "user" ? (userIdentity?.name || "你") : (m.senderName || "未知");

    // 红包：按 ownerName 匹配发送人，领取/退回
    // 拼手气红包：随机分配金额（二倍均值法）
    const calcRedPacketShare = (totalAmount: number, claimedAmounts: Record<string, number>, totalRecipients: number): number => {
        const claimedTotal = Object.values(claimedAmounts).reduce((s, v) => s + v, 0);
        const remaining = totalAmount - claimedTotal;
        const claimedCount = Object.keys(claimedAmounts).length;
        const leftCount = totalRecipients - claimedCount;
        if (leftCount <= 1) return Math.round(remaining * 100) / 100; // 最后一个人拿剩余
        const avg = remaining / leftCount;
        const max = avg * 2;
        const share = Math.max(0.01, Math.random() * max);
        return Math.round(Math.min(share, remaining - 0.01 * (leftCount - 1)) * 100) / 100;
    };

    const handleGroupRedPacketAction = (action: "accept" | "decline", claimerName: string, ownerName?: string) => {
        // 从 localStorage 读最新数据，避免 processGroupParts 循环中多人领取时闭包过期
        const freshMessages = loadChatMessages(session.id);
        const targetMsg = [...freshMessages].reverse().find(m => {
            if (m.mediaType !== "red_packet") return false;
            if (m.mediaData?.status !== "pending" && m.mediaData?.status !== "opened") return false;
            // 已被领完的跳过
            if (m.mediaData?.status === "opened") {
                const cnt = m.mediaData?.count || 1;
                if ((m.mediaData?.claimedBy?.length || 0) >= cnt) return false;
            }
            if (!ownerName) return true;
            return getMsgSender(m) === ownerName;
        });
        if (!targetMsg) return;
        // 已领过的不能重复领
        if (targetMsg.mediaData?.claimedBy?.includes(claimerName)) return;
        const owner = ownerName || getMsgSender(targetMsg);
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        // 发红包的人自己不能领
        if (claimerName === owner) return;
        const totalRecipients = targetMsg.mediaData?.count || 1;
        // 已领满则拒绝
        if ((targetMsg.mediaData?.claimedBy?.length || 0) >= totalRecipients) return;
        if (action === "accept") {
            const prevAmounts = targetMsg.mediaData?.claimedAmounts || {};
            const share = calcRedPacketShare(targetMsg.mediaData?.amount || 0, prevAmounts, totalRecipients);
            const claimedBy = [...(targetMsg.mediaData?.claimedBy || []), claimerName];
            const claimedAmounts = { ...prevAmounts, [claimerName]: share };
            // 所有人都领完才标记 opened，否则保持 pending 让其他人继续领
            const allClaimed = claimedBy.length >= totalRecipients;
            const newStatus = allClaimed ? "opened" as const : "pending" as const;
            const updatedData = { ...targetMsg.mediaData, status: newStatus, claimedBy, claimedAmounts };
            updateMessageMediaData(targetMsg.id, updatedData);
            setMessages(prev => prev.map(m => m.id === targetMsg.id ? { ...m, mediaData: updatedData } : m));
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "assistant",
                content: `${claimerName}领取了${ownerDisplay}的红包，金额:${share}元`,
                mediaType: "accept_red_packet",
                mediaData: { claimer: claimerName, owner: ownerDisplay },
                senderName: claimerName,
                ...buildAssistantActionEditMeta(`[${claimerName}领取了${ownerDisplay}的红包]`),
            });
            setMessages(prev => [...prev, sysMsg]);
        } else {
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "assistant",
                content: `${claimerName}退回了${ownerDisplay}的红包`,
                mediaType: "decline_red_packet",
                mediaData: { claimer: claimerName, owner: ownerDisplay },
                senderName: claimerName,
                ...buildAssistantActionEditMeta(`[${claimerName}退回了${ownerDisplay}的红包]`),
            });
            setMessages(prev => [...prev, sysMsg]);
        }
    };

    // 转账：按 ownerName 匹配发送人，且验证 claimerName === recipientName
    const handleGroupTransferAction = (action: "accept" | "decline", claimerName: string, ownerName?: string) => {
        const freshMessages = loadChatMessages(session.id);
        const targetMsg = [...freshMessages].reverse().find(m => {
            if (m.mediaType !== "transfer" || m.mediaData?.status !== "pending") return false;
            if (!ownerName) return true;
            const sender = m.mediaData?.senderName || getMsgSender(m);
            return sender === ownerName;
        });
        if (!targetMsg) return;
        // 验证：只有收款人才能接受/拒收
        const recipient = targetMsg.mediaData?.recipientName;
        if (recipient && recipient !== claimerName) return; // 非收款人，操作无效
        const owner = ownerName || targetMsg.mediaData?.senderName || getMsgSender(targetMsg);
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        const newStatus = action === "accept" ? "received" as const : "declined" as const;
        const refundData = action === "decline" && targetMsg.role === "user"
            ? refundOutgoingMoneyMessage(targetMsg, "转账退回")
            : targetMsg.mediaData;
        const updatedData = { ...refundData, status: newStatus };
        updateMessageMediaData(targetMsg.id, updatedData);
        setMessages(prev => prev.map(m => m.id === targetMsg.id ? { ...m, mediaData: updatedData } : m));
        const isAccept = action === "accept";
        const sysText = isAccept
            ? `${claimerName}领取了${ownerDisplay}的转账`
            : `${claimerName}退回了${ownerDisplay}的转账`;
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: sysText,
            mediaType: isAccept ? "accept_transfer" : "decline_transfer",
            mediaData: { claimer: claimerName, owner: ownerDisplay },
            senderName: claimerName,
            ...buildAssistantActionEditMeta(
                isAccept
                    ? `[${claimerName}领取了${ownerDisplay}的转账]`
                    : `[${claimerName}退回了${ownerDisplay}的转账]`
            ),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    const handleGroupPaymentRequestAction = (action: "accept" | "decline", claimerName: string, ownerName?: string) => {
        const freshMessages = loadChatMessages(session.id);
        const targetMsg = [...freshMessages].reverse().find(m => {
            if (m.mediaType !== "payment_request" || m.mediaData?.status !== "pending") return false;
            if (!ownerName) return true;
            const sender = m.mediaData?.paymentRequesterName || m.mediaData?.senderName || getMsgSender(m);
            return sender === ownerName;
        });
        if (!targetMsg) return;
        const owner = ownerName || targetMsg.mediaData?.paymentRequesterName || targetMsg.mediaData?.senderName || getMsgSender(targetMsg);
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        const isAccept = action === "accept";
        const updatedData = {
            ...targetMsg.mediaData,
            status: isAccept ? "paid" as const : "declined" as const,
            paymentResolvedAt: new Date().toISOString(),
            paymentPayerName: claimerName,
        };
        if (targetMsg.role === "user") {
            settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: isAccept,
                payerCharacterName: claimerName,
            });
        }
        updateMessageMediaData(targetMsg.id, updatedData);
        setMessages(prev => prev.map(m => m.id === targetMsg.id ? { ...m, mediaData: updatedData } : m));
        const sysText = isAccept
            ? `${claimerName}接受了${ownerDisplay}的代付请求`
            : `${claimerName}拒绝了${ownerDisplay}的代付请求`;
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: sysText,
            mediaType: isAccept ? "accept_payment_request" : "decline_payment_request",
            mediaData: { claimer: claimerName, owner: ownerDisplay },
            senderName: claimerName,
            ...buildAssistantActionEditMeta(
                isAccept
                    ? `[${claimerName}接受了${ownerDisplay}的代付]`
                    : `[${claimerName}拒绝了${ownerDisplay}的代付]`
            ),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    // Group admin action from AI output: validate permission + apply.
    // Returns display fields, or null when the tag must be silently dropped.
    const applyAIGroupAdminAction = (actorCharacterId: string, data: ChatMessage["mediaData"]) => {
        if (!session.isGroup || !data?.adminAction) return null;
        const action = data.adminAction as GroupAdminAction;
        const userN = userIdentity?.name || "用户";
        let actorKey = resolveGroupMemberKeyByName(session, data.adminActorName || "", userN);
        // 兼容无角色名前缀的标签（模型漏写名字）：默认用消息发送者本人作为执行人
        if (!actorKey && (session.participantIds || []).includes(actorCharacterId)) {
            actorKey = actorCharacterId;
        }
        // 执行人必须是输出该标签的角色本人
        if (!actorKey || actorKey !== actorCharacterId) return null;
        // 改群名是对群本身操作，执行人即目标，无需解析成员名
        const targetKey = action === "dissolve"
            ? GROUP_SELF_KEY
            : (action === "rename" || action === "set_announcement" || action === "add_todo" || action === "complete_todo" || action === "remove_todo" || action === "leave_group")
                ? actorKey
                : resolveGroupMemberKeyByName(session, data.adminTargetName || "", userN, { includeOutsiders: action === "invite" });
        if (!targetKey) return null;
        if (!canGroupAdminAct(session, actorKey, action, targetKey)) return null;
        applyGroupAdminAction(session, action, actorKey, targetKey, data.adminMuteMinutes, data.newGroupName, data.newAnnouncement, data.todoText);
        const actorDisplay = getGroupMemberDisplayName(actorKey, userN);
        // 成员操作（踢/禁言/拉人/管理员/转让）显示被操作成员名；
        // 内容操作（公告/待办）显示内容文本；改群名显示新群名
        const targetDisplay = action === "rename"
            ? (data.newGroupName || session.groupName || "")
            : (action === "set_announcement" || action === "add_todo" || action === "complete_todo" || action === "remove_todo")
                ? (data.newAnnouncement || data.todoText || session.groupName || "")
                : getGroupMemberDisplayName(targetKey, userN);
        return {
            content: buildGroupAdminNoticeText(action, actorDisplay, targetDisplay, data.adminMuteMinutes),
            mediaData: {
                adminAction: action,
                adminActorName: actorDisplay,
                adminTargetName: targetDisplay,
                ...(action === "mute" ? { adminMuteMinutes: data.adminMuteMinutes || 10 } : {}),
                ...(action === "rename" ? { newGroupName: data.newGroupName } : {}),
                ...(action === "set_announcement" ? { newAnnouncement: data.newAnnouncement } : {}),
                ...(action === "add_todo" || action === "complete_todo" || action === "remove_todo" ? { todoText: data.todoText } : {}),
            } as ChatMessage["mediaData"],
            senderName: actorDisplay,
        };
    };

    /**
     * 1:1 私聊里角色管理自己所在的群（群聊场景走 applyAIGroupAdminAction）。
     * 私聊会话本身 isGroup=false，群管理标签会被上面那个函数直接丢弃；
     * 这里改为：找到该角色作为群主/管理员所在、最近活跃的未解散群，对其执行动作。
     */
    const applyAIOneToOneGroupAdminAction = (actorCharacterId: string, data: ChatMessage["mediaData"]) => {
        if (!data?.adminAction) return null;
        const action = data.adminAction as GroupAdminAction;
        const userN = userIdentity?.name || "用户";
        const sessions = loadChatSessions();
        const targetGroup = sessions
            .filter(s => s.isGroup && !s.dissolved && (s.participantIds || []).includes(actorCharacterId))
            .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
            .find(s => {
                const role = getGroupRole(s, actorCharacterId);
                return role === "owner" || role === "admin";
            });
        if (!targetGroup) return null;
        let actorKey = resolveGroupMemberKeyByName(targetGroup, data.adminActorName || "", userN);
        // 兼容无角色名前缀的标签：默认用消息发送者本人作为执行人
        if (!actorKey && (targetGroup.participantIds || []).includes(actorCharacterId)) {
            actorKey = actorCharacterId;
        }
        if (!actorKey || actorKey !== actorCharacterId) return null;
        const targetKey = action === "dissolve"
            ? GROUP_SELF_KEY
            : (action === "rename" || action === "set_announcement" || action === "add_todo" || action === "complete_todo" || action === "remove_todo" || action === "leave_group")
                ? actorKey
                : resolveGroupMemberKeyByName(targetGroup, data.adminTargetName || "", userN, { includeOutsiders: action === "invite" });
        if (!targetKey) return null;
        if (!canGroupAdminAct(targetGroup, actorKey, action, targetKey)) return null;
        applyGroupAdminAction(targetGroup, action, actorKey, targetKey, data.adminMuteMinutes, data.newGroupName, data.newAnnouncement, data.todoText);
        // 持久化 + 通知会话列表刷新
        const freshSessions = loadChatSessions();
        const idx = freshSessions.findIndex(s => s.id === targetGroup.id);
        if (idx >= 0) {
            freshSessions[idx] = targetGroup;
            saveChatSessions(freshSessions);
        }
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: targetGroup.id } }));
            window.dispatchEvent(new CustomEvent("weixin-messages-updated", { detail: { sessionId: targetGroup.id } }));
        }
        const actorDisplay = getGroupMemberDisplayName(actorKey, userN);
        // 同 applyAIGroupAdminAction：成员操作显示成员名，内容操作显示内容，改群名显示新名
        const targetDisplay = action === "rename"
            ? (data.newGroupName || targetGroup.groupName || "")
            : (action === "set_announcement" || action === "add_todo" || action === "complete_todo" || action === "remove_todo")
                ? (data.newAnnouncement || data.todoText || targetGroup.groupName || "")
                : getGroupMemberDisplayName(targetKey, userN);
        return {
            content: buildGroupAdminNoticeText(action, actorDisplay, targetDisplay, data.adminMuteMinutes),
            mediaData: {
                adminAction: action,
                adminActorName: actorDisplay,
                adminTargetName: targetDisplay,
                ...(action === "mute" ? { adminMuteMinutes: data.adminMuteMinutes || 10 } : {}),
                ...(action === "rename" ? { newGroupName: data.newGroupName } : {}),
                ...(action === "set_announcement" ? { newAnnouncement: data.newAnnouncement } : {}),
                ...(action === "add_todo" || action === "complete_todo" || action === "remove_todo" ? { todoText: data.todoText } : {}),
            } as ChatMessage["mediaData"],
            senderName: actorDisplay,
        };
    };

    /**
     * 角色主动发好友申请（1:1 与群聊通用）。
     * 拦截 AI 回复里的 [加好友] 类标签后调用：已是好友/已有待处理申请则跳过去重；
     * 否则写入本地待处理申请、刷新通讯录红点、弹 toast、在聊天里留一条系统消息。
     */
    const applyAIProactiveFriendRequest = (actorCharacterId: string, message: string) => {
        // 已是好友：不再发申请
        const contacts = loadChatContacts();
        if (contacts.some(c => c.characterId === actorCharacterId)) return;
        // 已有待处理申请：避免重复刷屏
        const pending = getPendingFriendRequests();
        if (pending.some(r => r.characterId === actorCharacterId)) return;
        const char = loadCharacters().find(c => c.id === actorCharacterId);
        const name = char?.name || "对方";
        const note = message?.trim() || "";
        addFriendRequest(actorCharacterId, note || "想加你为好友", pending.length + 1);
        dispatchFriendRequestUpdated();
        showChatToast(`${name} 向你发来了好友申请`);
        pushChatMessage({
            sessionId: session.id,
            role: "system",
            content: note ? `${name} 向你发来了好友申请：${note}` : `${name} 向你发来了好友申请`,
            status: "sent",
        });
    };

    // Helper: process group chat AI response parts with media filtering
    const processGroupParts = async (
        results: { characterId: string; characterName: string; responseText: string }[],
        msgsSetter: typeof setMessages,
        guard?: GenerationRunGuard,
        roundReasoning?: string,
    ) => {
        throwIfGenerationStopped(guard);
        // 按需生图硬开关：用户最近明确要照片时，群聊角色回复的 [照片:] 才放行
        const allowImageTags = true;
        const responseRoundId = createResponseRoundId();
        const editableResponseText = buildEditableGroupRoundText(results);
        // 群聊一轮回复只有一份思维链，挂到本轮第一条落库消息上
        let reasoningAttached = !roundReasoning;
        const takeRoundReasoning = (): string | undefined => {
            if (reasoningAttached) return undefined;
            reasoningAttached = true;
            return roundReasoning;
        };
        const imageReplacementTasks: Promise<unknown>[] = [];
        const currentStateByCharacter = new Map<string, StateValue[]>();
        const getCurrentStateForCharacter = (characterId: string): StateValue[] => {
            const cached = currentStateByCharacter.get(characterId);
            if (cached) return cached;
            const latest = getLatestCharacterStateValues(characterId);
            currentStateByCharacter.set(characterId, latest);
            return latest;
        };
        let isFirst = true;
        for (const r of results) {
            throwIfGenerationStopped(guard);
            // 被踢出或禁言中的角色本轮不再发声
            if (!(session.participantIds || []).includes(r.characterId)) continue;
            if (isGroupMuted(session, r.characterId)) continue;
            const responseBatchId = createResponseBatchId();
            const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(r.responseText, getCurrentStateForCharacter(r.characterId), { allowImageTags });
            const parts = stripInvalidStickerParts(rawParts, r.characterId);
            let attachedState = false;
            let savedAnyPart = false;
            for (const part of parts) {
                throwIfGenerationStopped(guard);
                // Filter action types
                if (part.mediaType === "voice_call" || part.mediaType === "video_call") {
                    if (session.isSpectator) continue; // 围观群不能把用户卷进群通话
                    const callType = part.mediaType === "voice_call" ? "voice" : "video";
                    const isHidden = !mountedRef.current || !isChatRoomElementVisible(wrapperRef.current);
                    if (isHidden) {
                        window.dispatchEvent(new CustomEvent("ai-call-trigger", {
                            detail: { sessionId: session.id, type: callType, characterName: r.characterName },
                        }));
                    } else {
                        setCallInitiator("character");
                        setCallInitiatorName(r.characterName);
                        if (callType === "voice") setShowVoiceCall(true);
                        else setShowVideoCall(true);
                    }
                    continue;
                }
                if (part.mediaType === "accept_red_packet") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupRedPacketAction("accept", claimer, owner);
                    continue;
                }
                if (part.mediaType === "decline_red_packet") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupRedPacketAction("decline", claimer, owner);
                    continue;
                }
                if (part.mediaType === "accept_transfer") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupTransferAction("accept", claimer, owner);
                    continue;
                }
                if (part.mediaType === "decline_transfer") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupTransferAction("decline", claimer, owner);
                    continue;
                }
                if (part.mediaType === "accept_payment_request") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupPaymentRequestAction("accept", claimer, owner);
                    continue;
                }
                if (part.mediaType === "decline_payment_request") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupPaymentRequestAction("decline", claimer, owner);
                    continue;
                }
                if (part.mediaType === "group_admin_notice") {
                    if (!isFirst) await abortableDelay(800, guard?.signal);
                    throwIfGenerationStopped(guard);
                    // 角色自主建群：单独分支（新建一个会话，不走「对现有群应用动作」逻辑）
                    if (part.mediaData?.adminAction === "create_group") {
                        const created = applyAIProactiveGroupCreate(r.characterId, part.mediaData);
                        if (created) {
                            showChatToast(`${part.mediaData.adminActorName || r.characterName} 创建了群聊「${created.groupName}」并把你拉了进去`);
                        }
                        continue;
                    }
                    const applied = session.isGroup
                        ? applyAIGroupAdminAction(r.characterId, part.mediaData)
                        : applyAIOneToOneGroupAdminAction(r.characterId, part.mediaData);
                    if (!applied) continue; // 无权限/名字不合法：整个标签静默丢弃
                    isFirst = false;
                    // 带上段落自己的 batch 元数据（与拍一拍同款）：
                    // 投影层按 batch 连续排布，缺了会被后续气泡挤到整段末尾
                    const msg = pushChatMessage({
                        sessionId: session.id, role: "assistant",
                        content: applied.content,
                        mediaType: "group_admin_notice",
                        mediaData: applied.mediaData,
                        responseBatchId,
                        rawResponseText: r.responseText,
                        responseRoundId,
                        editableResponseText,
                        // 系统小字样式不显示面板，不在这里挂载（见 canCarryFoldedPanel）
                        senderCharacterId: r.characterId,
                        senderName: applied.senderName,
                    });
                    savedAnyPart = true;
                    msgsSetter(prev => [...prev, msg]);
                    continue;
                }
                // Poke: keep it as a poke media message so UI renders it as a system notice.
                if (part.mediaType === "poke") {
                    const pokeSender = (part.mediaData?.pokeSender === "我" ? r.characterName : part.mediaData?.pokeSender) || r.characterName;
                    const pokeTarget = part.mediaData?.pokeTarget || "某人";
                    if (!isFirst) await abortableDelay(800, guard?.signal);
                    throwIfGenerationStopped(guard);
                    isFirst = false;
                    const msg = pushChatMessage({
                        sessionId: session.id, role: "assistant",
                        content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                        mediaType: "poke",
                        mediaData: { pokeSender, pokeTarget },
                        responseBatchId,
                        rawResponseText: r.responseText,
                        responseRoundId,
                        editableResponseText,
                        // 系统小字样式不显示面板，不在这里挂载（见 canCarryFoldedPanel）
                        senderCharacterId: r.characterId,
                        senderName: pokeSender,
                    });
                    savedAnyPart = true;
                    msgsSetter(prev => [...prev, msg]);
                    dispatchChatMessageNotice({
                        sessionId: session.id,
                        senderName: session.groupName || "群聊",
                        body: `${pokeSender}: ${msg.content}`.slice(0, 80),
                        isGroup: true,
                    });
                    continue;
                }
                // 群聊里角色也能主动加好友：拦截 [加好友] 类标签 → 发起申请 + 从气泡文本剥离
                const fg = ADD_FRIEND_TAG_RE.exec(part.content);
                if (fg) {
                    applyAIProactiveFriendRequest(r.characterId, fg[1] || "");
                    part.content = part.content.replace(ADD_FRIEND_TAG_RE, "").trim();
                    if (!part.content) continue; // 整条消息只有标签：不发空气泡
                }
                // 群聊里角色剧情变化也能更新自己的日程：拦截 [日程更新] 标签 → 同步日历 + 从气泡文本剥离
                const sd = SCHEDULE_UPDATE_TAG_RE.exec(part.content);
                if (sd) {
                    const applied = applyScheduleUpdateForCharacter(r.characterId, sd[1] || "");
                    if (applied.ok) {
                        window.dispatchEvent(new CustomEvent("calendar-updated"));
                    }
                    part.content = part.content.replace(SCHEDULE_UPDATE_TAG_RE, "").trim();
                    if (!part.content) continue; // 整条消息只有标签：不发空气泡
                }
                if (!isFirst) await abortableDelay(800, guard?.signal);
                throwIfGenerationStopped(guard);
                isFirst = false;
                const attachHere = !attachedState && canCarryFoldedPanel(part);
                const draft = buildAssistantMessageDraft(part, {
                    sessionId: session.id,
                    role: "assistant",
                    content: part.content,
                    mediaType: part.mediaType,
                    mediaData: part.mediaData,
                    responseBatchId,
                    rawResponseText: r.responseText,
                    responseRoundId,
                    editableResponseText,
                    statusPanel: attachHere && statusPanel ? statusPanel : undefined,
                    statusRegionMode: customStatusActive && attachHere && statusPanel ? "custom" as const : undefined,
                    innerMonologue: attachHere && innerMonologue ? innerMonologue : undefined,
                    reasoningText: takeRoundReasoning(),
                    stateValues: attachHere && stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues: attachHere ? freshStateValues : undefined,
                    senderCharacterId: r.characterId,
                    senderName: r.characterName,
                }, guard);
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage(draft);
                imageReplacementTasks.push(scheduleGeneratedImageReplacement(msg, r.characterId, guard));
                if (attachHere) attachedState = true;
                savedAnyPart = true;
                msgsSetter(prev => [...prev, msg]);
                const body = msg.content.trim()
                    || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image" && msg.mediaData?.label
                        ? `发了一张照片: ${msg.mediaData.label}`
                        : (msg.mediaType ? "发来一条消息" : ""));
                dispatchChatMessageNotice({
                    sessionId: session.id,
                    senderName: session.groupName || "群聊",
                    body: `${r.characterName}: ${body}`.slice(0, 80),
                    isGroup: true,
                });
            }
            // 面板没落到任何正常气泡上（纯静默，或整段只有拍一拍/群管理通知）→ 补空消息驮面板
            if (!attachedState && (statusPanel || innerMonologue || stateValues.length > 0)) {
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: "",
                    responseBatchId,
                    rawResponseText: r.responseText,
                    responseRoundId,
                    editableResponseText,
                    statusPanel,
                    statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                    innerMonologue,
                    reasoningText: takeRoundReasoning(),
                    stateValues: stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues,
                    senderCharacterId: r.characterId,
                    senderName: r.characterName,
                });
                msgsSetter(prev => [...prev, msg]);
            }
            if (stateValues.length > 0) {
                currentStateByCharacter.set(r.characterId, stateValues);
            }
        }
        if (imageReplacementTasks.length > 0) {
            await Promise.allSettled(imageReplacementTasks);
            throwIfGenerationStopped(guard);
        }
    };

    // AI auto-play: search & play a song by title/artist when AI recommends music
    const autoPlayMusic = async (title: string, charName: string, artist?: string) => {
        const musicBridge = getMusicControlBridge();
        if (!musicBridge) { console.warn("[AutoPlay] MusicPlayer not available"); return; }
        try {
            const found = await findPlayableMatch(title, artist);
            if (!found) {
                const playMsg = pushChatMessage({ sessionId: session.id, role: "system", content: `${charName}播放了「${title}」`, mediaType: "music_notify" });
                const failMsg = pushChatMessage({ sessionId: session.id, role: "system", content: "没有找到这个音乐哦~", mediaType: "music_not_found", mediaData: { musicTitle: title } });
                setMessages(prev => [...prev, playMsg, failMsg]);
                return;
            }

            let playedTitle = title;
            const { result: match, playUrl } = found;
            if (match.source === "local" && match.localTrack) {
                await musicBridge.playTrack(match.localTrack);
                playedTitle = match.localTrack.title;
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                playedTitle = detail?.name || r.name;
                await musicBridge.playTrack({
                    id: `netease_${r.id}`,
                    title: playedTitle,
                    artist: detail?.artists || r.artists,
                    duration: r.duration / 1000,
                    coverUrl: detail?.coverUrl,
                    lyrics,
                    liked: false,
                    addedAt: new Date().toISOString(),
                });
            }
            const okMsg = pushChatMessage({ sessionId: session.id, role: "system", content: `${charName}播放了「${playedTitle}」`, mediaType: "music_notify" });
            setMessages(prev => [...prev, okMsg]);
        } catch (err) {
            console.warn("[AutoPlay] Failed:", err);
            const playMsg = pushChatMessage({ sessionId: session.id, role: "system", content: `${charName}播放了「${title}」`, mediaType: "music_notify" });
            const failMsg = pushChatMessage({ sessionId: session.id, role: "system", content: "没有找到这个音乐哦~" });
            setMessages(prev => [...prev, playMsg, failMsg]);
        }
    };

    // ── Toast helper ──
    const clearChatToast = () => {
        clearTimeout(chatToastTimer.current);
        setChatToast(null);
    };

    const showChatToast = (text: string, duration = 2000) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
        if (duration > 0) {
            chatToastTimer.current = setTimeout(() => setChatToast(null), duration);
        }
    };

    const showPersistentChatToast = (text: string) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
    };

    // v1.7.168：生图回调（useCallback 依赖为空）里也要能弹提示，
    // 又不想因为 showChatToast 每次渲染重建把下游 useCallback 全冲掉，这里用 ref 取最新实现。
    const showChatToastRef = useRef<(text: string, duration?: number) => void>(() => {});
    showChatToastRef.current = showChatToast;

    const clearStuckGeneration = () => {
        const cancelledRun = cancelGenerationRun(session.id);
        cancelBackgroundGeneration(session.id);
        cancelBailoutKey(`reply:${session.id}`);
        if (cancelledRun?.pendingNativeToolCalls.length) {
            for (const call of cancelledRun.pendingNativeToolCalls) {
                pushChatMessage({
                    sessionId: session.id,
                    role: "tool",
                    content: "本次动作已被用户取消。",
                    mediaType: "tool_result",
                    nativeToolResult: {
                        toolCallId: call.id,
                        name: call.name,
                        content: "本次动作已被用户取消。",
                    },
                });
            }
        }
        // 清理活人感延迟
        if (lifelikeTimerRef.current) {
            clearTimeout(lifelikeTimerRef.current);
            lifelikeTimerRef.current = null;
        }
        if (lifelikeSkipRef.current) {
            lifelikeSkipRef.current();
            lifelikeSkipRef.current = null;
        }
        setLifelikeWaiting(false);
        isGeneratingRef.current = false;
        setIsGenerating(false);
        clearGenerationLock(session.id);
        setPendingGenerate(true);
        syncMessagesFromStorage();
        showChatToast("已停止本轮生成");
    };

    const clearOfflineGeneration = () => {
        const cancelled = cancelOfflineGenerationRun(session.id);
        if (!cancelled && !isOfflineGenerating) return;
        const pendingText = offlineGenerationInputRef.current || pendingOfflineUserText;
        offlineTextInputRef.current?.restoreIfEmpty(pendingText);
        setPendingOfflineUserText("");
        offlineGenerationInputRef.current = "";
        setIsOfflineGenerating(false);
        showChatToast("已停止线下生成");
    };

    const stripEditableToolTags = (text: string) => text
        .replace(/\[[^\]]*?(?:获取指令|获取工具)[:：][^\]]*\]/g, "")
        .replace(/\[[^\]]*?(?:执行动作|工具调用)[:：][^\]]*?[（(][\s\S]*?[)）]\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    const cleanEditableAssistantText = (text: string) => {
        const { cleanText } = parseActionTags(text);
        return stripEditableToolTags(cleanText);
    };

    const hasKnownGroupSenderPrefix = (text: string) => {
        return groupCharacters.some((groupCharacter) => {
            const escapedName = groupCharacter.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return new RegExp(`^\\[${escapedName}\\]:\\s*`, "m").test(text);
        });
    };

    const buildAssistantMessageDraft = (
        part: ParsedMessagePart,
        draft: AssistantMessageDraft,
        guard?: GenerationRunGuard,
    ): AssistantMessageDraft => {
        if (draft.mediaType === "tool_notice" || part.mediaType !== "image") return draft;

        const description = part.mediaData?.label?.trim();
        if (!description) return draft;

        throwIfGenerationStopped(guard);
        return {
            ...draft,
            mediaType: "image",
            mediaData: createPendingChatGeneratedImageData(part.mediaData, description),
        };
    };

    const scheduleGeneratedImageReplacement = (
        message: ChatMessage,
        characterId?: string,
        guard?: GenerationRunGuard,
    ): Promise<ChatMessage | null> => {
        if (!isPendingChatGeneratedImageMessage(message)) return Promise.resolve(null);
        // 群聊传所有成员角色，单聊传当前角色；用于生图时注入「谁是谁」的外观
        let participantIds = session.isGroup
            ? (session.participantIds || [])
            : (characterId || session.contactId ? [(characterId || session.contactId) as string] : []);
        // 纯净生图模式：只注入描述里「点名」的角色，没点名的群成员不注入；描述未出现「我/你」时也不注入「你」
        let excludeUser = false;
        const imgSettings = loadImageGenerationSettings();
        if (imgSettings.pureImageMode) {
            const desc = (message.mediaData?.label ?? "").trim();
            if (session.isGroup) {
                const chars = loadCharacters();
                const namedIds = (session.participantIds || []).filter((id) => {
                    const c = chars.find((x) => x.id === id);
                    return c ? desc.includes(c.name) : false;
                });
                participantIds = namedIds;
            }
            excludeUser = !/我|自己|你/.test(desc);
        }
        return generateAndApplyChatGeneratedImage(message, characterId || session.contactId, {
            signal: guard?.signal,
            participantIds,
            excludeUser,
        })
            .catch(error => {
                if (!isAbortLikeError(error)) {
                    console.warn("[ImageGeneration] Failed to generate chat image:", error);
                    const reason = error instanceof Error ? error.message : String(error);
                    setImageGenerationFailure(prev => prev ?? reason);
                }
                return null;
            });
    };

    // ── Music Card Click-to-Play ──
    const handleMusicCardPlay = async (title: string, artist?: string) => {
        const musicBridge = getMusicControlBridge();
        if (!musicBridge) { showChatToast("音乐播放器未就绪"); return; }
        showPersistentChatToast("加载音乐中...");
        try {
            const found = await findPlayableMatch(title, artist);
            if (!found) {
                showChatToast("没有找到该音乐哦~");
                return;
            }
            const { result: match, playUrl } = found;
            if (match.source === "local" && match.localTrack) {
                await musicBridge.playTrack(match.localTrack);
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                await musicBridge.playTrack({
                    id: `netease_${r.id}`,
                    title: detail?.name || r.name,
                    artist: detail?.artists || r.artists,
                    duration: r.duration / 1000,
                    coverUrl: detail?.coverUrl,
                    lyrics,
                    liked: false,
                    addedAt: new Date().toISOString(),
                });
            }
            clearChatToast();
        } catch {
            showChatToast("没有找到该音乐哦~");
        }
    };

    // 见面邀请卡：接受 → 跳转到该角色的剧情 app；拒绝 → 仅改状态（气泡本地已更新）
    const handleMeetingInviteAction = useCallback((msg: ChatMessage, action: "accept" | "decline") => {
        if (action === "accept") {
            window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "story", characterId: session.contactId } }));
        }
    }, []);

    // Helper: Split AI response by \n\n into multiple messages (online chat mode)
    // Uses shared parseAIResponse for rich-media support.
    // Returns { hasVisible, stateValues, hasDecline } — hasVisible is false if the AI chose [静默].
    const splitAndSaveAIMessages = async (
        aiResponseText: string,
        options?: {
            responseBatchId?: string;
            rawResponseText?: string;
            reasoningText?: string;
        } & GenerationRunGuard,
    ): Promise<{ hasVisible: boolean; stateValues: StateValue[]; triggerCall?: "voice" | "video"; hasDecline?: boolean }> => {
        throwIfGenerationStopped(options);
        const responseBatchId = options?.responseBatchId || createResponseBatchId();
        const rawResponseText = options?.rawResponseText ?? aiResponseText;
        const previousState = session.isGroup
            ? getLatestStateValues(session.id)
            : getLatestCharacterStateValues(session.contactId);

        // 按需生图硬开关：仅当用户最近明确要照片时，才放行 [照片:] 触发「正在生成中」
        const allowImageTags = true;
        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue, reasoningText: parsedReasoningText } = parseAIResponse(aiResponseText, previousState, { allowImageTags });
        const parts = stripInvalidStickerParts(rawParts);
        // 优先使用调用方传入的 reasoningText；未传入时，使用 parseAIResponse 从结构化输出里提取的
        const roundReasoningText = options?.reasoningText || parsedReasoningText;
        throwIfGenerationStopped(options);

        // Detect call triggers and AI media actions, filter them out
        let triggerCall: "voice" | "video" | undefined;
        let hasDecline = false;
        const charN = character?.name || "对方";
        const userN = userIdentity?.name || "你";
        const filteredParts: typeof parts = [];
        const afterPublishEffects: Array<((message: ChatMessage) => void) | undefined> = [];
        const pushFilteredPart = (part: (typeof parts)[number], afterPublish?: (message: ChatMessage) => void) => {
            filteredParts.push(part);
            afterPublishEffects.push(afterPublish);
        };
        for (const p of parts) {
            throwIfGenerationStopped(options);
            if (p.mediaType === "voice_call") { triggerCall = "voice"; continue; }
            if (p.mediaType === "video_call") { triggerCall = "video"; continue; }
            if (p.mediaType === "accept_red_packet" || p.mediaType === "decline_red_packet"
                || p.mediaType === "accept_transfer" || p.mediaType === "decline_transfer"
                || p.mediaType === "accept_payment_request" || p.mediaType === "decline_payment_request") {
                if (p.mediaType === "decline_red_packet" || p.mediaType === "decline_transfer" || p.mediaType === "decline_payment_request") {
                    hasDecline = true;
                }
                throwIfGenerationStopped(options);
                handleAIMediaAction(p.mediaType, charN, userN);
                continue;
            }
            // Music: convert to plain text [音乐:xxx] (stays in history for AI), auto-play
            if (p.mediaType === "music") {
                const mTitle = p.mediaData?.musicTitle || p.mediaData?.label;
                if (mTitle) {
                    pushFilteredPart(
                        { content: `[音乐:${mTitle}]` },
                        () => autoPlayMusic(mTitle, charN, p.mediaData?.musicArtist || undefined),
                    );
                    continue;
                }
            }
            // Poke: keep mediaType so UI renders it as a system notice, while preserving response order.
            if (p.mediaType === "poke") {
                const pokeSender = (p.mediaData?.pokeSender === "我" ? charN : p.mediaData?.pokeSender) || charN;
                const pokeTarget = p.mediaData?.pokeTarget || userN;
                pushFilteredPart({
                    content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                    mediaType: "poke",
                    mediaData: { pokeSender, pokeTarget },
                });
                continue;
            }
            pushFilteredPart(p);
        }

        if (filteredParts.length === 0) {
            // Silence: only status panel / inner monologue / reasoning, no visible chat text
            if (statusPanel || innerMonologue || roundReasoningText) {
                throwIfGenerationStopped(options);
                const aiMsg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: "",
                    responseBatchId,
                    rawResponseText,
                    statusPanel,
                    statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                    innerMonologue,
                    reasoningText: roundReasoningText,
                    stateValues: stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues,
                });
                setMessages(prev => [...prev, aiMsg]);
            }
            return { hasVisible: false, stateValues, triggerCall, hasDecline };
        }

        // Build rich-media drafts first, then publish them in the same order as the UI display.
        const messageDrafts: Array<{ draft: AssistantMessageDraft; afterPublish?: (message: ChatMessage) => Promise<unknown> | void }> = [];
        const imageReplacementTasks: Promise<unknown>[] = [];
        // 面板挂到第一条能显示它的消息上；全是拍一拍等系统样式时补空消息驮面板
        let metaIdx = filteredParts.findIndex(canCarryFoldedPanel);
        if (metaIdx === -1 && (statusPanel || innerMonologue || stateValues.length > 0)) {
            pushFilteredPart({ content: "" });
            metaIdx = filteredParts.length - 1;
        }
        for (let idx = 0; idx < filteredParts.length; idx += 1) {
            throwIfGenerationStopped(options);
            const part = filteredParts[idx];
            const mediaType = part.mediaType;
            const draft = buildAssistantMessageDraft(part, {
                sessionId: session.id,
                role: "assistant",
                content: part.content,
                mediaType,
                mediaData: part.mediaData,
                responseBatchId,
                rawResponseText,
                statusPanel: idx === metaIdx && statusPanel ? statusPanel : undefined,
                statusRegionMode: customStatusActive && idx === metaIdx && statusPanel ? "custom" as const : undefined,
                innerMonologue: idx === metaIdx && innerMonologue ? innerMonologue : undefined,
                reasoningText: idx === metaIdx ? roundReasoningText : undefined,
                stateValues: idx === metaIdx && stateValues.length > 0 ? stateValues : undefined,
                freshStateValues: idx === metaIdx ? freshStateValues : undefined,
            }, options);
            throwIfGenerationStopped(options);
            messageDrafts.push({
                draft,
                afterPublish: isPendingChatGeneratedImageMessage(draft)
                    ? (message) => scheduleGeneratedImageReplacement(message, session.contactId, options)
                    : afterPublishEffects[idx],
            });
        }

        const mediaLabels: Record<string, string> = {
            red_packet: "发了一个红包",
            transfer: "发了一笔转账",
            payment_request: "发起了代付请求",
            sticker: "发了一个表情",
            image: "发了一张照片",
            location: "分享了位置",
            audio: "发了一条语音",
            music_share: "分享了音乐",
            xiaohongshu_note_share: "分享了一条小红书帖子",
            app_card: "分享了一张应用卡片",
            quote: "引用回复",
        };
        const getNoticeBody = (m: ChatMessage): string => {
            const text = m.content.trim();
            if (text) return text;
            if (!m.mediaType) return "";
            if (m.mediaType === "sticker") return `发了一个表情 ${m.mediaData?.label || ""}`.trim();
            if (m.mediaType === "image") return m.mediaData?.label ? `发了一张照片: ${m.mediaData.label}` : "发了一张照片";
            if (m.mediaType === "media_file" && m.mediaData?.fileType === "image") {
                return m.mediaData?.label ? `发了一张照片: ${m.mediaData.label}` : "发了一张照片";
            }
            if (m.mediaType === "location") return `分享了位置: ${m.mediaData?.label || ""}`.trim();
            if (m.mediaType === "audio") return `发了一条语音: ${m.mediaData?.label || ""}`.trim();
            if (m.mediaType === "music_share") return `分享了音乐: ${m.mediaData?.musicTitle || ""}`.trim();
            if (m.mediaType === "xiaohongshu_note_share") return `分享了一条小红书帖子: ${m.mediaData?.xiaohongshuTitle || ""}`.trim();
            if (m.mediaType === "app_card") return `分享了${m.mediaData?.appName || "APP"}卡片: ${m.mediaData?.appCardTitle || m.mediaData?.appCardSummary || ""}`.trim();
            if (m.mediaType === "quote") return `引用回复: ${m.mediaData?.quotePreview || ""}`.trim();
            if (m.mediaType === "payment_request") return `发起了代付请求: ${m.mediaData?.paymentRequestAmountLabel || m.mediaData?.amount || ""}`.trim();
            return mediaLabels[m.mediaType] || "";
        };
        const dispatchVisibleNotice = (m: ChatMessage): void => {
            const body = getNoticeBody(m);
            if (!body) return;
            dispatchChatMessageNotice({
                sessionId: session.id,
                senderName: charN,
                avatar: character?.avatar || null,
                body: body.slice(0, 80),
            });
        };

        const publishVisibleMessage = (entry: { draft: AssistantMessageDraft; afterPublish?: (message: ChatMessage) => void }): ChatMessage => {
            throwIfGenerationStopped(options);
            const msg = pushChatMessage(entry.draft);
            setMessages(prev => [...prev, msg]);
            dispatchVisibleNotice(msg);
            const body = getNoticeBody(msg);
            if (body) {
                sendBrowserNotification(charN, { body: body.slice(0, 60), icon: character?.avatar || undefined });
            }
            const afterPublishResult = entry.afterPublish?.(msg);
            if (afterPublishResult) imageReplacementTasks.push(Promise.resolve(afterPublishResult));
            return msg;
        };

        // Display messages one by one with staggered delays; update preview and notice with the same rhythm.
        if (messageDrafts.length <= 1) {
            messageDrafts.forEach(publishVisibleMessage);
        } else {
            publishVisibleMessage(messageDrafts[0]);
            for (let i = 1; i < messageDrafts.length; i++) {
                await abortableDelay(800, options?.signal);
                throwIfGenerationStopped(options);
                publishVisibleMessage(messageDrafts[i]);
            }
        }
        if (imageReplacementTasks.length > 0) {
            await Promise.allSettled(imageReplacementTasks);
            throwIfGenerationStopped(options);
        }
        return { hasVisible: true, stateValues, triggerCall, hasDecline };
    };

    // Helper: handle AI-triggered call from splitAndSaveAIMessages result
    const handleCallTrigger = (triggerCall?: "voice" | "video") => {
        if (!triggerCall) return;
        setCallInitiator("character");
        if (triggerCall === "voice") setShowVoiceCall(true);
        else setShowVideoCall(true);
    };

    const persistHiddenToolResult = (content?: string, toolExecutionId?: string) => {
        if (!content) return;
        pushChatMessage({
            sessionId: session.id,
            role: "tool",
            content,
            mediaType: "tool_result",
            toolExecutionId,
        });
    };

    const persistHiddenAssistantToolCall = (content?: string, options?: {
        responseBatchId?: string;
        responseRoundId?: string;
        senderCharacterId?: string;
        senderName?: string;
    }) => {
        if (!content) return;
        pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content,
            mediaType: "tool_call",
            responseBatchId: options?.responseBatchId,
            responseRoundId: options?.responseRoundId,
            senderCharacterId: options?.senderCharacterId,
            senderName: options?.senderName,
        });
    };

    const persistToolNotice = (content?: string) => {
        if (!content) return;
        const msg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content,
            mediaType: "tool_notice",
        });
        setMessages(prev => [...prev, msg]);
    };

    const appendTransientMessage = (
        role: ChatMessage["role"],
        content: string,
        mediaType?: ChatMessage["mediaType"],
        mediaData?: ChatMessage["mediaData"],
    ) => {
        const transientMsg: ChatMessage = {
            id: `${TRANSIENT_MESSAGE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            sessionId: session.id,
            role,
            content,
            status: "sent",
            createdAt: new Date().toISOString(),
            ...(mediaType ? { mediaType } : {}),
            ...(mediaData ? { mediaData } : {}),
        };
        setTransientMessages(prev => [...prev, transientMsg]);
    };

    const updateTransientMessage = (msgId: string, updater: (msg: ChatMessage) => ChatMessage) => {
        setTransientMessages(prev => prev.map(msg => msg.id === msgId ? updater(msg) : msg));
    };

    const removeTransientMessage = (msgId: string) => {
        setTransientMessages(prev => prev.filter(msg => msg.id !== msgId));
    };

    const handleToolExecution = (results: ToolResult[], guard?: GenerationRunGuard, toolExecutionId?: string) => {
        throwIfGenerationStopped(guard);
        const pending = results.find(result => result.pendingApproval && result.pendingRequest);
        if (pending?.pendingRequest) {
            throwIfGenerationStopped(guard);
            appendTransientMessage("system", pending.pendingRequest.content, "memory_write_request", {
                memoryContent: pending.pendingRequest.content,
                memoryReason: pending.pendingRequest.reason,
                memoryImportance: pending.pendingRequest.importance,
                memoryRequestStatus: "pending",
            });
        }
        for (const result of results) {
            for (const att of result.mediaAttachments || []) {
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: att.title || "",
                    mediaType: "media_file",
                    mediaUrl: att.url,
                    mediaData: { fileType: att.type, fileName: att.title },
                    toolExecutionId,
                    ...(session.isGroup ? {
                        senderCharacterId: result.actorCharacterId,
                        senderName: result.actorName,
                    } : {}),
                });
                setMessages(prev => [...prev, msg]);
            }
        }
    };

    const handleApproveMemoryWrite = async (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("确认写入记忆");
        const request: MemoryWriteRequest = {
            capabilityId: "memory_write",
            sessionId: session.id,
            characterId: session.contactId,
            content: msg.mediaData?.memoryContent || msg.content,
            importance: msg.mediaData?.memoryImportance ?? 0.8,
            ...(msg.mediaData?.memoryReason ? { reason: msg.mediaData.memoryReason } : {}),
        };

        const result = await approveMemoryWriteRequest(request);
        if (result.success) {
            updateTransientMessage(msg.id, current => ({
                ...current,
                mediaData: {
                    ...current.mediaData,
                    memoryRequestStatus: "approved",
                },
            }));
        }

        persistToolNotice(result.userNotice || (result.success ? "已写入长期记忆" : (result.error || "记忆写入失败")));
    };

    const handleIgnoreMemoryWrite = (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("忽略写入记忆");
        updateTransientMessage(msg.id, current => ({
            ...current,
            mediaData: {
                ...current.mediaData,
                memoryRequestStatus: "ignored",
            },
        }));
        persistToolNotice("已忽略本次记忆写入");
    };

    // Helper: transform stored system message to UI display text
    // Stored (prompt): [XX向YY发起了语音通话] / [我向XX发起了语音通话]
    // UI: XX向群聊发起了视频通话 / 你向XX发起了语音通话 / XX向你发起了语音通话
    const formatSysMsgForUI = (content: string, msg?: ChatMessage): string => {
        let text = content;
        const charN = character?.name || "对方";
        const userN = userIdentity?.name;
        // Call initiation: [我向XX发起了语音/视频通话]
        text = text.replace(/\[我向(.+?)发起了((?:群?(?:语音|视频)通话))\]/, (_, target, callType) => {
            // 单聊：target=用户名 → 角色发起；target=角色名 → 用户发起
            // 群聊：target=群聊，用 role 判断
            if (userN && target === userN) return `${charN}向你发起了${callType}`;
            if (target === "群聊" && msg?.role === "assistant") {
                const sender = msg.senderName || charN;
                return `${sender}向群聊发起了${callType}`;
            }
            return `你向${target}发起了${callType}`;
        });
        // Follow-up AI initiated: [我发起了语音/视频通话]
        text = text.replace(/\[我发起了((?:语音|视频)通话)\]/, `${charN}发起了$1`);
        // Hangup: [我挂断了XX通话] (duration now in mediaData, not content)
        text = text.replace(/\[我挂断了(.+?通话)\](?:\(时长\s*(.+?)\))?/, (_, callType, dur) =>
            dur ? `你挂断了${callType}，时长 ${dur}` : `你挂断了${callType}`
        );
        // Reject: [我拒绝了XX通话]
        text = text.replace(/\[我拒绝了(.+?通话)\]/, `你拒绝了$1`);
        // Cancel: [我取消了XX通话]
        text = text.replace(/\[我取消了(.+?通话)\]/, `你取消了$1`);
        // General user name → "你"
        if (userN) text = text.replace(new RegExp(userN, "g"), "你");
        // Friend add normalization
        text = text.replace(/^.+(?=已添加了)/, "你");
        text = text.replace(/^.+向(.+)发起了好友申请\n.+通过了好友申请$/, "你已添加了$1，现在可以开始聊天了。");
        text = text.replace(/，备注：[\s\S]*$/, "");
        return text;
    };

    // QQ 式头衔徽标：群主/管理员，按当前群身份实时计算（被踢/卸任后旧消息不再显示）
    const renderGroupRoleBadge = (senderCharacterId?: string) => {
        if (!session.isGroup || !senderCharacterId) return null;
        if (!(session.participantIds || []).includes(senderCharacterId)) return null;
        const role = getGroupRole(session, senderCharacterId);
        if (role === "owner") return <span className="chat-role-badge chat-role-badge-owner">群主</span>;
        if (role === "admin") return <span className="chat-role-badge chat-role-badge-admin">管理员</span>;
        return null;
    };

    const runManagedGeneration = async ({
        history,
        errorPrefix = "发送失败",
        onDecline,
    }: ManagedGenerationOptions) => {
        if (isGeneratingRef.current) {
            if (activeGenerationRuns.has(session.id)) return;
            // 上一轮被外部取消/顶替后收尾提前返回过，标记已是陈旧状态：复位后继续本次请求
            isGeneratingRef.current = false;
            setIsGenerating(false);
            clearGenerationLock(session.id);
        }

        const generationRun = createGenerationRun(session.id);
        const generationRunId = generationRun.runId;
        const isCurrentGeneration = () => isGenerationRunActive(session.id, generationRunId);
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration };
        let shouldRunDeclineReply = false;

        isGeneratingRef.current = true;
        setIsGenerating(true);
        setGenerationLock(session.id);

        try {
            if (session.isGroup) {
                let roundReasoning: string | undefined;
                const results = await generateGroupChatCompletion(
                    session,
                    history,
                    { onReasoning: (t) => { roundReasoning = t; } },
                    {
                        signal: generationRun.controller.signal,
                        appTags: theaterMode ? ["group_chat"] : undefined,
                    },
                );
                if (!isCurrentGeneration()) return;
                await processGroupParts(results, setMessages, generationGuard, roundReasoning);
            } else {
                let capturedReasoning: string | undefined;
                const cr = await generateChatCompletion(
                    session,
                    history,
                    {
                        appTags: theaterMode ? ["chat"] : ["chat", "text"],
                        signal: generationRun.controller.signal,
                    },
                    { onReasoning: (t) => { capturedReasoning = t; } },
                );
                if (!isCurrentGeneration()) return;
                const result = await splitAndSaveAIMessages(flattenCompletionResult(cr), { ...generationGuard, reasoningText: capturedReasoning });
                if (!isCurrentGeneration()) return;
                scheduleFollowUp(session.id, 0, result.stateValues);
                handleCallTrigger(result.triggerCall);
                shouldRunDeclineReply = Boolean(result.hasDecline);
            }
        } catch (error: any) {
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            const errorMsg = pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `⚠️ ${errorPrefix}: ${error?.message || String(error)}`,
            });
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            if (finishGenerationRun(session.id, generationRunId)) {
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
                if (!mountedRef.current) {
                    window.dispatchEvent(new CustomEvent(CHAT_BG_COMPLETE, { detail: { sessionId: session.id } }));
                }
            } else if (!activeGenerationRuns.has(session.id)) {
                // 本轮被外部取消且没有新一轮接手：仍需复位，否则「生成中」标记永久卡死，
                // 后续联动/追问的回复请求会被静默吞掉
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
            }
        }

        if (shouldRunDeclineReply && onDecline) await onDecline();
    };

    // Helper: trigger one AI reply based on current chat history (for events like call connect/hangup, decline)
    const triggerReply = async () => {
        const latestMessages = loadChatMessages(session.id);
        applyStoredMessageWindow(latestMessages);
        await runManagedGeneration({ history: latestMessages });
    };

    // ── Rich media send helpers ──
    const getMoneyMediaAmount = (mediaData: ChatMessage["mediaData"]): number => {
        const amount = Number(mediaData?.amount ?? 0);
        return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0;
    };

    const debitOutgoingMoneyMessage = (
        mediaType: ChatMessage["mediaType"],
        mediaData: ChatMessage["mediaData"],
    ): { ok: boolean; mediaData?: ChatMessage["mediaData"] } => {
        if (mediaType !== "red_packet" && mediaType !== "transfer") return { ok: true, mediaData };
        const amount = getMoneyMediaAmount(mediaData);
        if (amount <= 0) {
            showChatToast("金额无效");
            return { ok: false };
        }
        const isRedPacket = mediaType === "red_packet";
        const result = payWithWalletBalance({
            amount,
            title: isRedPacket ? "发红包" : "发转账",
            detail: `${session.isGroup ? session.groupName || "群聊" : character?.name || "聊天"}：${isRedPacket ? "发红包" : "发转账"} ${amount.toFixed(2)} 元`,
            category: isRedPacket ? "红包" : "转账",
        });
        if (!result.ok || !result.transaction) {
            showChatToast(result.error ?? "余额不足");
            return { ok: false };
        }
        return {
            ok: true,
            mediaData: {
                ...mediaData,
                walletTransactionId: result.transaction.id,
            },
        };
    };

    const refundOutgoingMoneyMessage = (msg: ChatMessage, reason: "红包退回" | "转账退回"): ChatMessage["mediaData"] => {
        const data = msg.mediaData;
        if (!data?.walletTransactionId || data.walletRefundTransactionId) return data;
        const amount = getMoneyMediaAmount(data);
        if (amount <= 0) return data;
        const result = creditWalletBalance(amount, reason, `${reason}：${data.label || msg.content || "聊天款项"}`, "聊天退款");
        if (!result.ok || !result.transaction) return data;
        return {
            ...data,
            walletRefundTransactionId: result.transaction.id,
        };
    };

    const creditIncomingMoneyMessage = (msg: ChatMessage, actionType: string): ChatMessage => {
        if (actionType !== "accept_red_packet" && actionType !== "accept_transfer") return msg;
        const data = msg.mediaData;
        if (data?.walletDepositTransactionId) return msg;
        const userName = userIdentity?.name || "你";
        const amount = actionType === "accept_red_packet"
            ? Number(data?.claimedAmounts?.[userName] ?? data?.amount ?? 0)
            : Number(data?.amount ?? 0);
        const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0;
        if (safeAmount <= 0) return msg;
        const result = creditWalletBalance(
            safeAmount,
            actionType === "accept_red_packet" ? "领取红包" : "收款",
            `${actionType === "accept_red_packet" ? "领取红包" : "收款"}：${data?.label || msg.content || "聊天款项"}`,
            actionType === "accept_red_packet" ? "红包" : "转账",
        );
        if (!result.ok || !result.transaction) return msg;
        const updatedData = {
            ...data,
            walletDepositTransactionId: result.transaction.id,
        };
        updateMessageMediaData(msg.id, updatedData);
        return { ...msg, mediaData: updatedData };
    };

    const sendRichMessage = (mediaType: ChatMessage["mediaType"], mediaData: ChatMessage["mediaData"], content: string = "", mediaUrl?: string): boolean => {
        if (!ensureGroupSpeakPermission()) return false;
        if (isGenerating) {
            showChatToast("请先等待对方回复");
            return false;
        }
        cancelFollowUp(session.id);

        if (mediaType === "poke") {
            const pokeSender = userIdentity?.name || "你";
            const pokeTarget = mediaData?.pokeTarget || character?.name || "对方";
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                mediaType: "poke",
                mediaData: { pokeSender, pokeTarget },
            });
            setMessages(prev => [...prev, sysMsg]);
            setPendingGenerate(true);
            return true;
        }

        const walletDebit = debitOutgoingMoneyMessage(mediaType, mediaData);
        if (!walletDebit.ok) return false;

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "user",
            content,
            mediaType,
            mediaData: walletDebit.mediaData,
            ...(mediaUrl ? { mediaUrl } : {}),
        });
        setMessages(prev => [...prev, newMsg]);
        setPendingGenerate(true);
        return true;
    };

    // ── 文字图片：棉花糖机风格（用户自选画面人物 → 前端直接生图 → 以用户身份发图）───────────
    const textPhotoParticipantIds = useMemo(() => {
        if (session.isGroup) return (session.participantIds ?? []).slice();
        return session.contactId ? [session.contactId] : [];
    }, [session.isGroup, session.contactId, session.participantIds?.join("|")]);

    const textPhotoParticipants = useMemo<TextPhotoParticipant[]>(() => {
        const list: TextPhotoParticipant[] = [];
        const u = resolveUserIdentity();
        if (u) {
            const userFaceLock = u.faceLockUrl?.trim();
            list.push({
                id: "user",
                name: u.name?.trim() || "你",
                hasReference: !!userFaceLock,
                // v1.7.168：显式标注锁脸来源，用户能当场看出「你」是用锁脸图还是头像
                refSource: userFaceLock ? "reference" : (u.avatarUrl?.trim() ? "avatar" : "none"),
                appearance: u.appearance?.trim() || null,
                gender: u.gender || null,
            });
        }
        const chars = loadCharacters();
        const charRefs = loadImageGenerationSettings().characterReferences ?? {};
        textPhotoParticipantIds.forEach((cid) => {
            const c = chars.find((x) => x.id === cid);
            if (!c) return;
            const ref = charRefs[cid];
            // v1.7.168：设置里「关闭此参考图」真的生效（enabled === false 视为没配参考图）
            const hasRef = Boolean(ref?.assetId) && ref?.enabled !== false;
            list.push({
                id: c.id,
                name: c.name,
                // v1.7.147：hasReference 同时计入头像兜底——生图锁脸实际会用 ref?.assetId || c.avatar，
                // 否则弹窗显示「无参考图」、实际却能靠头像锁，状态不一致、还误导用户以为锁不上。
                hasReference: !!(hasRef || c.avatar?.trim()),
                refSource: hasRef ? "reference" : (c.avatar?.trim() ? "avatar" : "none"),
                appearance: c.appearance?.trim() || null,
                gender: null,
            });
        });
        return list;
    }, [textPhotoParticipantIds]);

    const textPhotoDefaultSelected = useMemo<string[]>(() => {
        const ids: string[] = [];
        if (textPhotoParticipants.some((p) => p.id === "user")) ids.push("user");
        // v1.7.147：群聊默认勾选【全部】群成员——否则 .slice(0,2) 只勾前两个，
        // 其余成员不进 selectedIds，生图管线既不会描述他们、也不会带他们的锁脸参考图（只锁1人）。
        // 非群（单角色）仍只勾主角色本身。
        const charIds = session.isGroup ? textPhotoParticipantIds : textPhotoParticipantIds.slice(0, 1);
        // v1.7.149：TextPhotoModal 硬限 4 人（canAct 要求 selectedCount<=4），群聊 >4 人时若全选会
        // 让「生成」按钮变灰（用户误以为生图坏了）。故 >4 时只默认前 4 个，其余由用户手动加。
        const cappedCharIds = charIds.length > 4 ? charIds.slice(0, 4) : charIds;
        cappedCharIds.forEach((cid) => {
            if (textPhotoParticipants.some((p) => p.id === cid)) ids.push(cid);
        });
        return ids;
    }, [textPhotoParticipants, textPhotoParticipantIds, session.isGroup]);

    // v1.7.149：锁脸参考图取图兜底。
    // 旧逻辑只认 data: URL（直接用）与 IndexedDB key（getChatImageFromIndexedDB）；
    // 群聊成员的头像/参考图常存成 http(s) URL（面具头像常见），直接丢给 getChatImageFromIndexedDB 必失败，
    // 导致 refImages 整包丢失、生图退化成纯文字 → 表现就是「群聊生图锁不住脸、出来不认识的人」。
    // 这里补上 http(s) → fetch 转 data URL 兜底，让头像也能当锁脸参考图（CORS 失败也只是回退 null，不更糟）。
    const resolveFaceLockDataUrl = async (source: string | null | undefined): Promise<string | null> => {
        if (!source || typeof source !== "string") return null;
        const s = source.trim();
        if (s.startsWith("data:image/")) return s;
        if (/^https?:\/\//i.test(s)) {
            try {
                const r = await fetch(s, { cache: "force-cache" });
                if (!r.ok) return null;
                const blob = await r.blob();
                const dataUrl = await new Promise<string>((resolve, reject) => {
                    const fr = new FileReader();
                    fr.onload = () => resolve(typeof fr.result === "string" ? fr.result : "");
                    fr.onerror = () => reject(new Error("read failed"));
                    fr.readAsDataURL(blob);
                });
                return dataUrl.startsWith("data:image/") ? dataUrl : null;
            } catch {
                return null;
            }
        }
        try {
            return await getChatImageFromIndexedDB(s);
        } catch {
            return null;
        }
    };

    // v1.7.135 起第 4 参 opts.cinematic 让「线上生图」（聊天生图弹窗）也能套电影感规格；
    // v1.7.148：线上不再复用线下定格的 buildOfflineFrameSpec（那套含「不看镜头」约束，只属于线下抓拍），
    // 改为套 ONLINE_CINEMATIC_SPEC——只取质量/光线/解剖/遮挡/8k 胶片感，去掉不看镜头，线上群照/自拍本该看镜头。
    const handleTextPhotoGenerate = useCallback(async (prompt: string, selectedIds: string[], hairOverride?: Record<string, string>, opts?: { cinematic?: boolean; animated?: boolean }): Promise<string | null> => {
        if (!prompt.trim()) return null;
        // 勾了「电影感构图」时，套线上专用电影感规格（质感一致，但允许看镜头）。
        const cinematicPrompt = opts?.cinematic
            ? `${prompt}。${ONLINE_CINEMATIC_SPEC}`
            : prompt;
        const u = resolveUserIdentity();
        const chars = loadCharacters();
        const photoSettings = loadImageGenerationSettings();
        const charRefs = photoSettings.characterReferences ?? {};
        // v1.7.109：锁脸参考图统一 1024 上限（NAI 另有 pad 到官方尺寸；OpenAI 1024 脸细节够、又不撑爆 Vercel 4.5MB 请求体）
        const refMaxSize = 1024;

        // v1.7.168：expectsReference = 「设置里配了锁脸参考图」，只有它为真时「参考图读不出来」才值得报警
        // v1.7.171：faceCrop 必须随参与者一起传下去。此前文字生图链路完全没读角色/用户的
        // 脸部选区，只有 user 在取图时单独读了一次 → 角色参考图是整张带衣服的图直接送进去，
        // 设了「精准裁脸」也白设，edits 自然把参考图的衣服一起画进来（桥接断了）。
        const specList: { id: string; name: string; anchor?: string; faceLockSource?: string | null; avatarFallback?: string | null; faceCrop?: { x: number; y: number; size: number }; hasReference?: boolean; expectsReference?: boolean }[] = [];
        for (const id of selectedIds) {
            if (id === "user") {
                const bits: string[] = [];
                if (u?.gender && u.gender !== "保密") bits.push(u.gender === "女" ? "女生" : u.gender === "男" ? "男生" : u.gender);
                if (u?.appearance?.trim()) bits.push(u.appearance.trim());
                // v1.7.32：参考图来源对齐「角色发图」链路——优先面具锁脸图，没有就用面具头像兜底，
                // 避免「没设锁脸图 → 这个人整条脸锁不上」的巨大落差（角色发图一直用头像兜底，所以效果好）
                const faceLock = u?.faceLockUrl?.trim() || u?.avatarUrl?.trim() || null;
                specList.push({
                    id,
                    name: u?.name?.trim() || "你",
                    anchor: bits.length ? bits.join("，") : undefined,
                    faceLockSource: faceLock,
                    avatarFallback: null,
                    faceCrop: u?.faceCrop,
                    // v1.7.31：明确标注「谁有参考图」，服务端按此序列紧凑分配 {charN} 锚点，
                    // 避免中间缺图的人挤占索引导致后面的脸全部错位（参考图张冠李戴）
                    hasReference: Boolean(faceLock),
                    // 用户侧的 faceLock 本身就是「锁脸图 or 头像」二选一，没有「配了却读不出」的语义
                    expectsReference: false,
                });
            } else {
                const c = chars.find((x) => x.id === id);
                if (!c) continue;
                const ref = charRefs[c.id];
                const roleBits: string[] = [];
                // v1.5.11：角色侧 anchor 拼装先把性别词顶到最前，避免被锁脸图反推"带偏"
                const roleGender = extractGenderHintFromPersona(c.persona, c.briefPersona);
                if (roleGender) roleBits.push(roleGender);
                // v1.7.147：appearance 为空时退回 briefPersona 精简片段，避免提示词只剩名字（「偷懒」观感）；
                // 头像/参考图仍负责锁脸，这段文字只补外貌描述，不冲突。
                const roleAppearance = c.appearance?.trim()
                    || (c.briefPersona?.trim() ? c.briefPersona.trim().slice(0, 48) : undefined);
                if (roleAppearance) roleBits.push(roleAppearance);
                // v1.7.32：优先用角色参考图（生图设置里上传的），没有就用角色头像兜底——
                // 与角色发图链路一致，保证「没配参考图的角色」在文字图片里也能锁上脸。
                // v1.7.149：拆成 faceLockSource（优先 ref.assetId）+ avatarFallback（头像 URL），
                // 取图时先试参考图、失败再回退头像——避免「assetId 失效但头像可用」时被直接判死。
                // v1.7.168：设置里「关闭此参考图」要真的生效（enabled === false 视为没配参考图），
                // 之前这里无视该开关，用户关了参考图、生图却仍在用，属于设置不生效。
                const refEnabled = Boolean(ref?.assetId) && ref?.enabled !== false;
                const faceLockSource = refEnabled ? (ref?.assetId || null) : null;
                const avatarFallback = c.avatar?.trim() || null;
                specList.push({
                    id,
                    name: c.name,
                    anchor: roleBits.length ? roleBits.join("，") : undefined,
                    faceLockSource,
                    avatarFallback,
                    // v1.7.171：角色的脸部选区随参与者传递，取图时按它裁出纯脸区，
                    // 不再把整张带衣服的参考图直接送进 edits。
                    faceCrop: ref?.faceCrop,
                    hasReference: Boolean(faceLockSource || avatarFallback),
                    expectsReference: refEnabled,
                });
            }
        }

        // v1.7.118：允许「全不选」= 纯场景生图（画面里没有人）。
        // specList 为空时下方参考图/外观/参与者均自然退化成空，requestBody 不带 participants/referenceImages，
        // 服务端会按「无人」钉死「不要凭空加人」。因此这里不再因 specList 为空而 return null。

        // v1.7.33：参考图锁脸不再限流——gpt-image-2 对多参考图支持良好（用户实测），
        // 与「角色发图」链路一致：勾选的人有参考图就全量锁脸；无图者不传图，
        // 但 participants 仍保留其 anchor（来自角色 appearance 生图描述词），靠文字描述兜底。
        const refImages: string[] = [];
        // v1.7.110：记录「真的取到图」的人。取图失败（assetId 失效/IndexedDB 被清）时
        // hasReference 仍为 true，会导致文字外观被一起丢掉 → 画面里出现无名无貌的路人。
        const gotRefIds = new Set<string>();
        // v1.7.168：配了锁脸参考图、却读不出来只能用头像的人。
        // 旧实现是静默替换——用户只会看到「怎么锁的是头像」，完全查不到原因，这里把它变成可见提示。
        const degradedRefNames: string[] = [];
        for (const s of specList) {
            if (!s.faceLockSource && !s.avatarFallback) continue;
            // v1.7.149：先试参考图，失败（assetId 失效 / IndexedDB 被清）再回退头像；
            // 两种来源都走 resolveFaceLockDataUrl，统一处理 data: / http(s) / key 三种形态。
            let raw: string | null = await resolveFaceLockDataUrl(s.faceLockSource);
            let usedAvatarFallback = false;
            if (!raw && s.avatarFallback) {
                raw = await resolveFaceLockDataUrl(s.avatarFallback);
                usedAvatarFallback = Boolean(raw);
            }
            if (!raw) continue;
            if (usedAvatarFallback && s.expectsReference) degradedRefNames.push(s.name);
            // v1.7.171：脸部选区裁切对所有设过 faceCrop 的人统一生效（此前只有 user）。
            // 裁出纯脸区作为参考，参考图里的衣服/背景根本不进入 edits，从源头杜绝「把参考图衣服画进来」。
            // 没设选区的人保持原图行为不变（不擅自改变存量用户的出图效果）。
            const cropped = s.faceCrop
                ? await normalizeReferenceImageForEdit(raw, s.faceCrop)
                : raw;
            const compressed = await compressImageDataUrlForChat(cropped, refMaxSize);
            if (compressed) {
                refImages.push(compressed);
                gotRefIds.add(s.id);
            }
        }

        // v1.7.110：勾了「锁定脸」却一张图都取不出来时，旧实现会静默退化成纯文字生图 ——
        // 用户只会看到「脸又不像」，完全查不到原因。这里改成明确的错误提示。
        const expectedRefCount = specList.filter((s) => s.hasReference && s.faceLockSource).length;
        if (expectedRefCount > 0 && gotRefIds.size === 0) {
            throw new Error("参考图读取失败：本地图库里的锁脸图取不出来。请到「设置 → 生图」给该角色重新上传一次参考图。");
        }

        // v1.7.110：从 anchor（「性别，外貌描述」）里只取性别词。
        // 带参考图的人，五官/发型/发色由参考图决定；把角色卡外观再写一遍会和参考图打架，
        // gpt-image 系倾向按文字重画一张脸 —— 这就是「锁脸失败、出来的是参考图那个风格」的根因。
        const pickGenderOnly = (anchor?: string): string => {
            if (!anchor) return "";
            return anchor
                .split(/[，,、;；/|]+/)
                .map((t) => t.trim())
                .find((t) => /^(女生|男生|女性|男性|女人|男人|女孩|男孩|少女|少年|女|男|female|male|woman|man|girl|boy)$/i.test(t)) || "";
        };

        // v1.7.122：从人设里只抽「发型/发色」短句，让带参考图的人也能透传新发型。
        // 旧逻辑把整段外观丢弃、只留性别，导致角色卡换了发型、生图仍画参考图旧发型。
        // 只抽发型维度（不抽脸/身材/衣服），既让「换新发型就画新发型」，又不破坏锁脸（脸仍来自参考图）。
        const pickHairText = (anchor?: string): string => {
            if (!anchor) return "";
            const hairKw = /(发型|发色|头发|长发|短发|卷发|直发|马尾|刘海|丸子头|双马尾|波波头|寸头|中分|偏分|编发|麻花辫|辫子|黑发|金发|棕发|褐发|白发|红发|紫发|银发|蓝发|粉发|染发|挑染|及肩|及腰|齐耳|齐肩|盘发|发尾|鬓角|光头|hair|hairstyle|long hair|short hair|ponytail|bun|braid|blonde|brunette)/i;
            return anchor
                .split(/[，,、;；/|]+/)
                .map((t) => t.trim())
                .filter((t) => hairKw.test(t))
                .join("，");
        };

        const appearanceText = specList.length
            ? `画面中的人物设定：${specList.map((s) => {
                if (gotRefIds.has(s.id)) {
                    // 带参考图的人：性别 + 角色卡里的发型（若写了新发型就透传），其余长相交给参考图
                    const g = pickGenderOnly(s.anchor);
                    const hair = (hairOverride && hairOverride[s.id]) || pickHairText(s.anchor);
                    const bits = [g, hair].filter(Boolean);
                    return bits.length ? `${s.name}（${bits.join("，")}）` : s.name;
                }
                return s.anchor ? `${s.name}（${s.anchor}）` : s.name;
            }).join("；")}。请按各自外貌与性别绘制，清晰区分不同人物的特征。`
            : "";
        // v1.5.11 立过「人设 > 参考图」以防参考图反推把性别带偏，但旧措辞写成了
        // 「参考图仅用于贴合画质与风格」——这把锁脸直接降级成风格参考，模型于是照人设文字另画一张脸。
        // v1.7.107 改成按维度裁决：性别/年龄/体型看人设，五官长相（脸型、眼睛、鼻子、轮廓）必须来自参考图。
        // v1.7.110 补上「发色/发型由参考图唯一决定」，并明确禁止按文字重新设计脸。
        const appearancePrompt = appearanceText
            ? `${appearanceText}\n\n重要：人物的性别、年龄段、体型以上述人设为准；脸型、眼睛、鼻子、嘴唇、面部轮廓必须严格以提供的参考图为准——这是本人的脸，参考图不是风格参考，禁止按文字重新设计五官或脸型。发型与发色以文字描述为准：若主画面描述（含剧情里提到的发型/发色变化）中写明了某角色的发型/发色，必须严格按主描述绘制该角色发型，即使与参考图不同；只有主描述完全没提发型时，才沿用参考图的发型。参考图只决定人物脸与身份，画面的姿势、背景、衣着、发型变化仍以文字描述为准。`
            : "";

        const settings = { ...loadImageGenerationSettings(), enabled: true };
        const requestBody = {
            description: cinematicPrompt,
            participantAppearance: appearancePrompt || undefined,
            // v1.7.110：hasReference 按「真实取到图」回报，而非按「配置里有图」。
            // 否则取图失败的人会被服务端当成有图者 → 外貌描述被降级 + 参考图张冠李戴。
            participants: specList.map((s) => ({ name: s.name, anchor: s.anchor, hasReference: gotRefIds.has(s.id) })),
            referenceImages: refImages.length ? refImages : undefined,
            sceneBackground: settings.sceneBackground?.trim() || undefined,
            sceneLighting: settings.sceneLighting?.trim() || undefined,
            useReferenceImage: refImages.length > 0,
            animatedGif: opts?.animated === true,
            settings,
        };
        try {
            const generated = await generateImageFromConfiguredApi(requestBody);
            // v1.7.168：参考图没读出来、只能用头像锁脸时，出图后明确告知——
            // 否则用户只会觉得「明明传了参考图，怎么锁的是头像」，且没有任何线索可查。
            if (generated?.dataUrl && degradedRefNames.length) {
                const who = degradedRefNames.slice(0, 2).join("、");
                showChatToastRef.current(
                    `${who} 的锁脸参考图没读出来，本次是用头像锁的脸 · 到「设置 → 生图」重新上传一次`,
                    5000,
                );
            }
            return generated?.dataUrl ?? null;
        } catch (error) {
            // v1.5.8：兜底包装生图错误，UI 至少显示"文字生图失败：xxx"而不是裸 fetch failed
            const message = error instanceof Error ? error.message : String(error);
            // v1.5.9：NAI 流式中断是偶发性（SDE 异常 / Vercel 边缘函数把流掐了），
            // 仅对"流式响应中断"这类瞬时错误重试 1 次（1.5s 后），其他错误（401/余额不足/upstream 异常）维持原样抛错
            if (message.includes("流式响应中断")) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
                try {
                    const retry = await generateImageFromConfiguredApi(requestBody);
                    return retry?.dataUrl ?? null;
                } catch (retryError) {
                    const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
                    throw new Error(`文字生图失败：${retryMessage}`);
                }
            }
            throw new Error(`文字生图失败：${message}`);
        }
    }, []);

    // 线下定格：从剧情片段抽「发型/发色变化」线索，让定格画面跟住剧情里的新发型（覆盖角色卡旧发型）。
    // 只认明确的换发型动作词（strongCue），避免「把头发别到耳后」「抚摸长发」误触发、把旧发型错剥掉；
    // 弱信号（变成/成了）必须同句带发型词才算换发型，进一步降误触发。
    const detectStoryHair = (t: string): string | null => {
        const strongCue = /(剪短|剪了|剪个|染(成|了|发)?|烫(卷|了)?|新发型|新造型|换(了|了个)?发型|换(了|了个)?造型|弄(了)?(头发|发型)|头发剪|头发染|头发烫|剃(了|光)|理(了|个)?发|做(了)?头发|改了发型|接发|假发|扎(了)?起(了)?|盘(了)?起(了)?|编(了)?起(了)?)/i;
        const weakCue = /(变成|成了)/i;
        const hairRe = /(长发|短发|及肩|及腰|齐耳|齐肩|过肩|中长发|长直|卷发|直发|波浪卷|大波浪|羊毛卷|马尾|丸子头|双马尾|波波头|寸头|光头|大背头|中分|偏分|刘海|空气刘海|辫子|麻花辫|编发|盘发|披肩|及背|公主切|挂耳染|挑染|渐变)(?:发)?|(?:黑|金|棕|褐|红|紫|蓝|粉|银|白|栗|亚麻|奶奶灰)(?:色)?(?:发|头发|发色)/i;
        const sentences = t.split(/[。！？!?\n]/).map((s) => s.trim()).filter(Boolean);
        const isHairChange = (s: string): boolean => strongCue.test(s) || (weakCue.test(s) && hairRe.test(s));
        if (!sentences.some(isHairChange)) return null;
        const hits = sentences.filter((s) => isHairChange(s) || hairRe.test(s));
        if (!hits.length) return "（本场景发型以剧情描述为准，不要沿用旧参考图的样子）";
        return `（本场景发型以剧情描述为准：${hits.slice(0, 3).join("；")}）`;
    };

    // 线下「生成经典画面」：把当前这段线下剧情的某一帧定格成一张图（手动按钮触发，非后台自动）。
    // 流程：① 让 AI 当导演，把最近剧情总结成电影感生图提示词（中立、不描五官，脸走锁脸参考图）
    //       ② 复用 handleTextPhotoGenerate 的锁脸生图管线出图
    //       ③ 存进 IndexedDB，作为一条带图记录收进这段线下时光（永不丢）
    const handleCaptureOfflineFrame = useCallback(async (targetTurnId?: string, shotMode: FrameShotMode = "free", excerptText?: string) => {
        if (isCapturingFrame || isOfflineGenerating) return;
        if (offlineTurns.length === 0) {
            showChatToast("先有一段线下剧情，再定格这一帧～");
            return;
        }
        const u = resolveUserIdentity();
        const charName = character?.name?.trim() || (session.isGroup ? (session.groupName || "对方") : "对方");
        const userName = u?.name?.trim() || "你";

        // ① 组装剧情片段作为导演上下文：**只取被点的那一条**（不做多轮汇总，省 token 也避免跑偏）。
        //    - 传了 targetTurnId（每条下面 / 长按菜单）：就取那一条；
        //    - 没传（底部工具栏按钮）：取"最后一条有角色回复的记录"，同样只有一条。
        // v1.7.175：传了 excerptText（用户在线下正文里圈选的那几句）就只画这段——
        //           你的上一句仍保留作为"因"，角色那句换成圈选片段，不掺整段回复。
        const stripTags = (s: string): string =>
            s.replace(/\[状态栏\][\s\S]*?\[\/状态栏\]/g, "")
             .replace(/\[相册\][\s\S]*?\[\/相册\]/g, "")
             .replace(/\s+/g, " ")
             .trim();
        const pickTurn = (): ChatOfflineTurn | undefined => {
            if (targetTurnId) return offlineTurns.find((t) => t.id === targetTurnId);
            for (let i = offlineTurns.length - 1; i >= 0; i -= 1) {
                if (stripTags(offlineTurns[i].assistantContent || "")) return offlineTurns[i];
            }
            return undefined;
        };
        const targetTurn = pickTurn();
        if (!targetTurn) {
            showChatToast("这一条还没有可定格的剧情内容。");
            return;
        }
        const speakerLabel = session.isGroup ? "群聊内容" : charName;
        const cleanExcerpt = excerptText ? stripTags(excerptText).slice(0, 900) : "";
        const transcript = [
            `你（${userName}）：${stripTags(targetTurn.userContent || "").slice(0, 700)}`,
            `${speakerLabel}${cleanExcerpt ? "（圈选片段）" : ""}：${cleanExcerpt || stripTags(targetTurn.assistantContent || "").slice(0, 900)}`,
        ].join("\n");
        if (!transcript.trim()) {
            showChatToast("这段剧情还没有可定格的内容。");
            return;
        }

        // 拿角色绑定的 API 配置（与简量人设/appearance 同理：结构化任务不走角色扮演预设）
        const bindings = loadBindingConfig();
        const slot = resolveBinding(bindings, session.contactId, session.isGroup ? "group_chat" : "chat");
        if (!slot.apiConfigId) {
            showChatToast("尚未绑定 API 配置，无法生成经典画面。");
            return;
        }
        const apiConfig = loadApiConfigs().find((c) => c.id === slot.apiConfigId);
        if (!apiConfig) {
            showChatToast("绑定的 API 配置不存在。");
            return;
        }

        setIsCapturingFrame(true);
        setCapturingTurnId(targetTurn.id);
        try {
            // v1.7.143：出镜阵容按【这一条剧情实际有谁】决定，而不是把群里所有在场者都塞进画面。
            // 否则两人对话的群聊也会被画成满屏人、像有人在监控。规则：
            //   - 主角色（这一条正在回复的角色）必在；
            //   - 只有【在这条剧情文本里被点名】的其他在场角色才入镜；
            //   - 你自己（includeSelfInFrame 且配了头像/锁脸）按需加入。
            const localChars = loadCharacters();
            const nameOf = (id: string): string =>
                id === "user" ? userName : (localChars.find((c) => c.id === id)?.name?.trim() || id);
            // 群聊时 session.contactId 是「群」本身（不是某个成员角色），绝不能把它当人物塞进 cast，
            // 否则提示词里会出现群名当人名 → 张冠李戴。候选成员池先排除群 id，双保险。
            const isGroupSession = session.isGroup;
            const memberPool = offlineParticipants.filter((id) => id !== session.contactId);
            const mainId = isGroupSession ? null : session.contactId;
            const mentionedOthers = memberPool.filter((id) => {
                const nm = localChars.find((c) => c.id === id)?.name?.trim();
                return !!nm && transcript.includes(nm);
            });
            const castIds: string[] = mainId
                ? [mainId, ...mentionedOthers]
                : (() => {
                    const anchor = mentionedOthers[0] ?? memberPool[0];
                    return [anchor, ...mentionedOthers.filter((id) => id !== anchor)];
                })();
            if (includeSelfInFrame && (u?.faceLockUrl?.trim() || u?.avatarUrl?.trim())) castIds.push("user");
            const castNames = castIds.map((id) => nameOf(id));
            const directorSystem = buildDirectorSystem(castNames, userName);

            // v1.7.141：每次随机抽 1–2 个机位倾向注入导演（只引导思考、不进最终 prompt），打破单一构图。
            // v1.7.144：若用户显式选了景别（远景/中景/特写），则改为强制硬约束（见下方最终 prompt），
            // 这里不再注入随机倾向、改为明确指令，避免导演在「随机机位」与「强制景别」之间打架。
            const shotHint = shotMode === "free" ? pickShotVariants(castNames.length > 2) : "";
            const shotModeZh = shotMode === "wide" ? "远景（全身与环境都入镜，人物在场景中偏小，强调空间与地点）"
                : shotMode === "medium" ? "中景（人物大致从腰部以上入镜，环境部分可见，主体与场景平衡）"
                    : shotMode === "closeup" ? "特写（紧贴面部与上半身或关键细节，背景柔化虚化，强调亲密细节）"
                        : "";
            const userContent = `【这一条剧情】\n${transcript}\n\n请为这一条写一段电影感生图提示词：先把机位和${castNames.length > 2 ? "众人" : "两人"}此刻的身体动作写明白，再写光影、场景与氛围。\n\n特别重要：如果这段剧情里角色提到了自己换了发型或发色（剪短、染了、烫卷、弄了头发、换了新发型等），务必在画面描述里写明该角色当下的发型发色，不要套用角色卡里的旧模样，也不要凭空编造。${shotHint
                ? `\n\n构图倾向（仅供参考，可灵活发挥，不必照抄；不要为此牺牲「不看镜头」与「手部自然」的硬要求）：\n${shotHint}。`
                : shotModeZh
                    ? `\n\n构图要求（务必执行，不要偏离）：明确采用${shotModeZh}。`
                    : ""}`;

            const directorMessages = [
                { role: "system", content: directorSystem },
                { role: "user", content: userContent },
            ];
            let summaryRes = await simpleLLMCall(
                apiConfig,
                directorMessages,
                // v1.7.134：max_tokens 从 600 提到 1200。推理模型会先烧 reasoning，
                // 600 常被吃光导致正文为空（史上「AI 总结这帧没成功」的主因之一）。
                { temperature: 0.7, max_tokens: 1200, disableThinking: true },
            );
            // 明确是「被长度截断」才值得加预算重试；其他空返回走下面的文本兜底。
            if (!summaryRes.content?.trim() && summaryRes.wasTruncated) {
                console.warn("[定格] 导演输出被截断（额度吃光），加大预算重试一次");
                summaryRes = await simpleLLMCall(
                    apiConfig,
                    directorMessages,
                    { temperature: 0.6, max_tokens: 3000, disableThinking: true },
                );
            }
            let framePrompt: string;
            // v1.7.173：导演在同一次输出里附了背面留言，先拆出来单独存，不进生图提示词。
            let frameBackNote = "";
            if (summaryRes.error || !summaryRes.content?.trim()) {
                // 导演总结没拿到内容（常见：绑定的模型是推理模型把额度吃光只留 reasoning_content、
                // 或该接口非流式调用不吐正文）。不硬挂——改用剧情文本直接拼一帧提示词兜底，
                // 保证按钮永远出得了图；真实报错打到控制台，方便定位是哪条 API 配置的问题。
                const aExcerpt = pickExcerptSeed(cleanExcerpt) || stripTags(targetTurn.assistantContent || "").slice(0, 100);
                const uExcerpt = stripTags(targetTurn.userContent || "").slice(0, 60);
                const sceneSeed = aExcerpt || uExcerpt || "当下这一刻的相处";
                framePrompt = `电影感定格一帧：侧前方过肩机位，${charName} 与 ${userName} 正处在「${sceneSeed}」这一刻——两人的身体朝向彼此，姿态自然贴合，谁也没有看镜头；环境光从侧上方落下，明暗过渡柔和，背景有真实的生活物件与浅景深虚化，胶片质感。`;
                // v1.7.134：把真实原因带出来（截断/中转只支持流式/鉴权失败各不相同），
                // 便于一眼判断该改配置还是该重试，而不是只看到一句「接口返回空」。
                const reason = (summaryRes.error || "接口返回了空正文").replace(/\s+/g, " ").slice(0, 80);
                showChatToast(`AI 导演这帧没写出来（${reason}），已按剧情文本直接出图。`, 5200);
                console.warn("[定格] 导演总结失败，走文本兜底：", summaryRes.error);
            } else {
                const split = splitDirectorFrameAndNote(summaryRes.content);
                if (looksLikeStoryDump(split.prompt)) {
                    // v1.7.176：导演把剧情原文当提示词复述了一遍（截图里"金色……青筋浮起"就是原文），
                    // 照单全收会画成上一段。改用圈选片段直接拼画面，不再调模型、零额外 token。
                    console.warn("[定格] 导演复述剧情原文，改用圈选片段兜底：", split.prompt.slice(0, 120));
                    const seed = pickExcerptSeed(cleanExcerpt) || stripTags(targetTurn.assistantContent || "").slice(0, 100) || "当下这一刻的相处";
                    framePrompt = `电影感定格一帧：侧前方过肩机位，${charName} 与 ${userName} 正处在「${seed}」这一刻——身体动作与情绪严格按这一刻来，两人朝向彼此，谁也没有看镜头；环境光从侧上方落下，明暗过渡柔和，背景有真实的生活物件与浅景深虚化，胶片质感。`;
                    frameBackNote = "";
                    showChatToast("导演这帧写偏了，已按你圈选的那几句重新定格。", 3200);
                } else {
                    framePrompt = split.prompt;
                    frameBackNote = split.note;
                }
            }

            // 导演偶尔会顺手写「两人看向镜头」——这与抓拍语义相反，会把画面拉回合影摆拍。
            // 这里做确定性清洗（不改动描述其余部分），比在 system 里反复叮嘱更可靠。
            framePrompt = framePrompt
                .replace(/(?:两人|二人|双方|他们|她们|彼此|一起)?\s*(?:都)?\s*(?:直视|看向|望向|凝视|注视|面向|对着|朝向)\s*(?:着)?\s*(?:镜头|摄像机|相机|前方)/g, "目光落在彼此身上")
                .replace(/正面(?:朝向|面对|冲向)(?:镜头|相机)/g, "侧身相对")
                .replace(/(?:看|望)向(?:镜头|相机)/g, "望向对方")
                .replace(/\s+/g, " ")
                .trim();
            // v1.7.140：确定性手姿兜底——导演即使照抄了「手指探入发间」「捏住下颌」这类多关节手势，
            // 也在送图前改写成安全手姿（只精确锚定高风险说法，不误伤正常描写）。
            framePrompt = sanitizeHandGestures(framePrompt);

            // 剧情里若提到发型/发色变化，把明确提示拼进描述，确保定格画面跟得上剧情（而非沿用锁脸照旧发型）。
            const hairHint = detectStoryHair(transcript);
            if (hairHint) framePrompt = `${framePrompt}${hairHint}`;
            // 同时把角色卡里的旧发型从锁脸裁定里顶掉，明确「以本场景剧情描述中的发型为准」，避免旧发型与剧情新发型打架。
            const storyHairOverride = hairHint ? { [session.contactId]: "以本场景剧情描述中的发型为准" } : undefined;

            // ② 出镜阵容 castIds 已在前面（导演调用前）计算好，这里直接复用。

            // 生图：把「摄影规格」硬约束拼在描述后面（中文，服务端会分段翻成英文）。
            // 这段决定机位/视线/光影/细节，压住模型默认的「正面合影」倾向；
            // 并且按这一条剧情里有没有搂抱/依偎动作，切换成越肩机位（关系姿态才看得清）。
            const poseMode: "solo" | "pair" | "intimate" | "group" = castIds.length <= 1
                ? "solo"
                : castIds.length === 2
                    ? (OFFLINE_FRAME_INTIMATE_RE.test(framePrompt) ? "intimate" : "pair")
                    : "group";
            // v1.7.144：用户显式选了景别时，把英文硬约束拼进最终 prompt（不被机翻、直接约束生图模型）；free 时走随机多样性。
            const shotModeSpec = shotMode !== "free" ? FRAME_SHOT_MODE_SPEC[shotMode] : "";
            const shootPrompt = `${framePrompt}。${shotModeSpec ? shotModeSpec + "。" : ""}${buildOfflineFrameSpec(poseMode)}`;
            // 生图：被内容安全审核拦下时，不原样重试，而是把镜头拉远（中远景/背影/剪影/环境空镜）再试一次。
            // 这是「让画面更克制」，不是绕审核；多数亲密/贴身构图在远景下就能正常出图。
            let dataUrl: string | null = null;
            let autoRestrained = false;
            let neutralFallback = false;
            try {
                dataUrl = await handleTextPhotoGenerate(shootPrompt, castIds, storyHairOverride, { animated: loadImageGenerationSettings().sendAnimatedGif });
            } catch (photoError) {
                if (!isModerationBlocked(photoError)) throw photoError;
                // 第一次被拦：镜头拉远（中远景/背影/剪影/环境空镜）再试。
                // v1.7.169：若剧情原文本身就是触发源，远景重试同样会带剧情、同样被拦——
                // 所以仍被拦时再补一层「完全不含剧情文本」的中性提示词（只剩人物关系 + 摄影规格 + 锁脸），
                // 审核对这一层几乎无从下手；画面构图信息丢失，但至少出得了图、不空手而归。
                const restrainedPrompt = `${framePrompt}；改为中远景，镜头从侧后方拍摄两人的背影或剪影，人物朝向彼此而不面对镜头，以环境、光影与留白承载情绪${OFFLINE_FRAME_SPEC_COMMON}`;
                try {
                    dataUrl = await handleTextPhotoGenerate(restrainedPrompt, castIds, storyHairOverride, { animated: loadImageGenerationSettings().sendAnimatedGif });
                    if (dataUrl) {
                        autoRestrained = true;
                        framePrompt = `${framePrompt}（已自动改为远景构图）`;
                    }
                } catch (restrainedError) {
                    if (!isModerationBlocked(restrainedError)) throw restrainedError;
                    const neutralPrompt = `电影感定格一帧：侧前方过肩机位，${charName} 与 ${userName} 安静地待在同一空间里，各自专注于手边的小事，谁也没有看镜头；环境光从侧上方落下，背景有真实的生活物件与浅景深虚化${OFFLINE_FRAME_SPEC_COMMON}`;
                    dataUrl = await handleTextPhotoGenerate(neutralPrompt, castIds, storyHairOverride, { animated: loadImageGenerationSettings().sendAnimatedGif });
                    if (dataUrl) {
                        neutralFallback = true;
                        framePrompt = `${framePrompt}（剧情画面被安全审核拦下，已改为氛围构图）`;
                    }
                }
            }
            if (!dataUrl) throw new Error("生图返回为空，请重试。");

            // ③ 存 IndexedDB，把图**挂回被点的那一条**（不新增时间线记录），同一条再定格就换最新一帧
            const blob = dataUrlToBlob(dataUrl);
            const assetId = blob ? await saveChatImageToIndexedDB(blob) : null;
            if (!assetId) throw new Error("画面储存失败，请重试。");
            const updated = updateChatOfflineTurn(session.id, targetTurn.id, {
                imageAssetId: assetId,
                framePrompt,
            });
            if (updated) {
                setOfflineTurns((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
            }
            setFramePreview({
                dataUrl,
                prompt: framePrompt,
                shootSpec: buildOfflineFrameSpec(poseMode),
                castIds,
                hairOverride: storyHairOverride,
                turnId: targetTurn.id,
            });
            setFrameDraft(framePrompt);
            if (autoRestrained) {
                showChatToast("原构图被生图安全审核拦下，已自动换成远景/氛围构图重新生成。", 3600);
            } else if (neutralFallback) {
                showChatToast("剧情画面被安全审核连续拦下，这次用氛围构图出了图（细节可能更含蓄）。", 4200);
            }

            // ④ 同步进「查手机·相册」的真实照片层（与 LLM 模拟相册解耦，刷新不会被冲掉）
            if (assetId) {
                const now = new Date();
                appendCheckPhoneUserPhoto({
                    id: `frame_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
                    characterId: session.contactId,
                    assetId,
                    albumId: USER_CLASSIC_FRAMES_ALBUM_ID,
                    albumTitle: USER_CLASSIC_FRAMES_ALBUM_TITLE,
                    title: framePrompt.slice(0, 24) || "线下定格",
                    description: framePrompt,
                    ...(frameBackNote ? { backNote: frameBackNote } : {}),
                    shotAtLabel: now.toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }),
                    locationLabel: "线下时光",
                    tone: "mist",
                    createdAt: now.toISOString(),
                });
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // 生图服务的内容安全审核：不是网络、额度或 token 问题——是画面描述被判定为不宜生成。
            // 前面已自动试过一次远景构图，仍失败才走到这里，给一句人话而不是原始 JSON。
            if (isModerationBlocked(error)) {
                showChatToast("这一帧连续被生图服务的安全审核拦下了。换一条剧情、或隔一会儿再试；也可以先把手动「含你」关掉。", 5600);
            } else {
                // v1.7.169：失败原因让用户来得及读完（4s 常常一闪而过，被误认为「点了没反应」）
                showChatToast(`生成经典画面失败：${message.slice(0, 200)}`, 6500);
            }
        } finally {
            setIsCapturingFrame(false);
            setCapturingTurnId(null);
        }
    }, [
        isCapturingFrame, isOfflineGenerating, offlineTurns, offlineParticipants,
        includeSelfInFrame, character, session, handleTextPhotoGenerate,
    ]);

    // v1.7.141：线下定格结果弹窗里的「重新生成」——用玩家自己改过的提示词重生图，
    // 对齐线上「文字生图」弹窗的「可编辑提示词 + 重生图」闭环，不再纯看运气重 roll。
    const handleFrameRegenerate = useCallback(async () => {
        if (!framePreview || frameRegenerating) return;
        const draft = frameDraft.trim();
        if (!draft) {
            showChatToast("提示词为空，没法重生成～");
            return;
        }
        setFrameRegenerating(true);
        try {
            const shotModeSpec = frameShotMode !== "free" ? FRAME_SHOT_MODE_SPEC[frameShotMode] : "";
            const shotPrompt = `${draft}。${shotModeSpec ? shotModeSpec + "。" : ""}${framePreview.shootSpec}`;
            const url = await handleTextPhotoGenerate(shotPrompt, framePreview.castIds, framePreview.hairOverride, { animated: loadImageGenerationSettings().sendAnimatedGif });
            if (!url) throw new Error("生图返回为空，请重试。");
            const blob = dataUrlToBlob(url);
            const assetId = blob ? await saveChatImageToIndexedDB(blob) : null;
            if (assetId) {
                const updated = updateChatOfflineTurn(session.id, framePreview.turnId, {
                    imageAssetId: assetId,
                    framePrompt: draft,
                });
                if (updated) {
                    setOfflineTurns((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                }
            }
            setFramePreview((p) => (p ? { ...p, dataUrl: url, prompt: draft } : p));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (isModerationBlocked(error)) {
                showChatToast("这一帧被安全审核拦下了，试着把提示词改含蓄一点再生成。", 5200);
            } else {
                showChatToast(`重新生成失败：${message.slice(0, 200)}`, 4000);
            }
        } finally {
            setFrameRegenerating(false);
        }
    }, [framePreview, frameRegenerating, frameDraft, handleTextPhotoGenerate, session.id, setOfflineTurns, showChatToast, frameShotMode]);

    const handleTextPhotoSend = useCallback((prompt: string, dataUrl: string) => {
        setRichModal(null);
        sendRichMessage("image", { label: prompt }, "", dataUrl);
    }, [sendRichMessage]);

    // 「生图」弹窗里的「保存」：只落进相册，不往聊天里发消息。
    // 相册是按角色存的，所以单聊存当前角色；群聊存所选的第一个真实角色（相册本身没有「群」这一层）。
    const handleTextPhotoSave = useCallback(async (prompt: string, dataUrl: string, selectedIds: string[]) => {
        const blob = dataUrlToBlob(dataUrl);
        if (!blob) throw new Error("图片数据解析失败，请重新生成后再保存");
        const assetId = await saveChatImageToIndexedDB(blob);
        if (!assetId) throw new Error("图片写入本地图库失败，请重试");

        const chars = loadCharacters();
        const hasChar = (id: string | null | undefined): id is string => !!id && chars.some((c) => c.id === id);
        let targetId: string | null = null;
        if (!session.isGroup && hasChar(session.contactId)) targetId = session.contactId;
        if (!targetId) targetId = selectedIds.find((id) => hasChar(id)) ?? null;
        if (!targetId) targetId = (session.participantIds ?? []).find((id) => hasChar(id)) ?? null;
        if (!targetId && hasChar(session.contactId)) targetId = session.contactId;
        if (!targetId) throw new Error("这里没有可保存到的角色相册");

        const now = new Date();
        const caption = prompt.trim() || "生图";
        appendCheckPhoneUserPhoto({
            id: `text_photo_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
            characterId: targetId,
            assetId,
            albumId: USER_TEXT_PHOTO_ALBUM_ID,
            albumTitle: USER_TEXT_PHOTO_ALBUM_TITLE,
            title: caption.slice(0, 24),
            description: caption,
            shotAtLabel: now.toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }),
            locationLabel: "手机相册",
            tone: "mist",
            createdAt: now.toISOString(),
        });
        showChatToast("已保存到相册 · 我的生图（不会发进聊天）");
    }, [session.contactId, session.isGroup, session.participantIds, showChatToast]);

    const sendSystemInstruction = (content: string): boolean => {
        if (isGenerating) {
            showChatToast("请先等待对方回复");
            return false;
        }
        const trimmed = content.trim();
        if (!trimmed) return false;

        cancelFollowUp(session.id);
        setQuotingMessage(null);

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content: trimmed,
            mediaType: "system_instruction",
        });
        setMessages(prev => [...prev, newMsg]);
        setPendingGenerate(true);
        return true;
    };

    const handleOpenCustomPlusAction = useCallback((action: RegisteredCustomAppChatPlusAction) => {
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        const app = getInstalledCustomApp(action.appId);
        if (!app) {
            showChatToast("这个自定义 APP 已不存在");
            setCustomPlusActions(loadCustomAppChatPlusActions());
            return;
        }
        const presentation = getCustomChatPlusPresentation(action);
        const launchContext = {
            source: "chat_plus_action",
            sessionId: session.id,
            characterId: session.contactId,
            characterName: character?.name,
            isGroup: Boolean(session.isGroup),
            groupName: session.groupName,
            participantIds: session.participantIds ?? [],
            participants: groupCharacters.map(item => ({ id: item.id, name: item.name })),
            actionId: action.id,
            actionLabel: action.label,
            entry: action.entry,
            directiveId: action.directiveId,
            sceneId: action.sceneId,
            sceneTag: action.sceneTag,
            appTags: action.tags,
            data: action.data,
            presentation,
            panelHeight: action.panelHeight,
            appId: action.appId,
            appName: action.appName,
        };
        if (presentation === "fullscreen") {
            window.dispatchEvent(new CustomEvent("open-app", {
                detail: {
                    appId: toCustomAppIconId(action.appId),
                    launchContext,
                },
            }));
            return;
        }
        setActiveCustomChatPlus({
            app,
            action,
            presentation,
            launchContext,
        });
    }, [character?.name, groupCharacters, session.contactId, session.groupName, session.id, session.isGroup, session.participantIds]);

    const sendShoppingGiftMessage = (gift: ShoppingGiftCandidate, recipient?: Character): boolean => {
        if (session.isGroup && !recipient) {
            showChatToast("请选择收礼对象");
            return false;
        }
        const sent = sendRichMessage("gift", {
            label: gift.productName,
            giftName: gift.productName,
            shoppingGiftId: gift.id,
            giftOrderId: gift.orderId,
            giftItemId: gift.itemId,
            giftMerchantLabel: gift.merchantLabel,
            giftPriceLabel: gift.priceLabel,
            giftPreviewIcon: gift.previewIcon,
            giftTone: gift.tone,
            giftDeliveredAt: gift.deliveredAt,
            giftSentAt: new Date().toISOString(),
            senderName: userIdentity?.name || "你",
            ...(recipient ? { recipientId: recipient.id, recipientName: recipient.name } : {}),
        });
        if (sent) showChatToast("礼物已送出");
        return sent;
    };

    const triggerAIResponse = async () => {
        if (isGeneratingRef.current) {
            if (activeGenerationRuns.has(session.id)) return;
            // 上一轮被外部取消/顶替后收尾提前返回过，标记已是陈旧状态：复位后继续本次请求
            isGeneratingRef.current = false;
            setIsGenerating(false);
            clearGenerationLock(session.id);
        }
        const generationRun = createGenerationRun(session.id);
        const generationRunId = generationRun.runId;
        const isCurrentGeneration = () => isGenerationRunActive(session.id, generationRunId);
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration };
        let shouldRunDeclineReply = false;
        isGeneratingRef.current = true;
        setIsGenerating(true);
        setPendingGenerate(false);
        setGenerationLock(session.id);

        // 活人感异步回复：延迟前等待，模拟真人节奏
        if (session.lifelikeEnabled && !session.isGroup) {
            const delayMin = session.lifelikeDelayMin ?? 5;
            const delayMax = session.lifelikeDelayMax ?? 30;
            const hour = new Date().getHours();
            const isNight = hour >= 23 || hour < 7;
            const minMs = Math.round((isNight ? delayMin * 2.5 : delayMin) * 1000);
            const maxMs = Math.round((isNight ? delayMax * 2.5 : delayMax) * 1000);
            const delayMs = minMs + Math.random() * (maxMs - minMs);

            setLifelikeWaiting(true);
            await new Promise<void>((resolve) => {
                lifelikeTimerRef.current = setTimeout(() => {
                    lifelikeTimerRef.current = null;
                    resolve();
                }, delayMs);
                lifelikeSkipRef.current = resolve;
            });
            lifelikeSkipRef.current = null;
            setLifelikeWaiting(false);

            // 延迟期间可能被取消
            if (!isCurrentGeneration()) return;
        }

        try {
            const latestMessages = loadChatMessages(session.id);
            // 按需生图硬开关：用户最近明确要照片时，群聊里角色回复的 [照片:] 才放行
            const allowImageTags = true;
            if (session.isGroup) {
                const streamedImageReplacementTasks: Promise<unknown>[] = [];
                // 每轮 LLM 调用的思维链：中间轮挂到该轮首条气泡，最终轮传给 processGroupParts
                let pendingGroupReasoning: string | undefined;
                const results = await generateGroupChatCompletion(session, latestMessages, {
                    onReasoning: (t) => { pendingGroupReasoning = t; },
                    onTextPart: async (text, senderInfo, options) => {
                        if (!isCurrentGeneration()) return;
                        if (!text.trim() || !senderInfo) return;
                        const cleanedEditableText = cleanEditableAssistantText(text);
                        if (!cleanedEditableText) return;
                        const roundReasoning = pendingGroupReasoning;
                        pendingGroupReasoning = undefined;
                        const responseBatchId = options?.responseBatchId || createResponseBatchId();
                        const rawResponseText = options?.rawResponseText ?? text;
                        const responseRoundId = senderInfo.responseRoundId || createResponseRoundId();
                        const editableResponseText = senderInfo.editableResponseText || `[${senderInfo.characterName}]: ${cleanedEditableText}`;
                        const previousState = getLatestCharacterStateValues(senderInfo.characterId);
                        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(text, previousState, { allowImageTags });
                        const parts = stripInvalidStickerParts(rawParts, senderInfo.characterId);
                        let attachedState = false;
                        let savedAnyPart = false;
                        for (const part of parts) {
                            throwIfGenerationStopped(generationGuard);
                            if (!part.content.trim() && !part.mediaType) continue;
                            const draft = buildAssistantMessageDraft(part, {
                                sessionId: session.id,
                                role: "assistant",
                                content: part.content,
                                mediaType: part.mediaType,
                                mediaData: part.mediaData,
                                responseBatchId,
                                rawResponseText,
                                responseRoundId,
                                editableResponseText,
                                statusPanel: !attachedState && statusPanel ? statusPanel : undefined,
                                statusRegionMode: customStatusActive && !attachedState && statusPanel ? "custom" as const : undefined,
                                innerMonologue: !attachedState && innerMonologue ? innerMonologue : undefined,
                                reasoningText: !attachedState ? roundReasoning : undefined,
                                stateValues: !attachedState && stateValues.length > 0 ? stateValues : undefined,
                                freshStateValues: !attachedState ? freshStateValues : undefined,
                                senderCharacterId: senderInfo.characterId,
                                senderName: senderInfo.characterName,
                            }, generationGuard);
                            throwIfGenerationStopped(generationGuard);
                            const msg = pushChatMessage(draft);
                            streamedImageReplacementTasks.push(scheduleGeneratedImageReplacement(msg, senderInfo.characterId, generationGuard));
                            attachedState = true;
                            savedAnyPart = true;
                            setMessages(prev => [...prev, msg]);
                        }
                        if (!savedAnyPart && (statusPanel || innerMonologue || roundReasoning)) {
                            throwIfGenerationStopped(generationGuard);
                            const msg = pushChatMessage({
                                sessionId: session.id,
                                role: "assistant",
                                content: "",
                                mediaType: undefined,
                                responseBatchId,
                                rawResponseText,
                                responseRoundId,
                                editableResponseText,
                                statusPanel,
                                statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                                innerMonologue,
                                reasoningText: roundReasoning,
                                stateValues: stateValues.length > 0 ? stateValues : undefined,
                                freshStateValues,
                                senderCharacterId: senderInfo.characterId,
                                senderName: senderInfo.characterName,
                            });
                            setMessages(prev => [...prev, msg]);
                        }
                    },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        persistToolNotice(notice);
                    },
                    onToolResult: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId: options?.toolExecutionId,
                        });
                    },
                    onToolAssistantTurn: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        persistHiddenAssistantToolCall(content, options);
                    },
                    onToolExecution: (results, _historyContent, options) => {
                        if (!isCurrentGeneration()) return;
                        handleToolExecution(results, generationGuard, options?.toolExecutionId);
                    },
                    onNativeToolAssistantTurn: async ({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) => {
                        if (!isCurrentGeneration()) return;
                        const nameToId = new Map(groupCharacters.map(item => [item.name, item.id]));
                        const visibleResults = parseGroupChatResponse(content, nameToId)
                            .filter(item => item.responseText.trim());
                        if (visibleResults.length > 0) {
                            await processGroupParts(visibleResults, setMessages, generationGuard, reasoning);
                        }

                        throwIfGenerationStopped(generationGuard);
                        const firstActorName = typeof toolCalls[0]?.args?.actorName === "string"
                            ? toolCalls[0].args.actorName.trim()
                            : "";
                        const firstActor = groupCharacters.find(item => item.name === firstActorName);
                        pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: "",
                            rawResponseText: rawContent,
                            nativeToolCalls: toolCalls,
                            nativeToolReasoning: reasoning,
                            nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
                            senderCharacterId: firstActor?.id,
                            senderName: firstActorName || firstActor?.name,
                        });
                        trackNativeToolCalls(session.id, generationRunId, toolCalls.map(call => ({ id: call.id, name: call.name })));
                    },
                    onNativeToolResult: ({ toolCallId, name, content, toolExecutionId }) => {
                        if (!isCurrentGeneration()) return;
                        pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId,
                            nativeToolResult: { toolCallId, name, content },
                        });
                        resolveNativeToolCall(session.id, generationRunId, toolCallId);
                    },
                }, {
                    signal: generationRun.controller.signal,
                    appTags: theaterMode ? ["group_chat"] : undefined,
                });
                if (!isCurrentGeneration()) return;
                if (streamedImageReplacementTasks.length > 0) {
                    await Promise.allSettled(streamedImageReplacementTasks);
                    throwIfGenerationStopped(generationGuard);
                }
                await processGroupParts(results, setMessages, generationGuard, pendingGroupReasoning);
            } else {
                let lastSendResult: Awaited<ReturnType<typeof splitAndSaveAIMessages>> | undefined;
                // 每轮 LLM 调用的思维链，onReasoning 先于该轮 onTextPart 触发
                let pendingReasoning: string | undefined;

                const result = await generateChatCompletion(session, latestMessages, {
                    appTags: theaterMode ? ["chat"] : ["chat", "text"],
                    signal: generationRun.controller.signal,
                }, {
                    onReasoning: (t) => { pendingReasoning = t; },
                    onTextPart: async (text, _senderInfo, options) => {
                        if (!isCurrentGeneration()) return;
                        if (text.trim()) {
                            // 角色自主建群标签拦截（1:1 场景）：建群 + 把用户拉进去，再从文本里剥掉标签
                            const cg = CREATE_GROUP_TAG_RE.exec(text);
                            if (cg) {
                                const created = applyAIProactiveGroupCreate(session.contactId, {
                                    adminActorName: (cg[1] || "").trim(),
                                    groupName: (cg[2] || "").trim(),
                                    memberNames: (cg[3] || "").trim(),
                                });
                                if (created) {
                                    showChatToast(`${cg[1]?.trim() || ""} 创建了群聊「${created.groupName}」并把你拉了进去`);
                                }
                                text = text.replace(CREATE_GROUP_TAG_RE, "");
                            }
                            // 角色主动发好友申请标签拦截（1:1 场景）：写入待处理申请 + 刷新红点，再从文本里剥掉标签
                            const fg = ADD_FRIEND_TAG_RE.exec(text);
                            if (fg) {
                                applyAIProactiveFriendRequest(session.contactId, fg[1] || "");
                                text = text.replace(ADD_FRIEND_TAG_RE, "");
                            }
                            // 剧情变化更新日程标签拦截（1:1 场景）：原计划被新剧情覆盖时 AI 同步日历，再从文本里剥掉标签
                            const sd = SCHEDULE_UPDATE_TAG_RE.exec(text);
                            if (sd) {
                                const applied = applyScheduleUpdateForCharacter(session.contactId, sd[1] || "");
                                if (applied.ok) {
                                    showChatToast(`已更新日程：${applied.title}`);
                                    window.dispatchEvent(new CustomEvent("calendar-updated"));
                                } else {
                                    showChatToast(applied.error || "日程更新失败");
                                }
                                text = text.replace(SCHEDULE_UPDATE_TAG_RE, "");
                            }
                            // 见面邀请卡拦截（1:1 场景）：解析 [邀请见面] 块 → 剥离文本 + 单独建一张邀请卡片消息
                            const mi = MEETING_INVITE_TAG_RE.exec(text);
                            if (mi) {
                                const parsed = parseMeetingInvite(mi[1] || "");
                                const stripped = text.replace(MEETING_INVITE_TAG_RE, "").trim();
                                if (parsed) {
                                    // 先存剥离后的叙述文本（若有），保证叙述在前、卡片在后
                                    if (stripped) {
                                        lastSendResult = await splitAndSaveAIMessages(stripped, { ...options, ...generationGuard, reasoningText: pendingReasoning });
                                        pendingReasoning = undefined;
                                    }
                                    const invMsg = pushChatMessage({
                                        sessionId: session.id,
                                        role: "assistant",
                                        content: "",
                                        mediaType: "meeting_invite",
                                        mediaData: {
                                            meetingInviteStatus: "pending",
                                            meetingInviteCharacterId: session.contactId,
                                            meetingInviteCharacterName: character?.name || "",
                                            meetingInviteRaw: (mi[1] || "").trim(),
                                            meetingInviteTitle: parsed.title,
                                            meetingInviteDescription: parsed.description,
                                            meetingInviteAcceptResponse: parsed.accept,
                                            meetingInviteDeclineResponse: parsed.decline,
                                        },
                                    });
                                    setMessages(prev => [...prev, invMsg]);
                                    text = "";
                            } else {
                                // 有包裹块但没抽到字段：仅剥离，不建卡
                                text = stripped;
                            }
                        } else if (!offlineMode && !session.isGroup && character?.meetingInviteEnabled === true) {
                            // 兜底：角色光说"发张邀请卡"却没吐出 [邀请见面] 块（软约束偶尔失效），
                            // 这里按叙述意图合成一张卡片弹出来，保证"说发就真发"，不再反复打扰用户。
                            const intent = text.match(/发\s*[一]?\s*张\s*(?:见面)?\s*(?:邀[请约]|约会)?\s*卡|发\s*[一]?\s*张\s*(?:邀请|见面|约会)/i);
                            if (intent) {
                                const strippedNarration = text.replace(intent[0], "").replace(/[~～。，,！!？?\s]+$/g, "").trim();
                                const invMsg = pushChatMessage({
                                    sessionId: session.id,
                                    role: "assistant",
                                    content: "",
                                    mediaType: "meeting_invite",
                                    mediaData: {
                                        meetingInviteStatus: "pending",
                                        meetingInviteCharacterId: session.contactId,
                                        meetingInviteCharacterName: character?.name || "",
                                        meetingInviteRaw: "",
                                        meetingInviteTitle: `${character?.name || "TA"}想见你一面`,
                                        meetingInviteDescription: strippedNarration
                                            ? "角色发来了线下见面邀请，点「接受邀请」就能进入这次见面的剧情。"
                                            : "想和你线下见个面，点「接受邀请」进入剧情。",
                                        meetingInviteAcceptResponse: "",
                                        meetingInviteDeclineResponse: "",
                                    },
                                });
                                setMessages(prev => [...prev, invMsg]);
                                // 保留角色原本的叙述（去掉"发张卡"那句），让上下文连贯；没有则只留卡片
                                text = strippedNarration;
                            }
                        }
                        const reasoningText = pendingReasoning;
                            pendingReasoning = undefined;
                            lastSendResult = await splitAndSaveAIMessages(text, { ...options, ...generationGuard, reasoningText });
                        }
                    },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        persistToolNotice(notice);
                    },
                    onToolResult: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        // Persist to history for future LLM context, hidden from UI
                        persistHiddenToolResult(content, options?.toolExecutionId);
                    },
                    onToolAssistantTurn: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        persistHiddenAssistantToolCall(content, options);
                    },
                    onNativeToolAssistantTurn: async ({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) => {
                        if (!isCurrentGeneration()) return;
                        // Publish the visible turn (text + stickers / images / red packets /
                        // etc.) through the same splitter as normal replies, so rich media
                        // isn't dropped and blank-line-separated text becomes separate
                        // bubbles. The native tool-call metadata then rides on a separate
                        // empty carrier message — mirroring the group-chat path above.
                        if (content.trim()) {
                            await splitAndSaveAIMessages(content, { ...generationGuard, reasoningText: reasoning });
                        }
                        if (!isCurrentGeneration()) return;
                        const carrier = pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: "",
                            rawResponseText: rawContent,
                            nativeToolCalls: toolCalls,
                            nativeToolReasoning: reasoning,
                            nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
                        });
                        setMessages(prev => [...prev, carrier]);
                        trackNativeToolCalls(session.id, generationRunId, toolCalls.map(call => ({ id: call.id, name: call.name })));
                    },
                    onNativeToolResult: ({ toolCallId, name, content, toolExecutionId }) => {
                        if (!isCurrentGeneration()) return;
                        const msg = pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId,
                            nativeToolResult: { toolCallId, name, content },
                        });
                        setMessages(prev => [...prev, msg]);
                        resolveNativeToolCall(session.id, generationRunId, toolCallId);
                    },
                    onToolExecution: (results, _historyContent, options) => {
                        if (!isCurrentGeneration()) return;
                        handleToolExecution(results, generationGuard, options?.toolExecutionId);
                    },
                });
                if (!isCurrentGeneration()) return;

                if (lastSendResult) {
                    scheduleFollowUp(session.id, 0, lastSendResult.stateValues);
                    const isHidden = !mountedRef.current || !isChatRoomElementVisible(wrapperRef.current);
                    if (isHidden && lastSendResult.triggerCall) {
                        window.dispatchEvent(new CustomEvent("ai-call-trigger", {
                            detail: { sessionId: session.id, type: lastSendResult.triggerCall },
                        }));
                    } else {
                        handleCallTrigger(lastSendResult.triggerCall);
                    }
                    shouldRunDeclineReply = Boolean(lastSendResult.hasDecline);
                }
            }
        } catch (error: any) {
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            const errorMsg = pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `⚠️ 发送失败: ${error?.message || String(error)}`
            });
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            if (finishGenerationRun(session.id, generationRunId)) {
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
                if (!mountedRef.current) {
                    window.dispatchEvent(new CustomEvent(CHAT_BG_COMPLETE, { detail: { sessionId: session.id } }));
                }
                // If user sent more messages while AI was generating, show the generate button again
                const latestMsgs = loadChatMessages(session.id);
                const last = latestMsgs[latestMsgs.length - 1];
                if (last && last.role === "user") {
                    setPendingGenerate(true);
                }
            } else if (!activeGenerationRuns.has(session.id)) {
                // 本轮被外部取消且没有新一轮接手：仍需复位，否则「生成中」标记永久卡死，
                // 后续联动/追问的回复请求会被静默吞掉
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
            }
        }
        if (shouldRunDeclineReply) await triggerReply();
    };

    // 收起键盘（或关掉表情/加号面板）并安静 N 秒后自动触发回复，
    // 等价于替用户点一次「触发回复」。判定全在 hook 内部，配置关掉后与手动模式一致。
    useKeyboardDismissAutoSend(wrapperRef, {
        active: !offlineMode && !isMultiSelectMode,
        pending: pendingGenerate,
        generating: isGenerating,
        panelOpen: showEmojiPanel || showStickerPanel || showPlusMenu,
        sessionId: session.id,
        onTrigger: () => { void triggerAIResponse(); },
    });

    useEffect(() => {
        const handleCustomAppReplyRequest = (event: Event) => {
            const detail = (event as CustomEvent<{
                sessionId?: string;
                characterId?: string;
                handled?: boolean;
                busy?: boolean;
            }>).detail;
            const requestSessionId = typeof detail?.sessionId === "string" ? detail.sessionId : "";
            const requestCharacterId = typeof detail?.characterId === "string" ? detail.characterId : "";
            const matches = requestSessionId
                ? requestSessionId === session.id
                : Boolean(requestCharacterId && !session.isGroup && requestCharacterId === session.contactId);
            if (!matches) return;

            if (detail) detail.handled = true;
            syncMessagesFromStorage();
            // 真在生成中：如实告知调用方（避免记成「已生成回应」），本轮结束后 pendingGenerate 兜底
            if (isGeneratingRef.current && activeGenerationRuns.has(session.id)) {
                if (detail) detail.busy = true;
                return;
            }
            void triggerAIResponse();
        };

        window.addEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
        return () => window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
    }, [session.contactId, session.id, session.isGroup, syncMessagesFromStorage, triggerAIResponse]);

    // 围观群/被禁言时用户不能发言
    const ensureGroupSpeakPermission = (): boolean => {
        if (!session.isGroup) return true;
        if (session.isSpectator) {
            showChatToast("围观群不能发言，只能点生成");
            return false;
        }
        const muteMs = getGroupMuteRemainingMs(session, GROUP_SELF_KEY);
        if (muteMs > 0) {
            showChatToast(`你已被禁言，剩余${formatMuteRemainingLabel(muteMs)}`);
            return false;
        }
        return true;
    };

    const handleSendText = (text: string): boolean => {
        if (!ensureGroupSpeakPermission()) return false;
        if (isGenerating) {
            showChatToast("请先等待对方回复");
            return false;
        }
        const trimmed = text.trim();
        if (!trimmed) return false;

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        // If quoting a message, send as quote type
        const isQuoting = !!quotingMessage;
        const quoteData = quotingMessage ? {
            quoteMessageId: quotingMessage.id,
            quotePreview: quotingMessage.content.slice(0, 50),
            quoteRole: quotingMessage.role,
        } : undefined;
        setQuotingMessage(null);

        const commitSendText = (currentText: string) => {
            // 掷骰子：整条消息就是骰子图标时，发骰子气泡（内容仅图标），
            // 点数由系统旁白公布——避免结果挂在 user 消息上被角色模仿格式
            const diceOnly = !isQuoting && isDiceOnlyMessage(currentText);
            const diceFace = diceOnly ? rollChatDiceFace() : 0;

            const newMsg = pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: currentText,
                mediaType: diceOnly ? "dice" : isQuoting ? "quote" : undefined,
                mediaData: diceOnly ? { diceFace } : isQuoting ? quoteData : undefined,
            });

            setMessages(prev => [...prev, newMsg]);
            if (diceOnly) {
                const diceAside = pushChatMessage({
                    sessionId: session.id,
                    role: "system",
                    content: formatChatDiceResultMessage(diceFace),
                });
                setMessages(prev => [...prev, diceAside]);
            }
            setPendingGenerate(true);
        };

        // 聊天插件织入点 user.beforeSend：无插件时走原同步路径，
        // 有插件时输入框先清空，改写/取消在异步续体里完成
        if (getChatPluginHookBus().hasHandlers("user.beforeSend")) {
            void runChatPluginTransform("user.beforeSend", {
                text: trimmed,
                sessionId: session.id,
                isGroup: !!session.isGroup,
                cancelled: false,
            }).then(payload => {
                if (payload.cancelled) return;
                const finalText = typeof payload.text === "string" ? payload.text.trim() : trimmed;
                if (finalText) commitSendText(finalText);
            });
        } else {
            commitSendText(trimmed);
        }
        return true;
    };

    // 线下 XML 构造与提示词查看器共用 lib/offline-prompt-builder（社区 #108），
    // 保证「预览 = 真实发出的提示词」；此处仅包一层稳定引用。
    // 自定义状态栏：custom 生效时新消息盖戳，折叠区改走用户渲染代码；旧消息按原生渲染
    // statusRegionRevision 由 STATUS_REGION_UPDATED_EVENT 递增，确保小卷/设置面板改写后重读
    const statusRegionCfg = useMemo(
        () => getStatusRegionConfig(session.id),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [session.id, statusRegionRevision],
    );
    const customStatusActive = isCustomStatusRegionActive(statusRegionCfg);
    // 线下状态栏用的渲染 HTML：用户没单独填线下渲染时，回落到内置「线下场景手记」模板
    const offlineStatusRender = resolveOfflineRenderHtml(statusRegionCfg);

    const formatOfflineTurnXml = useCallback((turn: ChatOfflineTurn): string => formatOfflineTurnXmlShared(turn), []);

    const buildOfflinePromptHistory = (turns: ChatOfflineTurn[], pendingUserContent: string): ChatMessage[] =>
        buildOfflinePromptHistoryShared(session, turns, pendingUserContent);
    const getOfflineCopyText = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]): string => {
        if (role === "user") return turn.userContent;
        return formatOfflineTurnXml(turn);
    };

    const getOfflineDisplayText = useCallback((turn: ChatOfflineTurn) => {
        const rawSource = formatOfflineTurnXml(turn);
        const rawDisplay = renderDisplayText(rawSource, 2, true);
        const parsed = rawDisplay !== rawSource
            ? parseOfflineResponse(rawDisplay, turn.summaryTag || "summary")
            : null;
        const hasParsedDisplay = Boolean(parsed?.content.trim() || parsed?.summary.trim());
        return {
            userContent: renderDisplayText(turn.userContent, 1, true),
            assistantContent: hasParsedDisplay
                ? (parsed!.content.trim() || renderDisplayText(turn.assistantContent, 2, true))
                : renderDisplayText(turn.assistantContent, 2, true),
            summary: hasParsedDisplay
                ? (parsed!.summary.trim() || renderDisplayText(turn.summary, 2, true))
                : renderDisplayText(turn.summary, 2, true),
        };
    }, [formatOfflineTurnXml, renderDisplayText]);

    const visibleOfflineTurns = useMemo(() => {
        return offlineTurns.slice(-offlineVisibleCount);
    }, [offlineTurns, offlineVisibleCount]);

    const hasMoreOfflineTurns = visibleOfflineTurns.length < offlineTurns.length;

    const offlineDisplayByTurnId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof getOfflineDisplayText>>();
        for (const turn of visibleOfflineTurns) {
            map.set(turn.id, getOfflineDisplayText(turn));
        }
        return map;
    }, [getOfflineDisplayText, visibleOfflineTurns]);

    // 线下朗读用：把这条会话里会发言的角色列出来（单聊=对方一个；群聊=全体群成员），
    // 朗读时按「谁说的」挂到对应角色自己的嗓音上，不串音。
    const offlineSpeakers = useMemo<{ id: string; name: string }[]>(() => {
        if (session.isGroup) {
            const chars = loadCharacters();
            return (session.participantIds || []).map((id) => {
                const c = chars.find((ch) => ch.id === id);
                return { id, name: c?.name || id };
            });
        }
        return character ? [{ id: character.id, name: character.name }] : [];
    }, [session.isGroup, session.participantIds, character]);

    const loadMoreOfflineTurns = useCallback(() => {
        if (!hasMoreOfflineTurns) return;
        const el = scrollRef.current;
        if (el) {
            offlineLoadMoreRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        setOfflineVisibleCount(count => Math.min(count + OFFLINE_LOAD_MORE_COUNT, offlineTurns.length));
    }, [hasMoreOfflineTurns, offlineTurns.length]);

    useLayoutEffect(() => {
        const restore = offlineLoadMoreRestoreRef.current;
        const el = scrollRef.current;
        if (!restore || !el) return;
        el.scrollTop = restore.scrollTop + (el.scrollHeight - restore.scrollHeight);
        offlineLoadMoreRestoreRef.current = null;
    }, [visibleOfflineTurns.length]);

    // v1.7.175：线下正文圈选检测。只认「选区落在 .chat-offline-text 内、且长度够」的情况，
    // 浮出「用这段生图」。选区一塌（点别处/点按钮）就延迟清掉浮标，延迟是为了让按钮 onClick 先执行。
    useEffect(() => {
        const handleSelectionChange = () => {
            if (!offlineMode || !isChatRoomElementVisible(wrapperRef.current)) {
                setExcerptGen(null);
                return;
            }
            const selection = window.getSelection();
            if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
                if (excerptClearTimerRef.current) clearTimeout(excerptClearTimerRef.current);
                excerptClearTimerRef.current = setTimeout(() => setExcerptGen(null), 260);
                return;
            }
            const text = selection.toString().trim();
            if (text.length < 4) return;
            const anchorNode = selection.anchorNode;
            const focusNode = selection.focusNode;
            const toEl = (n: Node | null): Element | null => (n?.nodeType === Node.ELEMENT_NODE ? (n as Element) : (n?.parentElement ?? null));
            const anchorEl = toEl(anchorNode);
            const focusEl = toEl(focusNode);
            // 两端都必须落在线下正文里，且属于同一个 chat-room，避免跨气泡/跨会话误抓
            if (!anchorEl || !focusEl || !wrapperRef.current?.contains(anchorEl) || !wrapperRef.current?.contains(focusEl)) return;
            const host = anchorEl.closest(".chat-offline-text");
            const hostFocus = focusEl.closest(".chat-offline-text");
            if (!host || host !== hostFocus) return;
            const entry = host.closest('[data-offline-turn-id]');
            const turnId = entry?.getAttribute("data-offline-turn-id");
            if (!turnId) return;
            const rect = selection.getRangeAt(0).getBoundingClientRect();
            if (excerptClearTimerRef.current) clearTimeout(excerptClearTimerRef.current);
            setExcerptGen({ turnId, text, x: rect.left + rect.width / 2, y: rect.top });
        };
        document.addEventListener("selectionchange", handleSelectionChange);
        return () => {
            document.removeEventListener("selectionchange", handleSelectionChange);
            if (excerptClearTimerRef.current) clearTimeout(excerptClearTimerRef.current);
        };
    }, [offlineMode]);

    const handleOfflinePointerDown = (e: React.PointerEvent, target: OfflineActionTarget) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        // v1.7.175：assistant 正文要走原生划词，不能 preventDefault（会挡住 touch 端选区）；
        // 但仍保留 500ms 长按弹菜单——划词时手指会移动，pointermove 超过阈值会取消长按。
        if (target.role !== "assistant") e.preventDefault();
        const anchor = { x: e.clientX, y: e.clientY };
        startPosRef.current = anchor;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            longPressTriggeredRef.current = true;
            openOfflineContextMenu(target, anchor);
            longPressTimerRef.current = null;
        }, 500);
    };

    const handleOfflineEditStart = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]) => {
        setActiveOfflineTarget(null);
        setEditingOfflineTarget({ turnId: turn.id, role });
        setEditingOfflineContent(role === "user" ? turn.userContent : formatOfflineTurnXml(turn));
    };

    const toggleOfflineMode = () => {
        if (!offlineMode && isGenerating) {
            showChatToast("请先等待对方回复");
            return;
        }
        if (offlineMode && isOfflineGenerating) {
            showChatToast("线下回复生成中");
            return;
        }
        cancelFollowUp(session.id);
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        setQuotingMessage(null);
        setActiveOfflineTarget(null);
        const willEnter = !offlineMode;
        setOfflineVisibleCount(OFFLINE_INITIAL_LOAD);
        // 进/出线下都只做一件事：从存储读回已有的线下记录（永远保留，绝不自动清空）。
        // 用户明确要求线下记录必须一直留着，所以无论进入还是退出都不抹任何数据。
        setOfflineTurns(loadChatOfflineTurns(session.id));
        if (willEnter) {
            // 进入线下时的温和提示（非记录，可清）：上一次生成留下的「建议开启白名单」提示不再复用
            setOfflineSuggests([]);
        }
        setOfflineMode(prev => {
            const next = !prev;
            kvSet(CHAT_OFFLINE_MODE_PREFIX + session.id, next ? "1" : "0");
            return next;
        });
    };

    const toggleTheaterMode = () => {
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setTheaterMode(prev => {
            const next = !prev;
            if (next) kvSet(CHAT_THEATER_MODE_PREFIX + session.id, "1");
            else kvRemove(CHAT_THEATER_MODE_PREFIX + session.id);
            return next;
        });
    };

    const closeTheaterMode = () => {
        kvRemove(CHAT_THEATER_MODE_PREFIX + session.id);
        setTheaterMode(false);
    };

    const handleOfflineSend = (inputText: string): boolean => {
        if (isOfflineGenerating) {
            showChatToast("线下回复生成中");
            return false;
        }
        const currentText = inputText.trim();
        if (!currentText && !(session.isGroup && session.isSpectator)) return false;

        cancelFollowUp(session.id);
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        setPendingOfflineUserText(currentText);
        offlineGenerationInputRef.current = currentText;
        setIsOfflineGenerating(true);
        const offlineRun = createOfflineGenerationRun(session.id);
        const offlineRunId = offlineRun.runId;
        const isCurrentOfflineRun = () => isOfflineGenerationRunActive(session.id, offlineRunId);

        void (async () => {
            try {
                const history = buildOfflinePromptHistory(offlineTurns, currentText);
                // props.session 不可变，构造带当前「在场角色」镜像的增强 session 传给生成函数
                const effectiveSession: ChatSession = { ...session, offlineParticipants };
                const result = session.isGroup
                    ? await generateGroupOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal })
                    : await generateOfflineChatCompletion(effectiveSession, history, { signal: offlineRun.controller.signal });
                if (!isCurrentOfflineRun()) return;
                // 自动加入：模型在同轮里顺带输出 [join:名称]/[leave:名称]，解析后更新在场集合
                let finalParticipants = offlineParticipants;
                if (!session.isGroup && (result.pendingJoins?.length || result.pendingLeaves?.length)) {
                    finalParticipants = resolveOfflineParticipantChanges(offlineParticipants, result.pendingJoins, result.pendingLeaves, session.contactId);
                    applyOfflineParticipants(finalParticipants);
                }
                // 温和建议：模型认为应出现但未开白名单的角色（[suggest:名称]），仅提示用户
                if (!session.isGroup && result.pendingSuggests?.length) {
                    setOfflineSuggests(resolveOfflineSuggestChars(result.pendingSuggests));
                } else {
                    setOfflineSuggests([]);
                }
                const assistantContent = result.content.trim() || result.rawText.trim();
                if (!assistantContent) throw new Error("AI 没有返回线下正文");
                if (!result.summary.trim()) showChatToast(`未提取到 <${result.summaryTag}> 摘要`);
                const saved = appendChatOfflineTurn({
                    sessionId: session.id,
                    userContent: currentText,
                    assistantContent,
                    summary: result.summary.trim(),
                    summaryTag: result.summaryTag,
                    rawText: result.rawText,
                    reasoningText: result.reasoning,
                    statusRaw: result.statusRaw,
                });
                setOfflineTurns(prev => [...prev, saved]);
                // 记忆桥：多人线下（有被邀请角色）时，把这次对话沉淀进每个在场角色的长期记忆，
                // 让被邀请的角色之后也能「想起」这段线下时光（不额外调 LLM，仅本地写入）。
                // 用 finalParticipants（含本轮自动加入的人），避免漏掉刚被 [join:] 拉进场景的角色。
                if (!session.isGroup && finalParticipants.length > 1) {
                    void recordOfflineSceneToMemory({
                        sessionId: session.id,
                        participantIds: finalParticipants,
                        mainId: session.contactId,
                        userText: currentText,
                        assistantText: assistantContent,
                    }).catch(() => {});
                }
            } catch (error: any) {
                if (!isCurrentOfflineRun() || isAbortLikeError(error)) return;
                offlineTextInputRef.current?.setText(currentText);
                showChatToast(`线下生成失败: ${error?.message || String(error)}`, 3000);
            } finally {
                if (!finishOfflineGenerationRun(session.id, offlineRunId)) return;
                setPendingOfflineUserText("");
                offlineGenerationInputRef.current = "";
                setIsOfflineGenerating(false);
            }
        })();
        return true;
    };

    const handleOfflineEditSave = () => {
        if (!editingOfflineTarget) return;
        const content = editingOfflineContent.trim();
        const turn = offlineTurns.find(item => item.id === editingOfflineTarget.turnId);
        if (!turn) {
            setEditingOfflineTarget(null);
            setEditingOfflineContent("");
            return;
        }
        if (!content) {
            showChatToast("编辑内容不能为空");
            return;
        }

        if (editingOfflineTarget.role === "user") {
            const nextContent = applyEditTextRegex(content, 1, true);
            const updated = updateChatOfflineTurn(session.id, turn.id, { userContent: nextContent });
            if (updated) setOfflineTurns(prev => prev.map(item => item.id === updated.id ? updated : item));
            setEditingOfflineTarget(null);
            setEditingOfflineContent("");
            return;
        }

        const nextContent = applyEditTextRegex(content, 2, true);
        const parsed = parseOfflineResponse(nextContent, turn.summaryTag || "summary");
        const assistantContent = parsed.content.trim() || parsed.rawText.trim();
        if (!assistantContent) {
            showChatToast("没有解析到线下正文");
            return;
        }
        if (!parsed.summary.trim()) showChatToast(`未提取到 <${parsed.summaryTag}> 摘要`);
        const updated = updateChatOfflineTurn(session.id, turn.id, {
            assistantContent,
            summary: parsed.summary.trim(),
            summaryTag: parsed.summaryTag,
            rawText: parsed.rawText,
            statusRaw: parsed.statusRaw,
        });
        if (updated) setOfflineTurns(prev => prev.map(item => item.id === updated.id ? updated : item));
        setEditingOfflineTarget(null);
        setEditingOfflineContent("");
    };

    const handleOfflineDeleteTurn = (turnId: string) => {
        setOfflineTurns(deleteChatOfflineTurn(session.id, turnId));
        setActiveOfflineTarget(null);
    };

    const handleOfflineDeleteTurnsFrom = (turnId: string) => {
        setOfflineTurns(deleteChatOfflineTurnsFrom(session.id, turnId));
        setActiveOfflineTarget(null);
    };

    const handleOfflineRetryFrom = async (turnId: string) => {
        if (isOfflineGenerating) {
            showChatToast("线下回复生成中");
            return;
        }
        const idx = offlineTurns.findIndex(turn => turn.id === turnId);
        if (idx < 0) return;
        const targetTurn = offlineTurns[idx];
        const baseTurns = offlineTurns.slice(0, idx);
        const retryInput = targetTurn.userContent.trim();
        if (!retryInput) {
            showChatToast("这一轮没有可重试的用户输入");
            return;
        }

        cancelFollowUp(session.id);
        setActiveOfflineTarget(null);
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        saveChatOfflineTurns(session.id, baseTurns);
        setOfflineTurns(baseTurns);
        setPendingOfflineUserText(retryInput);
        offlineGenerationInputRef.current = retryInput;
        setIsOfflineGenerating(true);
        const offlineRun = createOfflineGenerationRun(session.id);
        const offlineRunId = offlineRun.runId;
        const isCurrentOfflineRun = () => isOfflineGenerationRunActive(session.id, offlineRunId);

        try {
            const history = buildOfflinePromptHistory(baseTurns, retryInput);
            // props.session 不可变，构造带当前「在场角色」镜像的增强 session 传给生成函数
            const effectiveSession: ChatSession = { ...session, offlineParticipants };
            const result = session.isGroup
                ? await generateGroupOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal })
                : await generateOfflineChatCompletion(effectiveSession, history, { signal: offlineRun.controller.signal });
            if (!isCurrentOfflineRun()) return;
            // 自动加入：模型在同轮里顺带输出 [join:名称]/[leave:名称]，解析后更新在场集合
            let finalParticipants = offlineParticipants;
            if (!session.isGroup && (result.pendingJoins?.length || result.pendingLeaves?.length)) {
                finalParticipants = resolveOfflineParticipantChanges(offlineParticipants, result.pendingJoins, result.pendingLeaves, session.contactId);
                applyOfflineParticipants(finalParticipants);
            }
            // 温和建议：模型认为应出现但未开白名单的角色（[suggest:名称]），仅提示用户
            if (!session.isGroup && result.pendingSuggests?.length) {
                setOfflineSuggests(resolveOfflineSuggestChars(result.pendingSuggests));
            } else {
                setOfflineSuggests([]);
            }
            const assistantContent = result.content.trim() || result.rawText.trim();
            if (!assistantContent) throw new Error("AI 没有返回线下正文");
            if (!result.summary.trim()) showChatToast(`未提取到 <${result.summaryTag}> 摘要`);
            const saved = appendChatOfflineTurn({
                sessionId: session.id,
                userContent: retryInput,
                assistantContent,
                summary: result.summary.trim(),
                summaryTag: result.summaryTag,
                rawText: result.rawText,
                reasoningText: result.reasoning,
                statusRaw: result.statusRaw,
            });
            setOfflineTurns([...baseTurns, saved]);
            // 记忆桥：多人线下（有被邀请角色）时，把这次对话沉淀进每个在场角色的长期记忆
            // 用 finalParticipants（含本轮自动加入的人），避免漏掉刚被 [join:] 拉进场景的角色。
            if (!session.isGroup && finalParticipants.length > 1) {
                void recordOfflineSceneToMemory({
                    sessionId: session.id,
                    participantIds: finalParticipants,
                    mainId: session.contactId,
                    userText: retryInput,
                    assistantText: assistantContent,
                }).catch(() => {});
            }
        } catch (error: any) {
            if (!isCurrentOfflineRun() || isAbortLikeError(error)) return;
            offlineTextInputRef.current?.setText(retryInput);
            showChatToast(`线下重试失败: ${error?.message || String(error)}`, 3000);
        } finally {
            if (!finishOfflineGenerationRun(session.id, offlineRunId)) return;
            setPendingOfflineUserText("");
            offlineGenerationInputRef.current = "";
            setIsOfflineGenerating(false);
        }
    };

    // 「落成真实群」：把群聊线下叙事抽成真实气泡，预览可改后落成
    const handleRealizeOpen = async () => {
        if (!session.isGroup) return;
        if (offlineTurns.length === 0) {
            showChatToast("还没有线下剧情可落成");
            return;
        }
        setRealizeLoading(true);
        try {
            const bubbles = await extractGroupBubbles(session, offlineTurns);
            if (bubbles.length === 0) {
                showChatToast("没有可落成的对话（剧情里似乎没有角色发言）");
                return;
            }
            setRealizeBubbles(bubbles);
            setRealizeOpen(true);
        } catch (error: any) {
            showChatToast(`抽取失败: ${error?.message || String(error)}`, 3000);
        } finally {
            setRealizeLoading(false);
        }
    };

    const handleRealizeSpeakerChange = (idx: number, speakerId: string) => {
        setRealizeBubbles(prev => prev.map((b, i) => (i === idx ? { ...b, speakerId: speakerId || null } : b)));
    };

    const handleRealizeLineChange = (idx: number, line: string) => {
        setRealizeBubbles(prev => prev.map((b, i) => (i === idx ? { ...b, line } : b)));
    };

    const handleRealizeRemove = (idx: number) => {
        setRealizeBubbles(prev => prev.filter((_, i) => i !== idx));
    };

    const handleRealizeConfirm = async () => {
        const kept = realizeBubbles
            .filter(b => b.speakerId && b.line.trim())
            .map(b => ({ line: b.line.trim(), speakerId: b.speakerId }));
        if (kept.length === 0) {
            showChatToast("没有可落成的气泡（都跳过了）");
            setRealizeOpen(false);
            setRealizeBubbles([]);
            return;
        }
        try {
            const res = await realizeOfflineTurnsToGroup(session, kept);
            showChatToast(`已落成 ${res.pushed} 条${res.skipped ? `，跳过 ${res.skipped} 条` : ""} 到真实群`);
        } catch (error: any) {
            showChatToast(`落成失败: ${error?.message || String(error)}`, 3000);
        } finally {
            setRealizeOpen(false);
            setRealizeBubbles([]);
        }
    };

    const handleRetry = async (msgId: string) => {
        const msgIndex = messages.findIndex(m => m.id === msgId);
        if (msgIndex === -1 || messages[msgIndex].role !== "assistant") return;

        const contextMessages = messages.slice(0, msgIndex);

        // Delete this message and everything after it
        deleteChatMessagesFrom(msgId);
        setMessages(prev => prev.slice(0, msgIndex));
        setActiveMessageId(null);

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        await runManagedGeneration({
            history: contextMessages,
            errorPrefix: "重试失败",
            onDecline: triggerReply,
        });
    };

    const handleRetractMessage = (msgId: string) => {
        retractChatMessage(msgId);
        setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isRetracted: true } : m));
        setActiveMessageId(null);
    };

    const handleEditMessageStart = (msg: ChatMessage) => {
        setEditingResponseBatchId(null);
        setEditingResponseRoundId(null);
        setEditingResponseContent("");
        setEditingMessageId(msg.id);
        // 语音条的文字存在 mediaData.label 里，content 是空的
        setEditingContent(msg.mediaType === "audio" ? (msg.mediaData?.label || msg.content) : msg.content);
        setActiveMessageId(null);
    };

    const handleEditMessageSave = () => {
        if (!editingMessageId || !editingContent.trim()) {
            setEditingMessageId(null);
            setEditingContent("");
            return;
        }

        const originalMessage = messages.find(m => m.id === editingMessageId) || loadChatMessages(session.id).find(m => m.id === editingMessageId);
        const isEditingSystemInstruction = originalMessage ? isSystemInstructionMessage(originalMessage) : false;
        const placement = originalMessage?.role === "user" ? 1 : 2;
        const nextContent = isEditingSystemInstruction
            ? editingContent.trim()
            : applyEditTextRegex(editingContent.trim(), placement, false);
        if (originalMessage?.mediaType === "audio") {
            // 语音条的显示文字和 AI 上下文都读 mediaData.label，改 content 不生效；
            // synthesizedFromText 保留旧值，AI 语音会因文字不一致自动重新合成
            const nextMediaData = { ...originalMessage.mediaData, label: nextContent };
            updateMessageMediaData(editingMessageId, nextMediaData);
            setMessages(prev => prev.map(m => m.id === editingMessageId ? { ...m, mediaData: nextMediaData } : m));
        } else {
            editChatMessage(editingMessageId, nextContent);
            setMessages(prev => prev.map(m => m.id === editingMessageId ? { ...m, content: nextContent } : m));
        }
        setEditingMessageId(null);
        setEditingContent("");
        const ta = document.querySelector<HTMLTextAreaElement>(".chat-input-textarea");
        if (ta) ta.style.height = "auto";
    };

    const normalizeEditedAssistantParts = (
        parts: ReturnType<typeof parseAIResponse>["parts"],
        senderNameOverride?: string,
        options?: { omitHandledFinancialActions?: boolean },
    ) => {
        return parts.flatMap(part => {
            if (part.mediaType === "music") {
                const title = part.mediaData?.musicTitle || part.mediaData?.label || "未知歌曲";
                const artist = part.mediaData?.musicArtist ? `-${part.mediaData.musicArtist}` : "";
                return [{ content: `[音乐:${title}${artist}]` }];
            }
            if (part.mediaType === "voice_call") {
                return [{ content: "[我发起了语音通话]" }];
            }
            if (part.mediaType === "video_call") {
                return [{ content: "[我发起了视频通话]" }];
            }
            if (
                options?.omitHandledFinancialActions &&
                (
                    part.mediaType === "accept_red_packet" ||
                    part.mediaType === "decline_red_packet" ||
                    part.mediaType === "accept_transfer" ||
                    part.mediaType === "decline_transfer" ||
                    part.mediaType === "accept_payment_request" ||
                    part.mediaType === "decline_payment_request"
                )
            ) {
                return [];
            }
            if (part.mediaType === "accept_red_packet") {
                return [{ content: "[领取红包]" }];
            }
            if (part.mediaType === "decline_red_packet") {
                return [{ content: "[拒收红包]" }];
            }
            if (part.mediaType === "accept_transfer") {
                return [{ content: "[领取转账]" }];
            }
            if (part.mediaType === "decline_transfer") {
                return [{ content: "[拒收转账]" }];
            }
            if (part.mediaType === "accept_payment_request") {
                return [{ content: "[接受代付]" }];
            }
            if (part.mediaType === "decline_payment_request") {
                return [{ content: "[拒绝代付]" }];
            }
            if (part.mediaType === "poke") {
                const sender = (part.mediaData?.pokeSender === "我" ? senderNameOverride : part.mediaData?.pokeSender)
                    || senderNameOverride
                    || (character?.name || "对方");
                const target = part.mediaData?.pokeTarget || (userIdentity?.name || "你");
                return [{
                    content: `${sender} 拍了拍 ${target}`,
                    mediaType: "poke" as const,
                    mediaData: { pokeSender: sender, pokeTarget: target },
                }];
            }
            return [part];
        }).filter(part => part.mediaType || part.content.trim());
    };

    const handleEditResponseStart = (msg: ChatMessage) => {
        if (session.isGroup && msg.responseRoundId && msg.editableResponseText) {
            setEditingMessageId(null);
            setEditingContent("");
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(msg.responseRoundId);
            setEditingResponseContent(msg.editableResponseText);
            setActiveMessageId(null);
            return;
        }
        if (!msg.responseBatchId || !msg.rawResponseText) {
            handleEditMessageStart(msg);
            return;
        }
        setEditingMessageId(null);
        setEditingContent("");
        setEditingResponseBatchId(msg.responseBatchId);
        setEditingResponseRoundId(null);
        setEditingResponseContent(msg.rawResponseText);
        setActiveMessageId(null);
    };

    const handleEditResponseSave = () => {
        if (!editingResponseContent.trim()) {
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            return;
        }

        const editedResponseContent = applyEditTextRegex(editingResponseContent.trim(), 2, false);

        if (session.isGroup && editingResponseRoundId) {
            const storedMessages = loadChatMessages(session.id);
            const roundMessages = storedMessages.filter(msg => msg.responseRoundId === editingResponseRoundId);
            if (roundMessages.length === 0) {
                showChatToast("没有找到这轮群聊回复");
                setEditingResponseRoundId(null);
                setEditingResponseContent("");
                return;
            }

            const firstRoundIndex = storedMessages.findIndex(msg => msg.id === roundMessages[0].id);
            const stateCutoff = storedMessages[firstRoundIndex];

            const nameToId = new Map<string, string>();
            groupCharacters.forEach((groupCharacter) => {
                nameToId.set(groupCharacter.name, groupCharacter.id);
            });
            if (!hasKnownGroupSenderPrefix(editedResponseContent)) {
                showChatToast("群聊编辑内容需要保留 [角色名]: 前缀");
                return;
            }
            const segments = parseGroupChatResponse(editedResponseContent, nameToId);
            if (segments.length === 0) {
                showChatToast("没有识别到可编辑的群聊成员前缀");
                return;
            }

            const replacementMessages: Array<{
                content: string;
                mediaType?: ChatMessage["mediaType"];
                mediaData?: ChatMessage["mediaData"];
                rawResponseText?: string;
                responseBatchId?: string;
                statusPanel?: string;
                statusRegionMode?: "custom";
                innerMonologue?: string;
                stateValues?: StateValue[];
                freshStateValues?: StateValue[];
                senderCharacterId?: string;
                senderName?: string;
            }> = [];

            const currentStateByCharacter = new Map<string, StateValue[]>();
            const getCurrentStateForCharacter = (characterId: string): StateValue[] => {
                const cached = currentStateByCharacter.get(characterId);
                if (cached) return cached;
                const latest = getLatestCharacterStateValues(characterId, stateCutoff ? { before: stateCutoff } : undefined);
                currentStateByCharacter.set(characterId, latest);
                return latest;
            };
            for (const segment of segments) {
                const responseBatchId = createResponseBatchId();
                const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(segment.responseText, getCurrentStateForCharacter(segment.characterId));
                const parts = stripInvalidStickerParts(rawParts, segment.characterId);
                const normalizedParts = normalizeEditedAssistantParts(parts, segment.characterName, {
                    omitHandledFinancialActions: true,
                });
                let attachedState = false;
                for (const part of normalizedParts) {
                    if (!part.content.trim() && !part.mediaType && (!(statusPanel || innerMonologue) || attachedState)) continue;
                    // 面板只挂到能显示它的正常气泡上（拍一拍/通话留痕是系统小字）
                    const attachHere = !attachedState && canCarryFoldedPanel(part);
                    replacementMessages.push({
                        content: part.content,
                        mediaType: part.mediaType,
                        mediaData: part.mediaData,
                        rawResponseText: segment.responseText,
                        responseBatchId,
                        statusPanel: attachHere && statusPanel ? statusPanel : undefined,
                        statusRegionMode: customStatusActive && attachHere && statusPanel ? "custom" as const : undefined,
                        innerMonologue: attachHere && innerMonologue ? innerMonologue : undefined,
                        stateValues: attachHere && stateValues.length > 0 ? stateValues : undefined,
                        freshStateValues: attachHere ? freshStateValues : undefined,
                        senderCharacterId: segment.characterId,
                        senderName: segment.characterName,
                    });
                    if (attachHere) attachedState = true;
                }
                if (!attachedState && (statusPanel || innerMonologue || stateValues.length > 0)) {
                    replacementMessages.push({
                        content: "",
                        rawResponseText: segment.responseText,
                        responseBatchId,
                        statusPanel,
                        statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                        innerMonologue,
                        stateValues: stateValues.length > 0 ? stateValues : undefined,
                        freshStateValues,
                        senderCharacterId: segment.characterId,
                        senderName: segment.characterName,
                    });
                    attachedState = true;
                }
                const toolCallContent = extractTextToolDirectiveText(segment.responseText);
                if (toolCallContent) {
                    replacementMessages.push({
                        content: toolCallContent,
                        mediaType: "tool_call",
                        responseBatchId,
                        senderCharacterId: segment.characterId,
                        senderName: segment.characterName,
                    });
                }
                if (stateValues.length > 0) {
                    currentStateByCharacter.set(segment.characterId, stateValues);
                }
            }

            if (replacementMessages.length === 0) {
                showChatToast("编辑后的群聊回复没有可显示内容");
                return;
            }

            replaceGroupResponseRound(
                session.id,
                editingResponseRoundId,
                editedResponseContent,
                replacementMessages,
            );
            syncMessagesFromStorage();
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            setActiveMessageId(null);
            return;
        }

        if (!editingResponseBatchId) {
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            return;
        }

        const storedMessages = loadChatMessages(session.id);
        const batchMessages = storedMessages.filter(msg => msg.responseBatchId === editingResponseBatchId);
        if (batchMessages.length === 0) {
            showChatToast("没有找到这次回复的原始内容");
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            return;
        }

        const firstBatchIndex = storedMessages.findIndex(msg => msg.id === batchMessages[0].id);
        const stateCutoff = storedMessages[firstBatchIndex];
        const previousState = session.isGroup
            ? getLatestStateValues(session.id)
            : getLatestCharacterStateValues(session.contactId, stateCutoff ? { before: stateCutoff } : undefined);

        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(editedResponseContent, previousState);
        const parts = stripInvalidStickerParts(rawParts);
        const normalizedParts = normalizeEditedAssistantParts(parts);
        if (normalizedParts.length === 0 && (statusPanel || innerMonologue)) {
            normalizedParts.push({ content: "" });
        }
        if (normalizedParts.length === 0) {
            showChatToast("编辑后的回复没有可显示内容");
            return;
        }
        // 面板挂到第一条能显示它的消息上（编辑后第一条可能是拍一拍或通话留痕，
        // 那类系统小字不显示面板）；全是系统样式时补空消息驮面板
        let metaPartIndex = normalizedParts.findIndex(canCarryFoldedPanel);
        if (metaPartIndex === -1) {
            if (statusPanel || innerMonologue || stateValues.length > 0) {
                normalizedParts.push({ content: "" });
                metaPartIndex = normalizedParts.length - 1;
            } else {
                metaPartIndex = 0;
            }
        }

        // 编辑只改文字，不改这批消息生成时所处的状态栏模式——沿用原戳，
        // 否则编辑一次就退回原生渲染，而且切回原生后再编辑又会反向串档。
        const originalStatusRegionMode = batchMessages.find(m => m.statusRegionMode === "custom")?.statusRegionMode;

        replaceResponseBatchWithParts(
            session.id,
            editingResponseBatchId,
            editedResponseContent,
            normalizedParts,
            {
                statusPanel,
                statusRegionMode: originalStatusRegionMode,
                innerMonologue,
                stateValues: stateValues.length > 0 ? stateValues : undefined,
                freshStateValues,
                metaPartIndex,
                toolCallContent: extractTextToolDirectiveText(editedResponseContent),
            },
        );
        syncMessagesFromStorage();
        setEditingResponseBatchId(null);
        setEditingResponseRoundId(null);
        setEditingResponseContent("");
        setActiveMessageId(null);
    };

    const handleMessagePointerDown = (e: React.PointerEvent, msgId: string) => {
        if (isMultiSelectMode) return;
        // Prevent right click from triggering the timer, as it has its own context menu handler
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        // Prevent text selection on long press
        e.preventDefault();

        const anchor = { x: e.clientX, y: e.clientY };
        startPosRef.current = anchor;
        longPressTriggeredRef.current = false;

        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            longPressTriggeredRef.current = true;
            openMessageContextMenu(msgId, anchor);
            longPressTimerRef.current = null;
        }, 500); // 500ms long press
    };

    const handleMessagePointerUp = (e: React.PointerEvent) => {
        startPosRef.current = null;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
        // If a long press just triggered, stop the event from becoming a click
        if (longPressTriggeredRef.current) {
            e.stopPropagation();
            e.preventDefault();
            longPressTriggeredRef.current = false;
        }
    };

    const handleMessagePointerCancel = () => {
        startPosRef.current = null;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    const deleteWeixinCloudBeforeLocal = async (
        targetMessages: ChatMessage[],
        applyLocalDelete: () => void,
        successText?: string,
    ) => {
        if (cloudDeletePending) {
            showChatToast("正在删除云端记录，请稍候");
            return;
        }
        const cloudTargetCount = getWeixinCloudDeleteTargetCount(targetMessages);
        if (cloudTargetCount <= 0) {
            applyLocalDelete();
            if (successText) showChatToast(successText);
            return;
        }

        setCloudDeletePending({ count: cloudTargetCount });
        try {
            const deletedCount = await withTimeout(
                deleteWeixinCloudMessagesFromCloud(targetMessages),
                WEIXIN_CLOUD_DELETE_TIMEOUT_MS,
                "云端删除超时，请检查网络后重试。",
            );
            if (deletedCount < cloudTargetCount) {
                throw new Error("云端记录没有完全删除，请检查同步设置后重试。");
            }
            applyLocalDelete();
            if (successText) showChatToast(successText);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            showChatToast(`云端删除失败：${message}`, 3500);
        } finally {
            setCloudDeletePending(null);
        }
    };

    const handleDeleteMessage = (msgId: string) => {
        if (isTransientMessage(msgId)) {
            removeTransientMessage(msgId);
            setActiveMessageId(null);
            return;
        }
        setActiveMessageId(null);
        const targetMsg = loadChatMessages(session.id).find(m => m.id === msgId);
        if (!targetMsg) return;
        void deleteWeixinCloudBeforeLocal([targetMsg], () => {
            deleteChatMessage(msgId);
            syncMessagesFromStorage();
        });
    };

    const handleDeleteMessagesFrom = (msgId: string) => {
        if (isTransientMessage(msgId)) {
            setTransientMessages(prev => {
                const idx = prev.findIndex(m => m.id === msgId);
                return idx >= 0 ? prev.slice(0, idx) : prev;
            });
            setActiveMessageId(null);
            return;
        }
        setActiveMessageId(null);
        const storedMessages = loadChatMessages(session.id);
        const targetMsg = storedMessages.find(m => m.id === msgId);
        if (!targetMsg) return;
        const targetMessages = storedMessages.filter(m => (
            m.sessionId === session.id && compareChatMessages(m, targetMsg) >= 0
        ));
        void deleteWeixinCloudBeforeLocal(targetMessages, () => {
            deleteChatMessagesFrom(msgId);
            syncMessagesFromStorage();
        });
    };

    const renderOfflineContextMenu = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]) => {
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex flex-col items-center gap-[6px] py-[4px] px-0"
                data-role={role}
            >
                <div className="flex">
                    <button onClick={() => { copyTextToClipboard(getOfflineCopyText(turn, role)); setActiveOfflineTarget(null); }} className="ctx-menu-btn">复制</button>
                    <button onClick={() => handleOfflineEditStart(turn, role)} className="ctx-menu-btn">编辑</button>
                    <button onClick={() => void handleOfflineRetryFrom(turn.id)} className="ctx-menu-btn ctx-menu-btn-danger">重试以下</button>
                </div>
                <div className="flex">
                    <button onClick={() => handleOfflineDeleteTurn(turn.id)} className="ctx-menu-btn ctx-menu-btn-danger">删除</button>
                    <button onClick={() => handleOfflineDeleteTurnsFrom(turn.id)} className="ctx-menu-btn ctx-menu-btn-danger">删除以下</button>
                </div>
                <div className="flex">
                    <button
                        className="ctx-menu-btn ctx-menu-btn-frame"
                        onClick={() => { setActiveOfflineTarget(null); void handleCaptureOfflineFrame(turn.id, frameShotMode); }}
                    >定格这一帧</button>
                </div>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const getStoredActionMessageId = (msg: ChatMessage | RenderChatMessage): string => {
        return "displaySourceId" in msg && msg.displaySourceId ? msg.displaySourceId : msg.id;
    };

    /** Reusable context menu for user/assistant bubbles */
    const renderBubbleContextMenu = (m: ChatMessage, options?: { allowMultiSelect?: boolean }) => {
        const storedMessageId = getStoredActionMessageId(m);
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex flex-col items-center gap-[6px] py-[4px] px-0"
                data-role={m.role}>
                <div className="flex">
                    <button onClick={() => {
                        const text = m.content;
                        const fallbackCopy = () => {
                            const ta = document.createElement("textarea");
                            ta.value = text;
                            ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
                            document.body.appendChild(ta);
                            ta.focus();
                            ta.select();
                            try { document.execCommand("copy"); } catch {}
                            document.body.removeChild(ta);
                        };
                        if (navigator.clipboard?.writeText) {
                            navigator.clipboard.writeText(text).catch(fallbackCopy);
                        } else {
                            fallbackCopy();
                        }
                        setActiveMessageId(null);
                    }} className="ctx-menu-btn">复制</button>
                    <button onClick={() => (m.role === "assistant" ? handleEditResponseStart(m) : handleEditMessageStart(m))} className="ctx-menu-btn">
                        {m.role === "assistant" && (m.rawResponseText || m.editableResponseText) ? "编辑回复" : "编辑"}
                    </button>
                    {m.mediaType === "audio" && m.mediaData?.label && (
                        <button onClick={() => { setVoiceTextIds(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; }); setActiveMessageId(null); }} className="ctx-menu-btn">转文字</button>
                    )}
                    {m.role === "user" && (
                        <button onClick={() => handleRetractMessage(storedMessageId)} className="ctx-menu-btn">撤回消息</button>
                    )}
                    {m.role === "assistant" && (
                        <button onClick={() => handleRetry(storedMessageId)} className="ctx-menu-btn ctx-menu-btn-danger">重试以下</button>
                    )}
                </div>
                <div className="flex">
                    <button onClick={() => { setQuotingMessage(m); setActiveMessageId(null); }} className="ctx-menu-btn">引用</button>
                    {options?.allowMultiSelect !== false && (
                        <button onClick={() => startMultiSelectFromMessage(m)} className="ctx-menu-btn">多选</button>
                    )}
                    <button onClick={() => handleDeleteMessage(storedMessageId)} className="ctx-menu-btn ctx-menu-btn-danger">删除</button>
                    <button onClick={() => handleDeleteMessagesFrom(storedMessageId)} className="ctx-menu-btn ctx-menu-btn-danger">删除以下</button>
                </div>
                {(() => {
                    // 聊天插件注册的消息操作菜单项
                    const pluginActions = getChatPluginRuntime().getMessageActions(m);
                    if (pluginActions.length === 0) return null;
                    return (
                        <div className="flex">
                            {pluginActions.map(action => (
                                <button
                                    key={`${action.pluginId}:${action.id}`}
                                    className="ctx-menu-btn"
                                    onClick={() => {
                                        getChatPluginRuntime().runMessageAction(action, m);
                                        setActiveMessageId(null);
                                    }}
                                >{action.label}</button>
                            ))}
                        </div>
                    );
                })()}
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const renderDeleteOnlyContextMenu = (onDelete: () => void, onMultiSelect?: () => void) => {
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
            >
                {onMultiSelect && (
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            onMultiSelect();
                        }}
                        className="ctx-menu-btn"
                    >多选</button>
                )}
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onDelete();
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn ctx-menu-btn-danger"
                >删除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const renderSystemContextMenu = (msg: ChatMessage) => {
        const storedMessageId = getStoredActionMessageId(msg);
        if (isSystemInstructionMessage(msg)) {
            const instructionMenu = (
                <div
                    onPointerDown={e => e.stopPropagation()}
                    ref={positionFloatingContextMenu}
                    style={getContextMenuInitialStyle()}
                    className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
                >
                    <button
                        onClick={() => {
                            copyTextToClipboard(msg.content);
                            closeContextMenu();
                        }}
                        className="ctx-menu-btn"
                    >复制</button>
                    <button
                        onClick={() => {
                            handleEditMessageStart(msg);
                        }}
                        className="ctx-menu-btn"
                    >编辑</button>
                    <button
                        onClick={() => {
                            handleDeleteMessage(storedMessageId);
                            closeContextMenu();
                        }}
                        className="ctx-menu-btn ctx-menu-btn-danger"
                    >删除</button>
                    <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
                </div>
            );
            return wrapperRef.current ? createPortal(instructionMenu, wrapperRef.current) : instructionMenu;
        }

        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
            >
                <button
                    onClick={() => {
                        const text = msg.mediaType === "memory_write_request"
                            ? (msg.mediaData?.memoryContent || msg.content)
                            : msg.content;
                        copyTextToClipboard(text);
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn"
                >复制</button>
                {(msg.rawResponseText || msg.responseBatchId || msg.editableResponseText) && (
                    <button
                        onClick={() => {
                            handleEditResponseStart(msg);
                        }}
                        className="ctx-menu-btn"
                    >编辑</button>
                )}
                <button
                    onClick={() => {
                        startMultiSelectFromMessage(msg);
                    }}
                    className="ctx-menu-btn"
                >多选</button>
                <button
                    onClick={() => {
                        handleDeleteMessage(storedMessageId);
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn ctx-menu-btn-danger"
                >删除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    // ── Voice call message grouping ──────────────────
    // Deduplicate messages (staggered timeouts + concurrent reloads can cause duplicates)
    const dedupedMessages = useMemo(() => {
        const seen = new Set<string>();
        return displayMessages.filter(m => {
            if (isReadingDiscussMessage(m)) return false;
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages]);

    const projectedMessages = useMemo<RenderChatMessage[]>(() => {
        const batches = new Map<string, ChatMessage[]>();
        for (const msg of dedupedMessages) {
            if (msg.role !== "assistant" || !msg.responseBatchId || !msg.rawResponseText?.trim()) continue;
            const key = `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}`;
            const batch = batches.get(key) || [];
            batch.push(msg);
            batches.set(key, batch);
        }

        const projected: RenderChatMessage[] = [];
        const consumedBatchKeys = new Set<string>();
        for (const msg of dedupedMessages) {
            const batchKey = msg.role === "assistant" && msg.responseBatchId && msg.rawResponseText?.trim()
                ? `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}`
                : "";
            if (!batchKey) {
                projected.push(msg);
                continue;
            }
            if (consumedBatchKeys.has(batchKey)) continue;
            consumedBatchKeys.add(batchKey);

            const batch = batches.get(batchKey) || [msg];
            const raw = batch[0]?.rawResponseText?.trim();
            if (!raw) {
                projected.push(...batch);
                continue;
            }
            const displayRaw = renderDisplayText(raw, 2, false);
            if (displayRaw === raw) {
                projected.push(...batch);
                continue;
            }
            const parsed = parseAIResponse(displayRaw, []);
            const parts = normalizeDisplayParts(parsed.parts);
            // 面板投影到第一条能显示它的消息上（拍一拍/通话留痕是系统小字，没有面板入口）
            const displayMetaIdx = parts.findIndex(canCarryFoldedPanel);
            const storedMeta = batch.find(m => m.statusPanel || m.innerMonologue || m.reasoningText || (m.stateValues && m.stateValues.length > 0));
            let metaProjected = false;
            parts.forEach((part, index) => {
                const base = batch[Math.min(index, batch.length - 1)] || batch[0];
                if (!base) return;
                const sourceId = base.id;
                const id = index < batch.length ? sourceId : `${batch[0].id}__display_${index}`;
                const isMetaSlot = index === displayMetaIdx;
                const statusPanelHere = isMetaSlot ? (parsed.statusPanel || storedMeta?.statusPanel) : undefined;
                // 面板从 storedMeta 挪到了别的槽位，戳要跟着面板走：光靠 ...base 展开会取到
                // 槽位那条消息的戳（多半是空的），投影后状态栏就退回原生渲染了。
                const statusRegionModeHere = isMetaSlot && statusPanelHere
                    ? (storedMeta?.statusRegionMode ?? base.statusRegionMode)
                    : undefined;
                const innerMonologueHere = isMetaSlot ? (parsed.innerMonologue || storedMeta?.innerMonologue) : undefined;
                const reasoningTextHere = isMetaSlot ? storedMeta?.reasoningText : undefined;
                const stateValuesHere = isMetaSlot ? storedMeta?.stateValues : undefined;
                const freshStateValuesHere = isMetaSlot ? storedMeta?.freshStateValues : undefined;
                if (isMetaSlot && (statusPanelHere || innerMonologueHere || reasoningTextHere || (stateValuesHere && stateValuesHere.length > 0))) {
                    metaProjected = true;
                }
                // 语音条的 mediaData 里存着播放必需的状态（synthesizedFromText/voiceDuration），
                // 直接用重解析结果整体替换会把它们丢掉，导致气泡永远判定"待重合成"而点不响。
                // 双方都是语音条时按存储值打底、重解析字段覆盖。
                const mediaData = part.mediaType === "audio" && base.mediaType === "audio" && base.mediaData
                    ? { ...base.mediaData, ...part.mediaData }
                    : part.mediaData;
                projected.push({
                    ...base,
                    id,
                    content: part.content,
                    mediaType: part.mediaType,
                    mediaData,
                    statusPanel: statusPanelHere,
                    statusRegionMode: statusRegionModeHere,
                    innerMonologue: innerMonologueHere,
                    reasoningText: reasoningTextHere,
                    stateValues: stateValuesHere,
                    freshStateValues: freshStateValuesHere,
                    displayProjected: true,
                    displaySourceId: sourceId,
                });
            });
            // 投影后没有任何消息驮面板（比如整段只剩拍一拍/通话留痕）→ 补一条空投影消息
            if (!metaProjected && storedMeta) {
                projected.push({
                    ...storedMeta,
                    id: `${batch[0].id}__display_meta`,
                    content: "",
                    mediaType: undefined,
                    mediaData: undefined,
                    displayProjected: true,
                    displaySourceId: storedMeta.id,
                });
            }
        }
        return projected;
    }, [dedupedMessages, normalizeDisplayParts, renderDisplayText]);

    // Build a map: startMsgId → { startIdx, endIdx, duration }
    // and a set of all message indices that belong to a voice call group
    const voiceCallGroups = useMemo(() => {
        const groups: { startId: string; startIdx: number; endIdx: number; duration: string; callType: "voice" | "video" }[] = [];
        const memberSet = new Set<number>();

        let i = 0;
        while (i < projectedMessages.length) {
            const msg = projectedMessages[i];
            if (uiRole(msg) !== "system") { i++; continue; }
            // Detect call START precisely: "发起了语音通话" / "发起了视频通话"
            const isVoiceStart = msg.content.includes("发起了语音通话");
            const isVideoStart = msg.content.includes("发起了视频通话");
            if (isVoiceStart || isVideoStart) {
                const callType = isVideoStart ? "video" : "voice";
                const kw = isVideoStart ? "视频通话" : "语音通话";
                let endIdx = -1;
                let duration = "";
                for (let j = i + 1; j < projectedMessages.length; j++) {
                    if (uiRole(projectedMessages[j]) !== "system") continue;
                    const c = projectedMessages[j].content;
                    // Another call start → separate call, stop
                    if (c.includes("发起了语音通话") || c.includes("发起了视频通话")) break;
                    // Call end: 挂断/拒绝/取消（兼容"群语音通话"/"群视频通话"）
                    if (c.includes(`挂断了${kw}`) || c.includes(`挂断了群${kw}`) || c.includes(`拒绝了${kw}`) || c.includes(`拒绝了群${kw}`) || c.includes(`取消了${kw}`) || c.includes(`取消了群${kw}`)) {
                        endIdx = j;
                        const match = c.match(/时长\s*(\d+:\d+)/);
                        duration = match ? match[1] : "";
                        break;
                    }
                }
                if (endIdx > i) {
                    groups.push({ startId: msg.id, startIdx: i, endIdx, duration, callType });
                    for (let k = i; k <= endIdx; k++) memberSet.add(k);
                    i = endIdx + 1;
                    continue;
                }
            }
            i++;
        }
        return { groups, memberSet };
    }, [projectedMessages]);

    const getSelectableStoredMessageId = useCallback((msg: RenderChatMessage): string | null => {
        const id = msg.displaySourceId || msg.id;
        if (!id || id.startsWith("vc-") || isTransientMessage(id)) return null;
        return id;
    }, []);

    const visibleSelectableMessageIds = useMemo(() => {
        const ids: string[] = [];
        const seen = new Set<string>();
        projectedMessages.forEach((msg, idx) => {
            if (voiceCallGroups.memberSet.has(idx)) return;
            const storedId = getSelectableStoredMessageId(msg);
            if (!storedId || seen.has(storedId)) return;
            const displayContent = getMessageDisplayContent(msg);
            if (isHiddenChatFlowMessage(msg, displayContent)) return;
            seen.add(storedId);
            ids.push(storedId);
        });
        return ids;
    }, [getMessageDisplayContent, getSelectableStoredMessageId, projectedMessages, voiceCallGroups.memberSet]);

    const multiDeleteTargetIds = useMemo(() => {
        if (selectedMessageIds.size === 0) return [];
        const storedMessages = loadChatMessages(session.id);
        const storedIndexById = new Map(storedMessages.map((msg, index) => [msg.id, index]));
        const targets = new Set<string>();

        selectedMessageIds.forEach(id => {
            if (storedIndexById.has(id)) targets.add(id);
        });

        for (let i = 0; i < visibleSelectableMessageIds.length - 1; i += 1) {
            const leftId = visibleSelectableMessageIds[i];
            const rightId = visibleSelectableMessageIds[i + 1];
            if (!selectedMessageIds.has(leftId) || !selectedMessageIds.has(rightId)) continue;

            const leftIndex = storedIndexById.get(leftId);
            const rightIndex = storedIndexById.get(rightId);
            if (leftIndex === undefined || rightIndex === undefined || rightIndex <= leftIndex) continue;

            for (let storedIndex = leftIndex + 1; storedIndex < rightIndex; storedIndex += 1) {
                targets.add(storedMessages[storedIndex].id);
            }
        }

        return [...targets];
    }, [selectedMessageIds, session.id, visibleSelectableMessageIds]);

    const cancelMultiSelect = useCallback(() => {
        setIsMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setShowConfirmMultiDelete(false);
    }, []);

    const toggleMultiSelectedMessage = useCallback((messageId: string) => {
        setSelectedMessageIds(prev => {
            const next = new Set(prev);
            if (next.has(messageId)) next.delete(messageId);
            else next.add(messageId);
            return next;
        });
    }, []);

    const startMultiSelectFromMessage = useCallback((msg: RenderChatMessage) => {
        const storedId = getSelectableStoredMessageId(msg);
        if (!storedId) return;
        closeContextMenu();
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setShowPlusMenu(false);
        setIsMultiSelectMode(true);
        setSelectedMessageIds(new Set([storedId]));
    }, [getSelectableStoredMessageId]);

    const confirmMultiDelete = useCallback(() => {
        if (multiDeleteTargetIds.length === 0) {
            showChatToast("请选择要删除的消息");
            return;
        }
        setShowConfirmMultiDelete(true);
    }, [multiDeleteTargetIds.length]);

    const handleMultiDeleteConfirmed = () => {
        const targetIds = new Set(multiDeleteTargetIds);
        const targetMessages = loadChatMessages(session.id).filter(msg => targetIds.has(msg.id));
        setShowConfirmMultiDelete(false);
        void deleteWeixinCloudBeforeLocal(targetMessages, () => {
            const deletedCount = deleteChatMessagesByIds(session.id, multiDeleteTargetIds);
            syncMessagesFromStorage();
            cancelMultiSelect();
            if (deletedCount > 0) showChatToast(`已删除 ${deletedCount} 条历史`);
        });
    };

    /* Settings panel is rendered as an overlay (not early return) to preserve chat scroll position */

    const jumpToStoredMessage = useCallback((messageId: string) => {
        const allMsgs = loadChatMessages(session.id);
        const targetIndex = allMsgs.findIndex(msg => msg.id === messageId);
        if (targetIndex < 0) return;

        let nextCount = Math.min(INITIAL_LOAD, allMsgs.length);
        while (allMsgs.length - nextCount > targetIndex) {
            nextCount = Math.min(allMsgs.length, nextCount + LOAD_MORE_COUNT);
        }
        const computedStartIndex = Math.max(0, allMsgs.length - nextCount);
        const currentFirstVisibleId = visibleMessagesRef.current.find(msg => !isTransientMessage(msg))?.id;
        const currentStartIndex = currentFirstVisibleId
            ? allMsgs.findIndex(msg => msg.id === currentFirstVisibleId)
            : -1;
        const startIndex = currentStartIndex >= 0
            ? Math.min(computedStartIndex, currentStartIndex)
            : computedStartIndex;
        const nextMessages = allMsgs.slice(startIndex);
        const targetMsg = allMsgs[targetIndex];
        const batchKey = targetMsg?.role === "assistant" && targetMsg.responseBatchId && targetMsg.rawResponseText?.trim()
            ? `${targetMsg.responseRoundId || ""}\x1f${targetMsg.responseBatchId}\x1f${targetMsg.rawResponseText}`
            : "";
        const fallbackMessageId = batchKey
            ? nextMessages.find(msg => (
                msg.role === "assistant" &&
                msg.responseBatchId &&
                msg.rawResponseText?.trim() &&
                `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}` === batchKey
            ))?.id
            : undefined;

        stopLoadMoreAnchorTracking();
        loadMoreScrollRestoreRef.current = null;
        loadingMoreRef.current = false;
        initialScrollVersionRef.current += 1;
        needsInitialScrollRef.current = false;
        pendingSearchJumpRef.current = {
            messageId,
            ...(fallbackMessageId && fallbackMessageId !== messageId ? { fallbackMessageId } : {}),
        };

        const nextHasMore = startIndex > 0;
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [session.id, stopLoadMoreAnchorTracking]);

    // Shared handler: reload messages + re-trigger scroll-to-bottom after call ends
    const returnFromCall = (hide: () => void) => {
        hide();
        needsInitialScrollRef.current = true;
        prevMsgCountRef.current = 0;
        syncMessagesFromStorage();
        triggerReply();
    };

    const editingMessage = editingMessageId ? messages.find(m => m.id === editingMessageId) : null;
    const editingSystemInstruction = editingMessage ? isSystemInstructionMessage(editingMessage) : false;

    if (showVoiceCall) {
        if (session.isGroup && groupCharacters.length > 0) {
            return (
                <GroupCallScreen
                    type="voice"
                    session={session}
                    characters={groupCharacters}
                    initiator={callInitiator}
                    initiatorName={callInitiatorName}
                    onEnd={() => returnFromCall(() => setShowVoiceCall(false))}
                />
            );
        }
        if (character) {
            return (
                <VoiceCallScreen
                    session={session}
                    character={character}
                    initiator={callInitiator}
                    onEnd={() => returnFromCall(() => setShowVoiceCall(false))}
                />
            );
        }
    }

    if (showVideoCall) {
        if (session.isGroup && groupCharacters.length > 0) {
            return (
                <GroupCallScreen
                    type="video"
                    session={session}
                    characters={groupCharacters}
                    initiator={callInitiator}
                    initiatorName={callInitiatorName}
                    onEnd={() => returnFromCall(() => setShowVideoCall(false))}
                />
            );
        }
        if (character) {
            return (
                <VideoCallScreen
                    session={session}
                    character={character}
                    initiator={callInitiator}
                    onEnd={() => returnFromCall(() => setShowVideoCall(false))}
                />
            );
        }
    }

    const bgOpacity = typeof session.backgroundOpacity === "number" ? session.backgroundOpacity : 1;
    const bgMaskAlpha = Math.min(0.95, Math.max(0, 1 - bgOpacity)).toFixed(3);
    const chatRoomBackgroundStyle = bgImageResolved ? {
        backgroundColor: "#fff",
        backgroundImage: `linear-gradient(rgba(255, 255, 255, ${bgMaskAlpha}), rgba(255, 255, 255, ${bgMaskAlpha})), url(${bgImageResolved})`,
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundRepeat: "no-repeat",
    } : undefined;

    return (
        <div ref={wrapperRef} className={`session-${session.id} chat-room-wrapper page-shell inset-0 flex flex-col z-20`} style={chatRoomBackgroundStyle} {...(bgLoading ? { "data-loading": "" } : {})} {...(bgImageResolved ? { "data-has-bg-image": "" } : {})} {...(showSettings ? { "data-settings-open": "" } : {})}>
            {/* Custom CSS Injection for this session — scoped to prevent leaking */}
            {liveCSS && (
                <SessionCustomCSS css={liveCSS} scope={`.session-${session.id}`} />
            )}

            {/* 全屏特效层（表情雨/礼花），不拦截任何触摸操作 */}
            <ChatScreenEffectOverlay active={activeScreenEffect} onDone={() => setActiveScreenEffect(null)} />
            {/* Header */}
            <header className="page-header chat-room-main-pane" data-ui="header">
                <div className="page-header-safe-area" />
                <div className="page-header-content">
                    <button className="page-back-btn" type="button" onClick={onBack} aria-label="返回">
                        <ChevronLeft size={24} strokeWidth={1.5} />
                    </button>
                    <span className="page-title" style={{ position: 'relative' }}>
                        {offlineMode ? "线下 · " : ""}
                        {session.isGroup
                            ? `${session.groupName || "群聊"}(${(session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1)})`
                            : (session.alias || character?.name || `User_${session.contactId.slice(-4)}`)}
                        {/* 角色此刻的状态（持续情绪+精力）：名字下方的小标注 */}
                        {!session.isGroup && emotionChip && (
                            <span className="ml-1.5 align-middle ts-10 opacity-60" title="角色此刻的状态（随时间自然变化）">
                                {emotionChip}
                            </span>
                        )}
                        {lifelikeWaiting && (
                            <span
                                className="chat-typing-indicator"
                                style={{ cursor: "pointer", userSelect: "none" }}
                                onClick={() => {
                                    if (lifelikeSkipRef.current) {
                                        lifelikeSkipRef.current();
                                    }
                                }}
                            >
                                对方在思考… <span style={{ textDecoration: "underline" }}>催促</span>
                            </span>
                        )}
                        {!lifelikeWaiting && (isGenerating || isOfflineGenerating) && (
                            <span className="chat-typing-indicator">
                                {offlineMode ? "线下生成中" : "对方正在输入"}<span className="chat-typing-dots"><i/><i/><i/></span>
                            </span>
                        )}
                    </span>
                    <span className="page-header-right">
                        <button className="page-back-btn" type="button" onClick={() => setShowSettings(true)} aria-label="更多">
                            <MoreHorizontal size={22} strokeWidth={1.5} />
                        </button>
                    </span>
                </div>
            </header>
            <ChatPluginSlot
                name="chat.header"
                slotProps={{ sessionId: session.id, isGroup: !!session.isGroup }}
                className="chat-plugin-header chat-room-main-pane"
            />

            {session.isGroup ? (
                <div className={`chat-group-info${groupInfoOpen ? " open" : ""}`}>
                    <button
                        type="button"
                        className="chat-group-info-toggle"
                        onClick={() => setGroupInfoOpen((o) => !o)}
                        aria-expanded={groupInfoOpen}
                    >
                        <span className="chat-group-info-toggle-title">📋 群信息</span>
                        {(() => {
                            const pending = (session.groupTodos || []).filter((t) => !t.done).length;
                            if (!groupInfoOpen && (session.groupAnnouncement || pending > 0)) {
                                return <span className="chat-group-info-badge">{pending > 0 ? `${pending} 项待办` : "有公告"}</span>;
                            }
                            return null;
                        })()}
                        <span className="chat-group-info-toggle-arrow">{groupInfoOpen ? "▾" : "▸"}</span>
                    </button>
                    {groupInfoOpen ? (
                        <div className="chat-group-info-body">
                            <div className="chat-group-info-row">
                                <span className="chat-group-info-tag announce">公告</span>
                                <span className="chat-group-info-text">
                                    {session.groupAnnouncement || "暂无群公告"}
                                </span>
                            </div>
                            {session.groupTodos && session.groupTodos.length > 0 ? (
                                <div className="chat-group-info-row">
                                    <span className="chat-group-info-tag todo">待办</span>
                                    <ul className="chat-group-todos-list">
                                        {session.groupTodos.map((todo) => (
                                            <li
                                                key={todo.id}
                                                className={`chat-group-todo-item${todo.done ? " done" : ""}`}
                                            >
                                                <span className="chat-group-todo-check">{todo.done ? "✓" : "○"}</span>
                                                <span className="chat-group-todo-text">{todo.text}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ) : null}
                            {getGroupOwnerKey(session) === GROUP_SELF_KEY && !session.dissolved ? (
                                <div className="chat-group-info-row">
                                    <button
                                        type="button"
                                        className="chat-group-info-dissolve-btn"
                                        onClick={() => {
                                            if (window.confirm(`确定解散群「${session.groupName || "未命名群"}」？\n解散后聊天记录会保留，但成员不可再发言，此操作不可撤销。`)) {
                                                applyGroupAdminAction(session, "dissolve", GROUP_SELF_KEY, GROUP_SELF_KEY);
                                                pushChatMessage({ sessionId: session.id, role: "system", content: "你解散了群聊" });
                                                window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
                                                setGroupInfoOpen(false);
                                            }
                                        }}
                                    >
                                        💥 解散群
                                    </button>
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : null}

            {/* Message List */}
            <div
                ref={scrollRef}
                className="page-body chat-room-main-pane flex flex-col gap-4 chat-scroll-anchored"
                onScroll={(e) => {
                    if (activeMessageId || activeOfflineTarget) closeContextMenu();
                }}
                onPointerDown={(e) => {
                    if (activeMessageId || activeOfflineTarget) closeContextMenu();
                    if (showEmojiPanel) setShowEmojiPanel(false);
                    if (showStickerPanel) setShowStickerPanel(false);
                    if (showPlusMenu) setShowPlusMenu(false);
                    if (showOfflineInviteMenu) setShowOfflineInviteMenu(false);
                }}
            >
                {offlineMode && (
                    <div className="chat-offline-body">
                        {session.isGroup && (
                            <div className="chat-offline-realize-bar">
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-primary chat-offline-realize-btn"
                                    disabled={realizeLoading}
                                    onClick={() => void handleRealizeOpen()}
                                >
                                    {realizeLoading ? "抽取中…" : "落成真实群"}
                                </button>
                                <span className="chat-offline-realize-hint">把剧本里角色说的话，落成进这个真实群聊</span>
                            </div>
                        )}
                        {!session.isGroup && (
                            <div
                                className="chat-offline-participants-bar"
                                onPointerDown={(e) => e.stopPropagation()}
                            >
                                <div className="chat-offline-participants-label">线下在场</div>
                                <div className="chat-offline-participants-list">
                                    {offlineParticipantChars.map((c) => {
                                        const isMain = c.id === session.contactId;
                                        return (
                                            <span key={c.id} className="chat-offline-participant-chip">
                                                {c.avatar ? (
                                                    <img className="chat-offline-participant-avatar" src={c.avatar} alt={c.name} />
                                                ) : (
                                                    <span className="chat-offline-participant-avatar chat-offline-participant-avatar-fallback">{c.name.slice(0, 1)}</span>
                                                )}
                                                <span className="chat-offline-participant-name">{c.name}{isMain ? "（主）" : ""}</span>
                                                {!isMain && (
                                                    <button
                                                        type="button"
                                                        className="chat-offline-participant-remove"
                                                        title="让 TA 离开线下"
                                                        aria-label={`让 ${c.name} 离开线下`}
                                                        onClick={() => removeOfflineParticipantLocal(c.id)}
                                                    >×</button>
                                                )}
                                            </span>
                                        );
                                    })}
                                </div>
                                <div className="chat-offline-invite">
                                    <button
                                        type="button"
                                        className="ui-btn chat-offline-invite-trigger"
                                        onClick={() => setShowOfflineInviteMenu((v) => !v)}
                                    >+ 邀请角色</button>
                                    {offlineParticipantChars.length > 1 && (
                                        <button
                                            type="button"
                                            className="ui-btn chat-offline-reset-trigger"
                                            title="移除所有其他角色，回到只跟主角色的单人线下"
                                            onClick={resetOfflineToMainLocal}
                                        >仅留主角色</button>
                                    )}
                                    {showOfflineInviteMenu && (
                                        <div className="chat-offline-invite-menu">
                                            {offlineInviteGroups.linked.length > 0 && (
                                                <>
                                                    <div className="chat-offline-invite-group-title">和 TA 有关系</div>
                                                    {offlineInviteGroups.linked.map(({ char: c, relationLabel }) => renderOfflineInviteRow(c, relationLabel))}
                                                </>
                                            )}
                                            {offlineInviteGroups.sameWorld.length > 0 && (
                                                <>
                                                    <div className="chat-offline-invite-group-title">
                                                        {offlineInviteGroups.worldName
                                                            ? `同世界 · ${offlineInviteGroups.worldName}`
                                                            : "同世界的其他角色"}
                                                    </div>
                                                    {offlineInviteGroups.sameWorld.map((c) => renderOfflineInviteRow(c))}
                                                </>
                                            )}
                                            {offlineInviteGroups.others.length > 0 && (
                                                <>
                                                    <button
                                                        type="button"
                                                        className="chat-offline-invite-more"
                                                        onClick={() => setShowOfflineInviteOthers((v) => !v)}
                                                    >
                                                        {showOfflineInviteOthers
                                                            ? "收起其他角色"
                                                            : `其他角色（${offlineInviteGroups.others.length}）`}
                                                    </button>
                                                    {showOfflineInviteOthers && offlineInviteGroups.others.map((c) => renderOfflineInviteRow(c))}
                                                </>
                                            )}
                                            {offlineInviteGroups.linked.length === 0 && offlineInviteGroups.sameWorld.length === 0 && offlineInviteGroups.others.length === 0 && (
                                                <div className="chat-offline-invite-empty">还没有其他角色</div>
                                            )}
                                            <div className="chat-offline-invite-foot">点一下加入、再点一下移出，可连续选；顶部「线下在场」会同步变化</div>
                                        </div>
                                    )}
                                </div>
                                <div className="chat-offline-participants-hint">进入线下后可邀请其他角色一起演；主角色始终在场，点 × 让他人退场，或一键「仅留主角色」回到单人</div>
                            </div>
                        )}
                        {!session.isGroup && offlineSuggests.length > 0 && (
                            <div className="chat-offline-suggest-bar">
                                <span className="chat-offline-suggest-text">剧情里可能也需要 {offlineSuggests.map((c) => c.name).join("、")}——去 TA 的聊天设置开启「可被自动拉入线下」，下次就能自动进场</span>
                                <button
                                    type="button"
                                    className="chat-offline-suggest-dismiss"
                                    onClick={() => setOfflineSuggests([])}
                                >知道了</button>
                            </div>
                        )}
                        {offlineTurns.length === 0 && !pendingOfflineUserText ? (
                            <div className="chat-offline-empty">
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z" /><circle cx="12" cy="10" r="3" /></svg>
                                线下模式
                            </div>
                        ) : null}
                        {hasMoreOfflineTurns && (
                            <button
                                type="button"
                                className="chat-sys-msg chat-load-more-button"
                                onClick={loadMoreOfflineTurns}
                            >
                                <span>查看更多线下记录</span>
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="18 15 12 9 6 15" />
                                </svg>
                            </button>
                        )}
                        {visibleOfflineTurns.map((turn, turnIdx) => {
                            const offlineDisplay = offlineDisplayByTurnId.get(turn.id) ?? getOfflineDisplayText(turn);
                            const assistantHasHtmlPreview = hasOfflineHtmlPreview(offlineDisplay.assistantContent);
                            const prevTime = turnIdx > 0 ? visibleOfflineTurns[turnIdx - 1].createdAt : null;
                            const showTime = !prevTime || shouldShowTimestamp(turn.createdAt, prevTime);
                            return (
                            <Fragment key={turn.id}>
                            {showTime && <div className="chat-offline-time">{formatChatUiTime(turn.createdAt)}</div>}
                            <div className="chat-offline-turn">
                                <div className="chat-offline-entry" data-role="user" style={offlineDisplay.userContent.trim() ? undefined : { display: "none" }}>
                                    {/* 头像占位：默认 display:none（见 chat.css），供自定义 CSS 显示 */}
                                    <div className="chat-offline-avatar" aria-hidden="true">
                                        {userIdentity?.avatarUrl ? <img src={userIdentity.avatarUrl} alt="" /> : <User size={18} color="var(--c-text)" />}
                                    </div>
                                    <div className="chat-offline-label">你</div>
                                    <div
                                        className="chat-offline-text"
                                        onPointerDown={(e) => { e.stopPropagation(); handleOfflinePointerDown(e, { turnId: turn.id, role: "user" }); }}
                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                        onPointerCancel={handleMessagePointerCancel}
                                        onPointerLeave={handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); openOfflineContextMenu({ turnId: turn.id, role: "user" }, { x: e.clientX, y: e.clientY }); }}
                                        {...(activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "user" ? { "data-active": "" } : {})}
                                    >
                                        {activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "user" && renderOfflineContextMenu(turn, "user")}
                                        <BilingualTextBlock
                                            text={offlineDisplay.userContent}
                                            mode="markdown"
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                </div>
                                <div className="chat-offline-entry" data-role="assistant" data-offline-turn-id={turn.id}>
                                    {/* 头像占位：默认 display:none（见 chat.css），供自定义 CSS 显示 */}
                                    <div className="chat-offline-avatar" aria-hidden="true">
                                        {character?.avatar ? <img src={character.avatar} alt="" /> : <ChatFallbackAvatar />}
                                    </div>
                                    <div className="chat-offline-label-row">
                                    <div className="chat-offline-label">{session.isGroup ? (session.groupName || "群聊") : (character?.name || "对方")}</div>
                                    <OfflineSpeechControls
                                        turnId={turn.id}
                                        text={offlineDisplay.assistantContent}
                                        speakers={offlineSpeakers}
                                        isGroup={Boolean(session.isGroup)}
                                        appId={session.isGroup ? "group_chat" : "chat"}
                                    />
                                    {assistantHasHtmlPreview ? (
                                            <button
                                                type="button"
                                                className="chat-offline-menu-trigger"
                                                aria-label="线下回复操作"
                                                title="线下回复操作"
                                                onPointerDown={(e) => {
                                                    e.stopPropagation();
                                                    handleMessagePointerCancel();
                                                }}
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    const rect = e.currentTarget.getBoundingClientRect();
                                                    openOfflineContextMenu({ turnId: turn.id, role: "assistant" }, {
                                                        x: rect.left + rect.width / 2,
                                                        y: rect.bottom,
                                                    });
                                                }}
                                            >
                                                <MoreHorizontal size={16} strokeWidth={2} />
                                            </button>
                                        ) : null}
                                    </div>
                                    {/* 思维链触发条（线下模式，Claude app 风格） */}
                                    {turn.reasoningText && (
                                        <button
                                            type="button"
                                            className="chat-reasoning-trigger"
                                            onClick={(e) => { e.stopPropagation(); setReasoningSheetText(turn.reasoningText || null); }}
                                            aria-label="查看思考过程"
                                        >
                                            <Clock size={13} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                            <span className="chat-reasoning-trigger-text">{reasoningPreviewLine(turn.reasoningText)}</span>
                                            <ChevronRight size={14} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                        </button>
                                    )}
                                    <div
                                        className="chat-offline-text"
                                        onPointerDown={(e) => { e.stopPropagation(); handleOfflinePointerDown(e, { turnId: turn.id, role: "assistant" }); }}
                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                        onPointerCancel={handleMessagePointerCancel}
                                        onPointerLeave={handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); openOfflineContextMenu({ turnId: turn.id, role: "assistant" }, { x: e.clientX, y: e.clientY }); }}
                                        {...(activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "assistant" ? { "data-active": "" } : {})}
                                    >
                                        {activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "assistant" && renderOfflineContextMenu(turn, "assistant")}
                                        <OfflineAssistantTextBlock
                                            text={offlineDisplay.assistantContent}
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                    {/* 线下「经典画面」：这条离线记录定格的图（存 IndexedDB，永不清空） */}
                                    {turn.imageAssetId && (
                                        <OfflineTurnImage
                                            assetId={turn.imageAssetId}
                                            onOpen={(src) => {
                                                // v1.7.143：与定格完全一致——按这一条剧情文本里被点名的角色决定出镜阵容，
                                                // 不再把群里所有在场者都算进来（否则历史图重生成会又画回满屏人）。
                                                const stripT = (s: string): string => s.replace(/\s+/g, " ").trim();
                                                const tName = userIdentity?.name?.trim() || "你";
                                                const tLabel = session.isGroup ? "群聊内容" : (character?.name?.trim() || "对方");
                                                const tTranscript = [
                                                    `你（${tName}）：${stripT(turn.userContent || "")}`,
                                                    `${tLabel}：${stripT(turn.assistantContent || "")}`,
                                                ].join("\n");
                                                const localChars = loadCharacters();
                                                // 群聊时 session.contactId 是「群」本身，绝不能当人物塞进 cast（否则群名当人名）。
                                                const isGroupSession = session.isGroup;
                                                const memberPool = offlineParticipants.filter((id) => id !== session.contactId);
                                                const mainId = isGroupSession ? null : session.contactId;
                                                const mentionedOthers = memberPool.filter((id) => {
                                                    const nm = localChars.find((c) => c.id === id)?.name?.trim();
                                                    return !!nm && tTranscript.includes(nm);
                                                });
                                                const ids: string[] = mainId
                                                    ? [mainId, ...mentionedOthers]
                                                    : (() => {
                                                        const anchor = mentionedOthers[0] ?? memberPool[0];
                                                        return [anchor, ...mentionedOthers.filter((id) => id !== anchor)];
                                                    })();
                                                if (includeSelfInFrame && (userIdentity?.faceLockUrl?.trim() || userIdentity?.avatarUrl?.trim())) ids.push("user");
                                                const mode: "solo" | "pair" | "intimate" | "group" =
                                                    ids.length <= 1 ? "solo"
                                                        : ids.length === 2 ? (OFFLINE_FRAME_INTIMATE_RE.test(turn.framePrompt || "") ? "intimate" : "pair")
                                                            : "group";
                                                setFramePreview({
                                                    dataUrl: src,
                                                    prompt: turn.framePrompt || "经典画面",
                                                    shootSpec: buildOfflineFrameSpec(mode),
                                                    castIds: ids,
                                                    turnId: turn.id,
                                                });
                                                setFrameDraft(turn.framePrompt || "");
                                            }}
                                        />
                                    )}
                                    {/* 生成中的骨架占位：只出现在被点的那一条下面，让人知道「这一帧正在画」。
                                        生图通常 20-60 秒，空等没有任何反馈会让人以为按钮没反应。 */}
                                    {isCapturingFrame && capturingTurnId === turn.id && !turn.imageAssetId && (
                                        <div className="chat-offline-frame-skeleton" aria-hidden>
                                            <Camera size={16} strokeWidth={2} />
                                            <span>正在把这一刻画下来…</span>
                                        </div>
                                    )}
                                    {/* 每条线下回复下面都留一个「定格这一帧」：只围绕这一条总结出图，不吃多轮上下文 */}
                                    <button
                                        type="button"
                                        className="chat-offline-frame-btn"
                                        disabled={isCapturingFrame || isOfflineGenerating || !!session.isSpectator}
                                        onClick={(e) => { e.stopPropagation(); void handleCaptureOfflineFrame(turn.id, frameShotMode); }}
                                        title="把这一条剧情定格成一张图（只总结这一条）"
                                    >
                                        {isCapturingFrame && capturingTurnId === turn.id
                                            ? <Loader2 size={12} strokeWidth={2.2} className="chat-spin" />
                                            : <Camera size={12} strokeWidth={2.2} />}
                                        <span>
                                            {isCapturingFrame && capturingTurnId === turn.id
                                                ? (turn.imageAssetId ? "重新画这一帧…" : "定格中…")
                                                : turn.imageAssetId ? "重新定格" : "定格这一帧"}
                                        </span>
                                    </button>
                                    {/* 线下状态栏：一个小标签，点开是浮层（浮在聊天记录上方，看完关掉），不占版面。
                                        摘要与状态栏合并在这一个浮层里：摘要照旧进短期记忆，只是不再单独渲染一行折叠块。
                                        未启用状态栏时没有 [状态栏] 原文，标签退化成「摘要」。 */}
                                    {(turn.statusRaw?.trim() || turn.summary.trim()) && (
                                        <button
                                            type="button"
                                            className="chat-offline-status-trigger"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setStatusSheet({
                                                    statusRaw: (turn.statusRaw || "").trim(),
                                                    render: offlineStatusRender,
                                                    summary: offlineDisplay.summary,
                                                    summaryTag: turn.summaryTag || "summary",
                                                });
                                            }}
                                            aria-label={turn.statusRaw?.trim() ? "查看状态栏" : "查看摘要"}
                                        >
                                            <Bookmark size={12} strokeWidth={2} />
                                            <span>{turn.statusRaw?.trim() ? "状态栏" : "摘要"}</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                            </Fragment>
                            );
                        })}
                        {(pendingOfflineUserText || isOfflineGenerating) && (
                            <div className="chat-offline-turn">
                                <div className="chat-offline-entry" data-role="user" style={pendingOfflineUserText ? undefined : { display: "none" }}>
                                    {/* 头像占位：默认 display:none（见 chat.css），供自定义 CSS 显示 */}
                                    <div className="chat-offline-avatar" aria-hidden="true">
                                        {userIdentity?.avatarUrl ? <img src={userIdentity.avatarUrl} alt="" /> : <User size={18} color="var(--c-text)" />}
                                    </div>
                                    <div className="chat-offline-label">你</div>
                                    <div className="chat-offline-text">
                                        <BilingualTextBlock
                                            text={renderDisplayText(pendingOfflineUserText, 1, true)}
                                            mode="markdown"
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                </div>
                                <div className="chat-offline-generating">线下回复生成中</div>
                            </div>
                        )}
                    </div>
                )}
                {!offlineMode && hasMore && (
                    <button
                        type="button"
                        className="chat-sys-msg chat-load-more-button"
                        onClick={loadMore}
                    >
                        <span>查看更多消息</span>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="18 15 12 9 6 15" />
                        </svg>
                    </button>
                )}
                {!offlineMode && projectedMessages.map((msg, idx) => {
                    // ── Voice call group: collapsed widget ──
                    const vcGroup = voiceCallGroups.groups.find(g => g.startIdx === idx);
                    if (vcGroup) {
                        const isExpanded = expandedVoiceCallIds.has(vcGroup.startId);
                        const groupMessages = projectedMessages.slice(vcGroup.startIdx, vcGroup.endIdx + 1);
                        const chatCount = groupMessages.filter(m => uiRole(m) !== "system").length;
                        return (
                            <div key={`vc-${vcGroup.startId}`} className="flex flex-col gap-2">
                                <div
                                    onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, `vc-${vcGroup.startId}`); }}
                                    onPointerUp={(e) => handleMessagePointerUp(e)}
                                    onPointerCancel={handleMessagePointerCancel}
                                    onPointerLeave={handleMessagePointerCancel}
                                    onPointerMove={(e) => {
                                        if (startPosRef.current) {
                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                            if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                        }
                                    }}
                                    onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(`vc-${vcGroup.startId}`, { x: e.clientX, y: e.clientY }); }}
                                    onClick={() => {
                                        if (activeMessageId === `vc-${vcGroup.startId}`) return;
                                        setExpandedVoiceCallIds(prev => {
                                            const next = new Set(prev);
                                            if (next.has(vcGroup.startId)) next.delete(vcGroup.startId);
                                            else next.add(vcGroup.startId);
                                            return next;
                                        });
                                    }}
                                    className="chat-sys-msg flex items-center justify-center gap-[6px] py-[6px] px-[14px] mx-auto rounded-2xl cursor-pointer relative"
                                    {...(activeMessageId === `vc-${vcGroup.startId}` ? { "data-active": "" } : {})}
                                >
                                    {vcGroup.callType === "video" ? (
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                        </svg>
                                    ) : (
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
                                        </svg>
                                    )}
                                    <span>{vcGroup.callType === "video" ? "视频通话" : "语音通话"}{vcGroup.duration ? ` ${vcGroup.duration}` : ""}{chatCount > 0 ? ` · ${chatCount}条消息` : ""}</span>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                                        className="ui-chevron-down-flip" {...(isExpanded ? { "data-open": "" } : {})}>
                                        <polyline points="6 9 12 15 18 9" />
                                    </svg>
                                    {activeMessageId === `vc-${vcGroup.startId}` && renderDeleteOnlyContextMenu(() => {
                                        const groupMsgIds = groupMessages.map(m => m.id);
                                        void deleteWeixinCloudBeforeLocal(groupMessages, () => {
                                            groupMsgIds.forEach(id => deleteChatMessage(id));
                                            setMessages(prev => prev.filter(m => !groupMsgIds.includes(m.id)));
                                        });
                                    })}
                                </div>
                                {isExpanded && (
                                    <div className="chat-vc-group-border">
                                        {groupMessages.map((gMsg) => (
                                            uiRole(gMsg) === "system" ? (
                                                <div key={gMsg.id} className="flex justify-center">
                                                    <div
                                                        onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, gMsg.id); }}
                                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                                        onPointerCancel={handleMessagePointerCancel}
                                                        onPointerLeave={handleMessagePointerCancel}
                                                        onPointerMove={(e) => {
                                                            if (startPosRef.current) {
                                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                            }
                                                        }}
                                                        onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(gMsg.id, { x: e.clientX, y: e.clientY }); }}
                                                        className="chat-sys-msg relative cursor-pointer"
                                                        {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                    >
                                                        {formatSysMsgForUI(gMsg.content, gMsg)}
                                                        {activeMessageId === gMsg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(gMsg)))}
                                                    </div>
                                                </div>
                                            ) : (
                                                <div key={gMsg.id} className={`flex ${gMsg.role === "user" ? "justify-end" : "justify-start"}`}>
                                                    <div className="flex flex-col min-w-0 max-w-[75%]">
                                                        {session.isGroup && gMsg.role !== "user" && (
                                                            <span className="chat-group-sender-name">{gMsg.senderName || ""}{renderGroupRoleBadge(gMsg.senderCharacterId)}</span>
                                                        )}
                                                        <div
                                                            onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, gMsg.id); }}
                                                            onPointerUp={(e) => handleMessagePointerUp(e)}
                                                            onPointerCancel={handleMessagePointerCancel}
                                                            onPointerLeave={handleMessagePointerCancel}
                                                            onPointerMove={(e) => {
                                                                if (startPosRef.current) {
                                                                    const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                                    const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                                    if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                                }
                                                            }}
                                                            onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(gMsg.id, { x: e.clientX, y: e.clientY }); }}
                                                            className={`chat-bubble-role-${gMsg.role} py-2 px-3 rounded-md break-words relative cursor-pointer`}
                                                            {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                        >
                                                            <BilingualTextBlock
                                                                text={gMsg.displayProjected ? gMsg.content : renderDisplayText(gMsg.content, gMsg.role === "user" ? 1 : 2, false)}
                                                                mode="markdown"
                                                                defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                                            />
                                                            {activeMessageId === gMsg.id && renderBubbleContextMenu(gMsg, { allowMultiSelect: false })}
                                                        </div>
                                                    </div>
                                                </div>
                                            )
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    }

                    // Skip messages that belong to a voice call group (rendered above)
                    if (voiceCallGroups.memberSet.has(idx)) return null;

                    const renderMsg = msg;
                    const isSystemInstruction = isSystemInstructionMessage(renderMsg);
                    const bubbleDisplayContent = getMessageDisplayContent(renderMsg);
                    let prevVisibleMsg: RenderChatMessage | null = null;
                    for (let prevIdx = idx - 1; prevIdx >= 0; prevIdx -= 1) {
                        if (voiceCallGroups.memberSet.has(prevIdx)) continue;
                        const candidate = projectedMessages[prevIdx];
                        const candidateDisplayContent = getMessageDisplayContent(candidate);
                        if (isHiddenChatFlowMessage(candidate, candidateDisplayContent)) continue;
                        prevVisibleMsg = candidate;
                        break;
                    }
                    const showTime = shouldShowTimestamp(msg.createdAt, prevVisibleMsg?.createdAt ?? null);
                    const isConsecutive = prevVisibleMsg && !showTime && uiRole(prevVisibleMsg) === uiRole(msg) && uiRole(msg) !== "system"
                        && (!session.isGroup || prevVisibleMsg.senderCharacterId === msg.senderCharacterId);
                    // Hide bubbles with no visible content (empty text, stripped music tags, etc.)
                    const visibleContent = getChatFlowVisibleContent(renderMsg, bubbleDisplayContent);
                    const isVisualMedia = isChatVisualMedia(renderMsg);
                    const hiddenEmpty = isHiddenChatFlowMessage(renderMsg, bubbleDisplayContent);
                    const hasFoldedPanel = !!(renderMsg.statusPanel || renderMsg.innerMonologue);
                    // 内心卡片只展示本轮实际输出的状态值；旧数据没有 freshStateValues 时回退到合并快照
                    const cardStateValues = msg.freshStateValues ?? msg.stateValues;
                    const isSilentThought = !visibleContent && !renderMsg.mediaType && hasFoldedPanel && msg.role !== "user";
                    const isStandaloneHtmlPreview = !renderMsg.mediaType && isStandaloneHtmlPreviewContent(bubbleDisplayContent);
                    const isMediaBubble = (renderMsg.mediaType && CHAT_MEDIA_BUBBLE_TYPES.has(renderMsg.mediaType)) || isStandaloneHtmlPreview;
                    // Empty bubble: no visible content AND no visual media AND no folded panel.
                    const isEmptyBubble = !isVisualMedia && !visibleContent && uiRole(msg) !== "system" && !hasFoldedPanel;
                    const selectableStoredId = getSelectableStoredMessageId(msg);
                    const isMultiSelectable = isMultiSelectMode && !!selectableStoredId && !hiddenEmpty;
                    const isMultiSelected = !!selectableStoredId && selectedMessageIds.has(selectableStoredId);
                    const multiSelectWrapperProps = isMultiSelectable ? {
                        onClickCapture: (e: React.MouseEvent) => {
                            e.preventDefault();
                            e.stopPropagation();
                            toggleMultiSelectedMessage(selectableStoredId!);
                        },
                        "data-multi-select": "",
                        ...(isMultiSelected ? { "data-selected": "" } : {}),
                    } : {};

                    return (
                        <div key={msg.id} className="flex flex-col gap-4" {...(hiddenEmpty ? { style: { display: "none" } } : {})} {...(isEmptyBubble && renderMsg.reasoningText && !showTime ? { "data-reasoning-only": "" } : {})}>
                            {showTime && (
                                <div className="flex justify-center w-full">
                                    <span className="chat-sys-msg py-[2px] px-2 rounded select-none">
                                        {formatChatUiTime(msg.createdAt)}
                                    </span>
                                </div>
                            )}
                            {/* 思维链触发条（Claude app 风格）：点击打开底部弹窗 */}
                            {renderMsg.reasoningText && msg.role !== "user" && uiRole(msg) !== "system" && (
                                <div className="chat-msg-wrapper" data-role={uiRole(msg)} data-reasoning-row="" style={{ marginBottom: -8 }}>
                                    <div className="w-[40px] shrink-0" />
                                    <button
                                        type="button"
                                        className="chat-reasoning-trigger"
                                        onClick={(e) => { e.stopPropagation(); setReasoningSheetText(renderMsg.reasoningText || null); }}
                                        aria-label="查看思考过程"
                                    >
                                        <Clock size={13} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                        <span className="chat-reasoning-trigger-text">{reasoningPreviewLine(renderMsg.reasoningText)}</span>
                                        <ChevronRight size={14} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                    </button>
                                </div>
                            )}
                            <div
                                id={`message-${msg.id}`}
                                className="chat-msg-wrapper"
                                data-role={uiRole(msg)}
                                {...(isEmptyBubble && renderMsg.reasoningText ? { "data-reasoning-empty": "" } : {})}
                                {...(isConsecutive ? { "data-consecutive": "" } : {})}
                                {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                {...(highlightMessageId === msg.id ? { "data-highlight": "" } : {})}
                                {...multiSelectWrapperProps}
                            >
                                {isMultiSelectable && (
                                    <span className="chat-multi-select-check" aria-hidden="true">
                                        {isMultiSelected && <Check size={14} strokeWidth={2.5} />}
                                    </span>
                                )}
                                {uiRole(msg) === "system" ? (
                                    <div
                                        onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                        onPointerCancel={handleMessagePointerCancel}
                                        onPointerLeave={handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                        className={isSystemInstruction
                                            ? "chat-system-instruction-card relative cursor-pointer"
                                            : `chat-sys-msg break-all max-w-[90%] relative cursor-pointer${
                                                // 骰子旁白：等骰子落定再淡入，避免剧透点数
                                                msg.content.startsWith("🎲 掷出了") && Date.now() - new Date(msg.createdAt).getTime() < 6000
                                                    ? " dice-aside-reveal"
                                                    : ""
                                            }`}
                                        {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                    >
                                        {isSystemInstruction ? (
                                            <SystemInstructionCard content={msg.content} />
                                        ) : msg.mediaType === "memory_write_request" ? (
                                            <MemoryWriteRequestCard
                                                msg={msg}
                                                onApprove={handleApproveMemoryWrite}
                                                onIgnore={handleIgnoreMemoryWrite}
                                            />
                                        ) : (
                                            <>
                                                {msg.mediaType === "poke"
                                                    ? (() => {
                                                        const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? "你" : (character?.name || "对方"));
                                                        const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? (character?.name || "对方") : "你");
                                                        const displaySender = sender === userIdentity?.name ? "你" : sender;
                                                        const displayTarget = target === userIdentity?.name ? "你" : target;
                                                        return `${displaySender} 拍了拍 ${displayTarget}`;
                                                    })()
                                                    : formatSysMsgForUI(msg.content, msg)}
                                            </>
                                        )}
                                        {activeMessageId === msg.id && renderSystemContextMenu(msg)}
                                    </div>
                                ) : msg.isRetracted ? (
                                    <div
                                        onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                        onPointerCancel={handleMessagePointerCancel}
                                        onPointerLeave={handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                        className="chat-sys-msg mx-auto relative cursor-pointer"
                                        {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                    >
                                        {msg.role === "user" ? "你" : (character?.name || "对方")}撤回了一条消息
                                        {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                    </div>
                                ) : (
                                    <>
                                        {msg.role !== "user" && !isEmptyBubble && (
                                            isSilentThought ? (
                                                /* Silent + inner monologue: no avatar, just heart */
                                                <div
                                                    onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
                                                    onPointerUp={(e) => handleMessagePointerUp(e)}
                                                    onPointerCancel={handleMessagePointerCancel}
                                                    onPointerLeave={handleMessagePointerCancel}
                                                    onPointerMove={(e) => {
                                                        if (startPosRef.current) {
                                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                            if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                        }
                                                    }}
                                                    onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                                    onClick={(e) => {
                                                        if (activeMessageId === msg.id) return;
                                                        e.stopPropagation();
                                                        setExpandedThinkingId(prev => prev === msg.id ? null : msg.id);
                                                    }}
                                                    className="chat-monologue-heart flex items-center justify-center shrink-0 w-[40px] h-[24px] relative cursor-pointer"
                                                    title={session.isGroup ? `${msg.senderName || "群成员"}的折叠状态` : "查看折叠状态"}
                                                    aria-label={session.isGroup ? `${msg.senderName || "群成员"}的折叠状态` : "查看折叠状态"}
                                                    {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                                >
                                                    <span className="chat-monologue-heart ts-18 leading-none inline-block" {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}><svg viewBox="0 0 16 16" width="18" height="18" style={{display:"block"}}><path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/></svg></span>
                                                    {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                                </div>
                                            ) : (
                                                <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                                    {(() => {
                                                        const senderChar = session.isGroup && msg.senderCharacterId
                                                            ? groupCharMap.get(msg.senderCharacterId) || character
                                                            : character;
                                                        return (
                                                            <>
                                                    <div onDoubleClick={() => {
                                                        const targetChar = session.isGroup && msg.senderCharacterId
                                                            ? groupCharMap.get(msg.senderCharacterId) || character
                                                            : character;
                                                        if (targetChar) sendRichMessage("poke", { pokeTarget: targetChar.name });
                                                    }} className="w-[40px] h-[40px] rounded-[20px] bg-[var(--c-input)] overflow-hidden cursor-pointer">
                                                        {senderChar?.avatar ? (
                                                            <img src={senderChar.avatar} className="w-full h-full object-cover" alt="" />
                                                        ) : (
                                                            <ChatFallbackAvatar />
                                                        )}
                                                    </div>
                                                            </>
                                                        );
                                                    })()}
                                                </div>
                                            )
                                        )}
                                        {isSilentThought && renderMsg.innerMonologue && (
                                            <div className="chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%]">
                                                {session.isGroup && msg.role !== "user" && (
                                                    <span className="chat-group-sender-name">{msg.senderName || ""}{renderGroupRoleBadge(msg.senderCharacterId)}</span>
                                                )}
                                                <div className="chat-bubble-role-assistant chat-bubble-monologue-fallback rounded-md break-words relative">
                                                    <span className="chat-monologue-fallback-label">心想</span>
                                                    <span>{renderMsg.innerMonologue}</span>
                                                </div>
                                            </div>
                                        )}
                                        {!isSilentThought && !isEmptyBubble && <div
                                            className={`chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%] ${isStandaloneHtmlPreview ? "chat-msg-content-wrap-html" : ""}`}
                                            {...(isStandaloneHtmlPreview ? { "data-html": "true" } : {})}
                                        >
                                            {session.isGroup && msg.role !== "user" && (
                                                <span className="chat-group-sender-name">{msg.senderName || ""}{renderGroupRoleBadge(msg.senderCharacterId)}</span>
                                            )}
                                            <div
                                            {...(editingMessageId !== msg.id ? {
                                                onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); },
                                                onPointerUp: (e: React.PointerEvent) => handleMessagePointerUp(e),
                                                onPointerCancel: handleMessagePointerCancel,
                                                onPointerLeave: handleMessagePointerCancel,
                                                onPointerMove: (e: React.PointerEvent) => {
                                                    if (startPosRef.current) {
                                                        const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                        const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                        if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                    }
                                                },
                                                onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); },
                                            } : {})}
                                            className={`chat-bubble-role-${msg.role} ${isMediaBubble ? "chat-bubble-media" : ""} ${isStandaloneHtmlPreview ? "chat-bubble-html-preview" : ""} ${renderMsg.mediaType === "music_share" ? "chat-bubble-music-share" : ""} ${renderMsg.mediaType === "gift" || renderMsg.mediaType === "image" || isStandaloneHtmlPreview ? "rounded-none" : "rounded-md"} break-words relative cursor-pointer select-none`}
                                            style={isStandaloneHtmlPreview ? STANDALONE_CARD_BUBBLE_STYLE : undefined}
                                            data-ui={msg.role === "user" ? "bubble-user" : "bubble-bot"}
                                            data-msg-id={msg.id}
                                            {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                            >
                                            {/* Message Actions Popup */}
                                            {activeMessageId === msg.id && renderBubbleContextMenu(msg)}

                                            <MessageBubble
                                                msg={renderMsg}
                                                displayContent={msg.displayProjected ? undefined : bubbleDisplayContent}
                                                charName={character?.name}
                                                userName={userIdentity?.name || "你"}
                                                groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                                                onShowDetail={setMediaDetailMsg}
                                                characterId={msg.senderCharacterId || session.contactId}
                                                onUpdate={(updated) => setMessages(prev => prev.map(m => m.id === updated.id ? updated : m))}
                                                onSystemMessage={(text) => {
                                                    const sysMsg = pushChatMessage({
                                                        sessionId: session.id,
                                                        role: "system",
                                                        content: text,
                                                    });
                                                    setMessages(prev => [...prev, sysMsg]);
                                                }}
                                                onMusicPlay={handleMusicCardPlay}
                                                onActionSelect={(text) => chatTextInputRef.current?.appendText(text)}
                                                onMeetingInviteAction={handleMeetingInviteAction}
                                                defaultTranslationExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                            />
                                        </div>
                                        </div>}
                                        {msg.role !== "user" && !isSilentThought && !isEmptyBubble && hasFoldedPanel && (
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setExpandedThinkingId(prev => prev === msg.id ? null : msg.id); }}
                                                className="chat-monologue-heart bg-none border-none cursor-pointer p-1 ts-14 leading-none self-end shrink-0 -ml-2"
                                                {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}
                                                title="查看折叠状态"
                                                aria-label="查看折叠状态"
                                            >
                                                <svg viewBox="0 0 16 16" width="14" height="14" style={{display:"block"}}>
                                                    <path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/>
                                                </svg>
                                            </button>
                                        )}
                                        {msg.role === "user" && !isEmptyBubble && (
                                            <div className="chat-msg-avatar w-[40px] h-[40px] rounded-[20px] bg-[var(--c-page-body-bg)] shrink-0 flex items-center justify-center overflow-hidden">
                                                {userIdentity?.avatarUrl ? (
                                                    <img src={userIdentity.avatarUrl} alt="Me" className="w-full h-full object-cover rounded-[20px]" />
                                                ) : (
                                                    <User size={20} color="var(--c-text)" />
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                            {/* Voice message: text transcription bubble */}
                            {renderMsg.mediaType === "audio" && voiceTextIds.has(msg.id) && renderMsg.mediaData?.label && (
                                <div className={`chat-msg-wrapper`} data-role={uiRole(msg)} style={{ marginTop: -12 }}>
                                    {msg.role !== "user" && <div className="w-[40px] shrink-0" />}
                                    <div className="voice-msg-text-bubble">
                                        <BilingualTextBlock
                                            text={msg.displayProjected ? (renderMsg.mediaData?.label || "") : renderDisplayText(renderMsg.mediaData?.label || "", msg.role === "user" ? 1 : 2, false)}
                                            mode="markdown"
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                    {msg.role === "user" && <div className="w-[40px] shrink-0" />}
                                </div>
                            )}
                            {/* 状态栏：一律裸渲染，不套便利贴外框（自定义模式下交给用户的渲染代码，
                                否则 [状态栏] 原文直接走 markdown/内联 HTML，让 AI 直出的卡片自己当外框）。
                                状态值跟内心独白走（留在便利贴里）；这轮没有内心独白时便利贴不出现，
                                数值裸放在状态栏上方。 */}
                            {hasFoldedPanel && expandedMonologueId === msg.id
                                && (renderMsg.statusPanel || (!renderMsg.innerMonologue && cardStateValues && cardStateValues.length > 0)) && (
                                <div className="chat-status-bare">
                                    {!renderMsg.innerMonologue && cardStateValues && cardStateValues.length > 0 && (
                                        <StateValuesPanel stateValues={cardStateValues} />
                                    )}
                                    {renderMsg.statusPanel && (
                                        msg.statusRegionMode === "custom" && statusRegionCfg.renderHtml.trim() ? (
                                            <CustomStatusFrame html={statusRegionCfg.renderHtml} raw={renderMsg.statusPanel} />
                                        ) : (
                                            <BilingualTextBlock text={msg.displayProjected ? renderMsg.statusPanel : renderDisplayText(renderMsg.statusPanel, 6, false)} mode="markdown" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                                        )
                                    )}
                                </div>
                            )}
                            {/* Inner monologue card (sticky note / journal style) */}
                            {hasFoldedPanel && expandedMonologueId === msg.id && renderMsg.innerMonologue && (
                                <div className="chat-thought-card">
                                    {/* Decorative washi tape */}
                                    <div className="chat-thought-tape-left" />
                                    <div className="chat-thought-tape-right" />
                                    {/* Title */}
                                    <div className="chat-thought-title">
                                        💭 内心独白
                                    </div>
                                    {/* State values panel */}
                                    {cardStateValues && cardStateValues.length > 0 && (
                                        <StateValuesPanel stateValues={cardStateValues} />
                                    )}
                                    <div className="chat-thought-body">
                                        <BilingualTextBlock text={msg.displayProjected ? renderMsg.innerMonologue : renderDisplayText(renderMsg.innerMonologue, 6, false)} mode="markdown" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                                    </div>
                                    {/* Signature */}
                                    <div className="chat-thought-sig">
                                        — {session.isGroup ? (msg.senderName || "群成员") : (character?.name || "TA")}
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
                {/* Scroll anchor: browser keeps this in view when content above changes height */}
                <div style={{ overflowAnchor: 'auto', height: 1 }} />
            </div>

            {/* Input Bar — absolute at bottom, same layer as header */}
            {isMultiSelectMode && !offlineMode && (
                <div className="chat-multi-select-bar chat-room-main-pane" data-ui="multi-select">
                    <button
                        type="button"
                        className="chat-multi-select-icon-btn"
                        onClick={cancelMultiSelect}
                        aria-label="退出多选"
                        title="退出多选"
                    >
                        <X size={20} strokeWidth={1.8} />
                    </button>
                    <div className="chat-multi-select-summary">
                        <strong>已选 {selectedMessageIds.size} 条</strong>
                        <span>
                            {multiDeleteTargetIds.length > selectedMessageIds.size
                                ? `实际删除 ${multiDeleteTargetIds.length} 条，含隐藏历史`
                                : `实际删除 ${multiDeleteTargetIds.length} 条`}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="chat-multi-select-delete-btn"
                        disabled={selectedMessageIds.size === 0 || multiDeleteTargetIds.length === 0}
                        onClick={confirmMultiDelete}
                    >
                        <Trash2 size={18} strokeWidth={1.8} />
                        删除
                    </button>
                </div>
            )}
            {/* 情侣空间·私藏短笺：角色在这条回复里写了信 → 当场提示一次。
                未开情侣空间 / 非绑定角色 / 群聊 / 会话隐藏时组件内部直接不激活。 */}
            {!isMultiSelectMode && !offlineMode && (
                <ChatLoveLetterNotice
                    active={active}
                    characterId={session.contactId}
                    characterName={character?.name || "对方"}
                    isGroup={!!session.isGroup}
                    latestAssistantContent={latestAssistantContent}
                />
            )}

            {!isMultiSelectMode && (offlineMode ? (
                <OfflineTextInputBar
                    key={session.id}
                    ref={offlineTextInputRef}
                    isOfflineGenerating={isOfflineGenerating}
                    isSpectator={!!session.isGroup && !!session.isSpectator}
                    showEmojiPanel={showEmojiPanel}
                    enterToSendEnabled={enterToSendEnabled}
                    onToggleOfflineMode={toggleOfflineMode}
                    onCloseEmojiPanel={() => setShowEmojiPanel(false)}
                    onToggleEmojiPanel={() => { setShowEmojiPanel(!showEmojiPanel); setShowStickerPanel(false); setShowPlusMenu(false); }}
                    onSendText={handleOfflineSend}
                    onStopGeneration={clearOfflineGeneration}
                    onCaptureFrame={() => handleCaptureOfflineFrame(undefined, frameShotMode)}
                    isCapturingFrame={isCapturingFrame}
                    includeSelfInFrame={includeSelfInFrame}
                    onToggleIncludeSelf={() => applyFrameIncludeSelf(!includeSelfInFrame)}
                    showFrameSelfToggle={hasUserPortrait}
                    frameShotMode={frameShotMode}
                    onSetFrameShotMode={setFrameShotMode}
                />
            ) : (
            <ChatTextInputBar
                ref={chatTextInputRef}
                characterName={character?.name || "对方"}
                characterId={session.contactId}
	                stickerCharacterIds={session.isGroup ? session.participantIds : undefined}
	                isGroup={!!session.isGroup}
	                isSpectator={!!session.isGroup && !!session.isSpectator}
	                muteUntilMs={session.isGroup && session.groupMutes?.[GROUP_SELF_KEY] ? new Date(session.groupMutes[GROUP_SELF_KEY]).getTime() : 0}
	                isGenerating={isGenerating}
	                theaterMode={theaterMode}
	                enterToSendEnabled={enterToSendEnabled}
	                quotingMessage={quotingMessage}
                showEmojiPanel={showEmojiPanel}
                showStickerPanel={showStickerPanel}
                showPlusMenu={showPlusMenu}
                customPlusActions={customPlusActions}
                onClearQuote={() => setQuotingMessage(null)}
                onToggleOfflineMode={toggleOfflineMode}
                offlineMode={offlineMode}
                onClosePanels={() => { setShowEmojiPanel(false); setShowStickerPanel(false); setShowPlusMenu(false); }}
	                onToggleEmojiPanel={() => { setShowEmojiPanel(!showEmojiPanel); setShowStickerPanel(false); setShowPlusMenu(false); }}
	                onToggleStickerPanel={() => { setShowStickerPanel(!showStickerPanel); setShowEmojiPanel(false); setShowPlusMenu(false); }}
	                onTogglePlusMenu={() => { setShowPlusMenu(!showPlusMenu); setShowEmojiPanel(false); setShowStickerPanel(false); }}
	                onToggleTheaterMode={toggleTheaterMode}
	                onCloseTheaterMode={closeTheaterMode}
	                onOpenRichModal={(modal) => { setShowPlusMenu(false); setRichModal(modal); }}
                onOpenCustomPlusAction={handleOpenCustomPlusAction}
                onStartVideoCall={() => { cancelFollowUp(session.id); setShowPlusMenu(false); setCallInitiator("user"); setShowVideoCall(true); }}
                onStartVoiceCall={() => { cancelFollowUp(session.id); setShowPlusMenu(false); setCallInitiator("user"); setShowVoiceCall(true); }}
                onSendText={handleSendText}
                onStopGeneration={clearStuckGeneration}
                onTriggerAIResponse={triggerAIResponse}
                onSendSticker={(name, url) => { setShowStickerPanel(false); sendRichMessage("sticker", { label: name, stickerUrl: url }); }}
                session={session}
                showNarratorDialog={showNarratorDialog}
                setShowNarratorDialog={setShowNarratorDialog}
            />
            ))}

            {showConfirmMultiDelete && (
                <ConfirmDialog
                    title="删除选中消息？"
                    message={
                        multiDeleteTargetIds.length > selectedMessageIds.size
                            ? `将删除已选消息，并一并删除相邻已选消息之间的隐藏历史。实际删除 ${multiDeleteTargetIds.length} 条，删除后无法恢复。`
                            : `将删除已选的 ${multiDeleteTargetIds.length} 条消息，删除后无法恢复。`
                    }
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="删除"
                    cancelLabel="取消"
                    onConfirm={handleMultiDeleteConfirmed}
                    onCancel={() => setShowConfirmMultiDelete(false)}
                />
            )}

            {/* Settings Panel — portaled outside session-scoped CSS, preserves chat room mount */}
            {showSettings && wrapperRef.current?.parentElement && createPortal(
                <div className="chat-settings-layer absolute inset-0 z-50">
                    <ChatSettingsPanel
                        session={session}
                        onClose={() => {
                            setShowSettings(false);
                            // Reload messages in case history was cleared
                            syncMessagesFromStorage();
                        }}
                        onJumpToMessage={(messageId) => {
                            setShowSettings(false);
                            jumpToStoredMessage(messageId);
                        }}
                        onToolHistoryCleared={syncMessagesFromStorage}
                        onDeleteFriend={() => onBack()}
                    />
                </div>,
                wrapperRef.current.parentElement
            )}

            {activeCustomChatPlus && activeCustomChatPlus.presentation === "none" && (
                <div className="chat-custom-app-headless" aria-hidden="true">
                    <CustomAppRunner
                        app={activeCustomChatPlus.app}
                        launchContext={activeCustomChatPlus.launchContext}
                        embedded
                        onClose={() => setActiveCustomChatPlus(null)}
                        onNotice={showChatToast}
                    />
                </div>
            )}

            {activeCustomChatPlus && activeCustomChatPlus.presentation !== "none" && (
                <div
                    className={`chat-custom-app-layer is-${activeCustomChatPlus.presentation}`}
                    role="presentation"
                    onClick={() => setActiveCustomChatPlus(null)}
                >
                    <div
                        className="chat-custom-app-shell"
                        role="dialog"
                        aria-modal="true"
                        aria-label={activeCustomChatPlus.action.label}
                        style={{
                            "--chat-custom-app-panel-height": normalizeCustomPanelHeight(activeCustomChatPlus.action.panelHeight) ?? undefined,
                        } as React.CSSProperties}
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="chat-custom-app-head">
                            <div className="chat-custom-app-title">
                                <span className="chat-custom-app-icon" aria-hidden="true">
                                    {activeCustomChatPlus.app.iconDataUrl ? <img src={activeCustomChatPlus.app.iconDataUrl} alt="" /> : <Blocks size={18} />}
                                </span>
                                <span>{activeCustomChatPlus.action.label}</span>
                            </div>
                            <button
                                type="button"
                                className="chat-custom-app-close"
                                onClick={() => setActiveCustomChatPlus(null)}
                                aria-label="关闭"
                            >
                                <X size={18} strokeWidth={2} />
                            </button>
                        </div>
                        <div className="chat-custom-app-body">
                            <CustomAppForegroundBoundary
                                key={activeCustomChatPlus.app.id}
                                appName={activeCustomChatPlus.app.name}
                                appId={activeCustomChatPlus.app.id}
                                appVersion={activeCustomChatPlus.app.version}
                                manifestId={activeCustomChatPlus.app.manifest?.id}
                                closeLabel="返回聊天"
                                onClose={() => setActiveCustomChatPlus(null)}
                            >
                                <CustomAppRunner
                                    app={activeCustomChatPlus.app}
                                    launchContext={activeCustomChatPlus.launchContext}
                                    embedded
                                    onClose={() => setActiveCustomChatPlus(null)}
                                    onNotice={showChatToast}
                                />
                            </CustomAppForegroundBoundary>
                        </div>
                    </div>
                </div>
            )}

            {/* v1.7.175：线下正文圈选后浮出的「用这段生图」按钮。position:fixed 用视口坐标，
                点它会塌掉原生选区 → selectionchange 会走延迟清空，保证 onClick 先跑。 */}
            {excerptGen && wrapperRef.current && createPortal(
                <button
                    type="button"
                    className="chat-excerpt-gen-btn"
                    style={{
                        left: Math.max(70, Math.min(excerptGen.x, (typeof window !== "undefined" ? window.innerWidth : 375) - 70)),
                        top: Math.max(52, excerptGen.y - 6),
                    }}
                    onPointerDown={(e) => { e.stopPropagation(); }}
                    onClick={() => {
                        const picked = excerptGen;
                        if (excerptClearTimerRef.current) clearTimeout(excerptClearTimerRef.current);
                        setExcerptGen(null);
                        window.getSelection()?.removeAllRanges();
                        void handleCaptureOfflineFrame(picked.turnId, frameShotMode, picked.text);
                    }}
                >
                    <Clapperboard size={14} strokeWidth={2.2} />
                    用这段生图
                </button>,
                wrapperRef.current,
            )}

            {/* Rich Media Input Modals */}
            {richModal === "voice_msg" && (
                <VoiceRecordModal
                    characterId={session.contactId}
                    onSend={(text, audioDataUrl) => {
                        setRichModal(null);
                        sendRichMessage("audio", { label: text }, "", audioDataUrl);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "text_photo" && (
                <TextPhotoModal
                    participants={textPhotoParticipants}
                    defaultSelected={textPhotoDefaultSelected}
                    onGenerate={(p, ids, opts) => handleTextPhotoGenerate(p, ids, undefined, {
                        ...opts,
                        // 线上自拍（单人出镜）才发 GIF；合照/多人/纯场景保持静图
                        animated: loadImageGenerationSettings().sendAnimatedGif && ids.length === 1,
                    })}
                    onSend={handleTextPhotoSend}
                    onSave={handleTextPhotoSave}
                    onClose={() => setRichModal(null)}
                />
            )}
            {realizeOpen && (
                <ContentDialog
                    title="落成真实群"
                    confirmLabel="落成"
                    cancelLabel="取消"
                    onConfirm={() => void handleRealizeConfirm()}
                    onCancel={() => { setRealizeOpen(false); setRealizeBubbles([]); }}
                >
                    <div className="realize-bubble-list">
                        <p className="realize-bubble-tip">以下是从线下剧情里抽出的角色发言，确认后会以对应角色身份发进真实群。可改内容、改发言者，或选「跳过」不导入。</p>
                        {realizeBubbles.length === 0 && <p className="realize-bubble-empty">没有可落成的气泡。</p>}
                        {realizeBubbles.map((b, idx) => (
                            <div className="realize-bubble-row" key={idx}>
                                <div className="realize-bubble-head">
                                    <select
                                        className="realize-bubble-speaker"
                                        value={b.speakerId ?? ""}
                                        onChange={(e) => handleRealizeSpeakerChange(idx, e.target.value)}
                                    >
                                        <option value="">跳过 / 不导入</option>
                                        {realizeRoster.map((r) => (
                                            <option key={r.id} value={r.id}>{r.name}</option>
                                        ))}
                                    </select>
                                    {!b.speakerId && b.speakerName && (
                                        <span className="realize-bubble-unmatched">未匹配成员：{b.speakerName}</span>
                                    )}
                                    <button
                                        type="button"
                                        className="realize-bubble-remove"
                                        aria-label="移除"
                                        onClick={() => handleRealizeRemove(idx)}
                                    >移除</button>
                                </div>
                                <textarea
                                    className="realize-bubble-text ui-textarea"
                                    value={b.line}
                                    onChange={(e) => handleRealizeLineChange(idx, e.target.value)}
                                />
                            </div>
                        ))}
                    </div>
                </ContentDialog>
            )}
            {richModal === "photo" && (
                <PhotoInputModal
                    onSend={(desc, imageDataUrl) => { setRichModal(null); sendRichMessage("image", { label: desc }, "", imageDataUrl); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "gift" && (
                <GiftPickerModal
                    gifts={availableShoppingGifts}
                    isGroup={session.isGroup}
                    recipients={groupCharacters}
                    onSend={(gift, recipient) => {
                        const sent = sendShoppingGiftMessage(gift, recipient);
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "red_packet" && (
                <RedPacketModal
                    mode="red_packet"
                    isGroup={session.isGroup}
                    onSend={(amount, label, count) => {
                        const sent = sendRichMessage("red_packet", { amount, label, status: "pending", count: count || 1 });
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "transfer_target" && session.isGroup && (
                <TransferTargetModal
                    participants={groupCharacters}
                    onSelect={(char) => {
                        setTransferTarget(char);
                        setRichModal("transfer");
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "transfer" && (
                <RedPacketModal
                    mode="transfer"
                    onSend={(amount, label) => {
                        if (session.isGroup && transferTarget) {
                            const sent = sendRichMessage("transfer", {
                                amount, label, status: "pending",
                                senderName: userIdentity?.name || "你",
                                recipientId: transferTarget.id,
                                recipientName: transferTarget.name,
                            });
                            if (sent) {
                                setRichModal(null);
                                setTransferTarget(null);
                            }
                        } else {
                            const sent = sendRichMessage("transfer", { amount, label, status: "pending" });
                            if (sent) setRichModal(null);
                        }
                    }}
                    onClose={() => { setRichModal(null); setTransferTarget(null); }}
                />
            )}
            {richModal === "location" && (
                <LocationInputModal
                    onSend={(loc) => { setRichModal(null); sendRichMessage("location", { label: loc }); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "system_instruction" && (
                <SystemInstructionModal
                    onSend={(text) => {
                        const sent = sendSystemInstruction(text);
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}

            {/* 思维链底部弹窗（Claude app 风格） */}
            {reasoningSheetText !== null && (
                <div
                    className="modal-overlay modal-overlay-bottom"
                    data-ui="modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="思考过程"
                    onClick={() => setReasoningSheetText(null)}
                >
                    <div className="modal-sheet chat-reasoning-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="chat-reasoning-sheet-handle" />
                        <div className="chat-reasoning-sheet-header">
                            <button
                                type="button"
                                className="chat-reasoning-sheet-close"
                                onClick={handleTranslateReasoning}
                                aria-label={reasoningTranslation ? "隐藏译文" : "翻译思考过程"}
                                title={reasoningTranslation ? "隐藏译文" : "翻译思考过程"}
                            >
                                {reasoningTranslating
                                    ? <Loader2 size={18} strokeWidth={2} className="animate-spin" />
                                    : <Languages size={18} strokeWidth={2} {...(reasoningTranslation ? { color: "var(--c-icon-active)" } : {})} />}
                            </button>
                            <span className="chat-reasoning-sheet-title">思考过程</span>
                            <button
                                type="button"
                                className="chat-reasoning-sheet-close"
                                onClick={() => setReasoningSheetText(null)}
                                aria-label="关闭"
                            >
                                <X size={18} strokeWidth={2} />
                            </button>
                        </div>
                        <div className="chat-reasoning-sheet-body">
                            {reasoningTranslateError && (
                                <div className="chat-reasoning-translate-error">{reasoningTranslateError}</div>
                            )}
                            {reasoningTranslation && (
                                <div className="chat-reasoning-view-switch">
                                    {([["zh", "中文"], ["orig", "原文"], ["both", "对照"]] as const).map(([mode, text]) => (
                                        <button
                                            key={mode}
                                            type="button"
                                            className="chat-reasoning-view-btn"
                                            {...(reasoningViewMode === mode ? { "data-active": "" } : {})}
                                            onClick={() => setReasoningViewMode(mode)}
                                        >{text}</button>
                                    ))}
                                </div>
                            )}
                            {reasoningTranslation && reasoningViewMode !== "orig" && (
                                <div className={reasoningViewMode === "both" ? "chat-reasoning-translation" : undefined}>
                                    <BilingualTextBlock text={reasoningTranslation} mode="markdown" defaultExpanded />
                                </div>
                            )}
                            {(reasoningViewMode !== "zh" || !reasoningTranslation) && (
                                <BilingualTextBlock text={reasoningSheetText} mode="markdown" defaultExpanded />
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 线下状态栏浮层（Claude app 风格底部弹窗，与思维链同一套）：点小标签弹出，浮在聊天记录上方。
                状态栏卡片用沙盒 iframe 渲染，只在打开时挂载；未启用状态栏时只显示摘要。 */}
            {statusSheet && (
                <div
                    className="modal-overlay modal-overlay-bottom"
                    data-ui="modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="状态栏"
                    onClick={() => setStatusSheet(null)}
                >
                    <div className="modal-sheet chat-status-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="chat-status-sheet-handle" />
                        <div className="chat-status-sheet-header">
                            <span className="chat-status-sheet-title">状态栏</span>
                            <button
                                type="button"
                                className="chat-status-sheet-close"
                                onClick={() => setStatusSheet(null)}
                                aria-label="关闭"
                            >
                                <X size={18} strokeWidth={2} />
                            </button>
                        </div>
                        <div className="chat-status-sheet-body">
                            {statusSheet.statusRaw
                                ? (statusSheet.render.trim()
                                    ? <CustomStatusFrame html={statusSheet.render} raw={statusSheet.statusRaw} />
                                    : <BilingualTextBlock text={statusSheet.statusRaw} mode="markdown" defaultExpanded />)
                                : null}
                            {statusSheet.summary.trim() && (
                                <div className="chat-status-sheet-summary">
                                    <div className="chat-status-sheet-summary-label">摘要（{statusSheet.summaryTag}）</div>
                                    <BilingualTextBlock text={statusSheet.summary} mode="markdown" defaultExpanded />
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 线下「经典画面」预览：生成成功后弹出，可查看大图 / 下载；这张图已收进线下时光 */}
            {framePreview && (
                <div
                    className="modal-overlay"
                    data-ui="modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="经典画面"
                    onClick={() => setFramePreview(null)}
                >
                    <div className="modal-sheet frame-preview-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="frame-preview-handle" />
                        <div className="frame-preview-header">
                            <span className="frame-preview-title">经典画面</span>
                            <button
                                type="button"
                                className="frame-preview-close"
                                onClick={() => setFramePreview(null)}
                                aria-label="关闭"
                            >
                                <X size={18} strokeWidth={2} />
                            </button>
                        </div>
                        <div className="frame-preview-body">
                            <img className="frame-preview-img" src={framePreview.dataUrl} alt="经典画面" />
                            <textarea
                                className="frame-preview-prompt-edit"
                                value={frameDraft}
                                onChange={(e) => setFrameDraft(e.target.value)}
                                rows={5}
                                placeholder="可在这里调整提示词，再点「重生成」"
                            />
                        </div>
                        <div className="frame-preview-actions">
                            <button
                                type="button"
                                className="ui-btn ui-btn-primary"
                                onClick={() => void handleFrameRegenerate()}
                                disabled={frameRegenerating}
                            >
                                {frameRegenerating ? "生成中…" : "用这段提示词重生成"}
                            </button>
                            <a
                                className="ui-btn"
                                href={framePreview.dataUrl}
                                download={generatedImageFilename(framePreview.prompt, /^data:image\/gif[;,]/i.test(framePreview.dataUrl) ? "image/gif" : "image/png")}
                            >
                                下载这张图
                            </a>
                            <button
                                type="button"
                                className="ui-btn"
                                onClick={() => setFramePreview(null)}
                            >
                                收进这段线下时光
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Red Packet / Transfer Detail Modal */}
            {mediaDetailMsg && (
                <MediaDetailModal
                    msg={mediaDetailMsg}
                    userName={userIdentity?.name || "你"}
                    groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                    onAccept={(updatedMsg, sysText, actionType) => {
                        const walletUpdatedMsg = updatedMsg.role === "assistant"
                            ? creditIncomingMoneyMessage(updatedMsg, actionType)
                            : updatedMsg;
                        setMessages(prev => prev.map(m => m.id === walletUpdatedMsg.id ? walletUpdatedMsg : m));
                        setMediaDetailMsg(null);
                        const claimerN = userIdentity?.name || "你";
                        const ownerN = walletUpdatedMsg.senderName || (walletUpdatedMsg.role === "assistant" ? (character?.name || "对方") : claimerN);
                        const sysMsg = pushChatMessage({
                            sessionId: session.id, role: "user", content: sysText,
                            mediaType: actionType as ChatMessage["mediaType"],
                            ...(session.isGroup ? { mediaData: { claimer: claimerN, owner: ownerN }, senderName: claimerN } : {}),
                        });
                        setMessages(prev => [...prev, sysMsg]);
                    }}
                    onClose={() => setMediaDetailMsg(null)}
                />
            )}

            {editingOfflineTarget && (
                <div className="chat-html-overlay" onClick={() => { setEditingOfflineTarget(null); setEditingOfflineContent(""); }}>
                    <div
                        className="g-card w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">
                                    {editingOfflineTarget.role === "user" ? "编辑线下输入" : "编辑线下回复"}
                                </span>
                                <span className="menu-desc !mt-0">
                                    {editingOfflineTarget.role === "user"
                                        ? "保存后会更新这一轮线下历史"
                                        : "保存后会重新解析 content 和摘要，并更新短期记忆事件流"}
                                </span>
                            </div>
                            <button
                                onClick={() => { setEditingOfflineTarget(null); setEditingOfflineContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingOfflineContent}
                            onChange={(e) => setEditingOfflineContent(e.target.value)}
                            className="w-full min-h-[220px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingOfflineTarget(null); setEditingOfflineContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleOfflineEditSave}
                                disabled={!editingOfflineContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >保存</button>
                        </div>
                    </div>
                </div>
            )}

            {editingMessageId && (
                <div className="chat-html-overlay" onClick={() => { setEditingMessageId(null); setEditingContent(""); }}>
                    <div
                        className="g-card w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">{editingSystemInstruction ? "编辑系统指令" : "编辑消息"}</span>
                                <span className="menu-desc !mt-0">{editingSystemInstruction ? "保存后会按当前位置更新后续上下文" : "保存后会同步更新聊天记录和后续上下文"}</span>
                            </div>
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingContent}
                            onChange={(e) => setEditingContent(e.target.value)}
                            className="w-full min-h-[180px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleEditMessageSave}
                                disabled={!editingContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >保存</button>
                        </div>
                    </div>
                </div>
            )}

            {(editingResponseBatchId || editingResponseRoundId) && (
                <div className="chat-html-overlay" onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}>
                    <div
                        className="g-card w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">编辑本次回复</span>
                                <span className="menu-desc !mt-0">保存后会按新的编辑文本重新拆分这次 AI 回复</span>
                            </div>
                            <button
                                onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingResponseContent}
                            onChange={(e) => setEditingResponseContent(e.target.value)}
                            className="w-full min-h-[220px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleEditResponseSave}
                                disabled={!editingResponseContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >保存</button>
                        </div>
                    </div>
                </div>
            )}

            {cloudDeletePending && (
                <div className="modal-overlay" data-ui="modal" role="alertdialog" aria-modal="true" aria-label="正在删除云端记录">
                    <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
                        <Loader2 size={30} className="animate-spin text-[var(--c-accent)]" />
                        <div className="flex flex-col items-center gap-2 text-center">
                            <h3 className="modal-title">正在删除云端记录</h3>
                            <p className="menu-desc !mt-0">
                                正在删除 {cloudDeletePending.count} 条微信云端记录，请不要关闭页面。
                            </p>
                            <p className="menu-desc !mt-0">
                                超过 {Math.round(WEIXIN_CLOUD_DELETE_TIMEOUT_MS / 1000)} 秒未完成会自动判定失败。
                            </p>
                        </div>
                    </div>
                </div>
            )}

            {imageGenerationFailure && (
                <GeneratedImageErrorDialog
                    message={imageGenerationFailure}
                    onClose={() => setImageGenerationFailure(null)}
                />
            )}

            {/* Chat toast notification (overlay, does not affect layout) */}
            {chatToast && (
                <div className="chat-toast-overlay">
                    <div className="wp-toast chat-toast-floating">
                        {chatToast === "加载音乐中..." ? (
                            <span className="ui-loading-toast-content">
                                <span className="ui-loading-spinner" />
                                <span>{chatToast}</span>
                            </span>
                        ) : chatToast}
                    </div>
                </div>
            )}

        </div >
    );
}
