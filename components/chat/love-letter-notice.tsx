"use client";
/**
 * 聊天内 · 「TA 在小空间里给你写了情书」提示
 *
 * 为什么需要（v1.7.167）：
 * 短笺原本只有「打开情侣空间」时才被扫描入库 —— 角色在聊天里主动写了信，
 * 用户当场是不知道的，得自己想起去点空间才看到。这里补上「写完当场提示一次」。
 *
 * 激活条件（缺一不可，全部满足才会出现）：
 * 1. 情侣空间主题开着（theme.coupleEnabled）；
 * 2. 当前单聊角色正是空间绑定的那一个（coupleCharacterId === characterId）；
 * 3. 不是群聊；
 * 4. 这个会话此刻真的可见（保活但隐藏的会话不许在后台把提示吞掉）。
 * 换言之：没开情侣空间 = 完全不激活，普通角色聊天零打扰。
 *
 * 成本：零额外 LLM 调用、零 token。只对「最新一条角色回复」做一次字符串包含判断，
 * 命中标记才读写 localStorage；一张短笺只会提示一次（announced 标记）。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { CoupleLoveLetter } from "@/components/couple-love-letter";
import { readThemeProfile } from "@/lib/theme-storage";
import { hydrateKvDb } from "@/lib/kv-db";
import { COUPLE_SPACE_UPDATED_EVENT } from "@/lib/couple-space-store";
import {
  ingestAssistantLetters,
  loadLoveLettersFor,
  markLettersAnnounced,
  peekUnannouncedLetters,
  type LoveLetter,
} from "@/lib/love-letters-store";

type Props = {
  /** 这个聊天室此刻是否真的显示在屏幕上（隐藏的保活会话传 false） */
  active: boolean;
  characterId: string;
  characterName: string;
  isGroup: boolean;
  /** 当前会话最新一条角色回复的原始文本（含隐藏标记；没有则传空串） */
  latestAssistantContent: string;
};

/** 提示停留时长：够看见，又不会长期占着输入框上方 */
const AUTO_HIDE_MS = 26_000;

/** 读「当前绑定的那个 TA」；没开情侣空间或没绑人返回 null */
function readCoupleCharId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const profile = readThemeProfile();
    if (!profile.coupleEnabled) return null;
    return profile.coupleCharacterId || null;
  } catch {
    return null;
  }
}

export function ChatLoveLetterNotice({
  active,
  characterId,
  characterName,
  isGroup,
  latestAssistantContent,
}: Props) {
  const [coupleCharId, setCoupleCharId] = useState<string | null>(null);
  const [notice, setNotice] = useState<LoveLetter | null>(null);
  const [open, setOpen] = useState(false);
  const [letters, setLetters] = useState<LoveLetter[]>([]);
  const hideTimerRef = useRef<number | null>(null);
  /** 当前正提示的那一张（同一张不重复弹；重挂载后从库里重新认出来） */
  const shownIdRef = useRef<string | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  // 门禁：主题存储在 IndexedDB 缓存里，首帧可能还没水合 → 水合完再读一次。
  // 之后开关/换绑定人会广播，storage 事件兜住别的标签页。
  useEffect(() => {
    let alive = true;
    const refresh = () => { if (alive) setCoupleCharId(readCoupleCharId()); };
    refresh();
    void hydrateKvDb().then(refresh).catch(() => {});
    window.addEventListener(COUPLE_SPACE_UPDATED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      alive = false;
      window.removeEventListener(COUPLE_SPACE_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const enabled = !isGroup && Boolean(characterId) && coupleCharId === characterId;

  // 换人 / 关掉情侣空间 / 会话隐藏：提示与浮层一并归零，避免串到别的角色身上。
  // 注意：这里【不】标记已提示——用户没看见，下次回来还该提示。
  useEffect(() => {
    if (active && enabled) return;
    clearHideTimer();
    shownIdRef.current = null;
    setNotice(null);
    setOpen(false);
  }, [active, enabled, characterId, clearHideTimer]);

  /** 收起提示并把它记为「已提示过」（这一次真正展示过了） */
  const settleNotice = useCallback(() => {
    const id = shownIdRef.current;
    shownIdRef.current = null;
    clearHideTimer();
    setNotice(null);
    if (id) markLettersAnnounced([id]);
  }, [clearHideTimer]);

  const showLetter = useCallback((letter: LoveLetter, cid: string) => {
    if (shownIdRef.current === letter.id) return;
    shownIdRef.current = letter.id;
    setLetters(loadLoveLettersFor(cid));
    setNotice(letter);
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      const id = shownIdRef.current;
      shownIdRef.current = null;
      setNotice(null);
      if (id) markLettersAnnounced([id]);
    }, AUTO_HIDE_MS);
  }, [clearHideTimer]);

  // 核心：角色这条回复里带了 WRITE_LETTER 标记 → 就地落库 → 取出未提示的短笺 → 弹提示。
  // 放在流式过程中也没有副作用：标记没闭合前解析不出内容，闭合那一刻才真正入库一次。
  useEffect(() => {
    if (!active || !enabled || !characterId) return;
    if (!latestAssistantContent || !latestAssistantContent.includes("WRITE_LETTER")) return;
    ingestAssistantLetters(characterId, latestAssistantContent);
    const fresh = peekUnannouncedLetters(characterId);
    if (fresh.length > 0) showLetter(fresh[0], characterId);
  }, [active, enabled, characterId, latestAssistantContent, showLetter]);

  // 兜底：会话重新可见时，把「已在库里但还没提示过」的短笺补提示一次
  // （例如角色在别的页面聊完、或上一次提示还没来得及看就被切走了）
  useEffect(() => {
    if (!active || !enabled || !characterId) return;
    const fresh = peekUnannouncedLetters(characterId);
    if (fresh.length > 0) showLetter(fresh[0], characterId);
  }, [active, enabled, characterId, showLetter]);

  const openLetter = useCallback(() => {
    const id = shownIdRef.current;
    shownIdRef.current = null;
    clearHideTimer();
    setNotice(null);
    setLetters(loadLoveLettersFor(characterId));
    setOpen(true);
    if (id) markLettersAnnounced([id]);
  }, [characterId, clearHideTimer]);

  return (
    <>
      {notice && !open && (
        <div className="chat-letter-notice" role="status" aria-live="polite">
          <button
            type="button"
            className="chat-letter-notice-main"
            onClick={openLetter}
            aria-label={`${characterName} 在小空间里给你写了情书，去读`}
          >
            <span className="chat-letter-notice-stamp" aria-hidden><Mail size={13} strokeWidth={1.8} /></span>
            <span className="chat-letter-notice-copy">
              <strong>{characterName}</strong> 在小空间里给你写了情书
            </span>
            <span className="chat-letter-notice-go">去看看</span>
          </button>
          <button
            type="button"
            className="chat-letter-notice-close"
            onClick={() => { settleNotice(); }}
            aria-label="先不看"
          >
            ✕
          </button>
        </div>
      )}

      {open && (
        <CoupleLoveLetter
          characterName={characterName}
          letters={letters}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
