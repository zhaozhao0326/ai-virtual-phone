import { kvGet, kvSet, registerDynamicPrefix } from "./kv-db";
import type { CheckPhonePhotoTone } from "./checkphone-config";

// 用户在线下「定格经典画面」生成的真实图片，单独持久化，与查手机相册的 LLM 模拟内容解耦：
// LLM 相册每次刷新整体重生成，但这里的真实照片独立存放、在相册展示时合并进去，刷新不会被冲掉。

const PREFIX = "ai_phone_checkphone_user_photos_";
registerDynamicPrefix(PREFIX);

export const USER_CLASSIC_FRAMES_ALBUM_ID = "user-classic-frames";
export const USER_CLASSIC_FRAMES_ALBUM_TITLE = "经典画面·线下定格";

// 聊天里「生图」时手动点「保存」存下来的图：不发送进聊天，只落进相册的独立相簿。
export const USER_TEXT_PHOTO_ALBUM_ID = "user-text-photo";
export const USER_TEXT_PHOTO_ALBUM_TITLE = "我的生图";

const USER_ALBUM_TITLES: Record<string, string> = {
  [USER_CLASSIC_FRAMES_ALBUM_ID]: USER_CLASSIC_FRAMES_ALBUM_TITLE,
  [USER_TEXT_PHOTO_ALBUM_ID]: USER_TEXT_PHOTO_ALBUM_TITLE,
};

/** 用户真实照片的相簿标题：优先用已知映射，其次用照片上记录的 albumTitle，最后兜底。 */
export function resolveUserAlbumTitle(albumId?: string, fallback?: string): string {
  if (!albumId) return USER_CLASSIC_FRAMES_ALBUM_TITLE;
  return USER_ALBUM_TITLES[albumId] || fallback?.trim() || "我的照片";
}

export type CheckPhoneUserPhoto = {
  id: string;
  characterId: string;
  /** IndexedDB 资源 id（与线下时间线同一图床：chat-asset-storage）。 */
  assetId: string;
  albumId: string;
  albumTitle: string;
  title: string;
  description: string;
  /** 角色口吻的「照片背面留言」：线下定格时导演在同一次调用里顺带写下，无则整张卡片不显示翻转。 */
  backNote?: string;
  shotAtLabel: string;
  locationLabel: string;
  tone: CheckPhonePhotoTone;
  createdAt: string;
};

const MAX_USER_PHOTOS_PER_CHARACTER = 60;

function storageKey(characterId: string): string {
  return `${PREFIX}${characterId}`;
}

/** 相纸样式偏好：true=拍立得（下方白边手写留言），false=原照片。按角色隔离，默认 false。 */
export function loadPhotoPaperStyle(characterId: string): boolean {
  if (typeof window === "undefined" || !characterId) return false;
  try {
    return kvGet(`${PREFIX}paper_style_${characterId}`) === "polaroid";
  } catch {
    return false;
  }
}

export function savePhotoPaperStyle(characterId: string, polaroid: boolean): void {
  if (typeof window === "undefined" || !characterId) return;
  try {
    kvSet(`${PREFIX}paper_style_${characterId}`, polaroid ? "polaroid" : "classic");
  } catch {
    /* best-effort */
  }
}

/** 拍立得纸色默认值：经典奶白（与 CSS 里 .cp-polaroid 背景一致）。 */
export const DEFAULT_PAPER_COLOR = "#fffefd";

/** 拍立得纸色偏好：#RRGGBB，按角色隔离，默认奶白。非法值回退默认，避免污染 CSS。 */
export function loadPhotoPaperColor(characterId: string): string {
  if (typeof window === "undefined" || !characterId) return DEFAULT_PAPER_COLOR;
  try {
    const raw = kvGet(`${PREFIX}paper_color_${characterId}`);
    return raw && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : DEFAULT_PAPER_COLOR;
  } catch {
    return DEFAULT_PAPER_COLOR;
  }
}

export function savePhotoPaperColor(characterId: string, color: string): void {
  if (typeof window === "undefined" || !characterId || !/^#[0-9a-fA-F]{6}$/.test(color)) return;
  try {
    kvSet(`${PREFIX}paper_color_${characterId}`, color);
  } catch {
    /* best-effort */
  }
}

export function loadCheckPhoneUserPhotos(characterId: string): CheckPhoneUserPhoto[] {
  if (typeof window === "undefined" || !characterId) return [];
  try {
    const raw = kvGet(storageKey(characterId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is CheckPhoneUserPhoto =>
        p && typeof p.id === "string" && typeof p.assetId === "string" && typeof p.characterId === "string",
      )
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  } catch {
    return [];
  }
}

export function appendCheckPhoneUserPhoto(photo: CheckPhoneUserPhoto): void {
  if (typeof window === "undefined" || !photo?.characterId || !photo?.assetId) return;
  const key = storageKey(photo.characterId);
  const current = loadCheckPhoneUserPhotos(photo.characterId);
  const next = [photo, ...current.filter((p) => p.id !== photo.id)].slice(0, MAX_USER_PHOTOS_PER_CHARACTER);
  kvSet(key, JSON.stringify(next));
}

export function removeCheckPhoneUserPhoto(characterId: string, photoId: string): void {
  if (typeof window === "undefined" || !characterId) return;
  const current = loadCheckPhoneUserPhotos(characterId);
  const next = current.filter((p) => p.id !== photoId);
  if (next.length === 0) {
    kvSet(storageKey(characterId), JSON.stringify([]));
    return;
  }
  kvSet(storageKey(characterId), JSON.stringify(next));
}
