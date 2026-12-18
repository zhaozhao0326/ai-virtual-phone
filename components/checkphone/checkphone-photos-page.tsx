"use client";

import { useEffect, useMemo, useState } from "react";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import { ChevronLeft, Images, Palette, RefreshCw, Trash2 } from "lucide-react";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import type {
  CheckPhonePhotoAlbum,
  CheckPhonePhotoItem,
  CheckPhonePhotosPayload,
  CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhonePhotos } from "@/lib/checkphone-engine";
import { clearPhoneSnapshot, loadPhoneSnapshot, savePhoneSnapshot } from "@/lib/checkphone-storage";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import {
  DEFAULT_PAPER_COLOR,
  USER_CLASSIC_FRAMES_ALBUM_ID,
  USER_TEXT_PHOTO_ALBUM_ID,
  loadCheckPhoneUserPhotos,
  loadPhotoPaperColor,
  loadPhotoPaperStyle,
  savePhotoPaperColor,
  savePhotoPaperStyle,
  resolveUserAlbumTitle,
  type CheckPhoneUserPhoto,
} from "@/lib/checkphone-user-photos";

type CheckPhonePhotosPageProps = {
  character: Character;
  onBack: () => void;
};

function getToneClass(tone: CheckPhonePhotoItem["tone"]): string {
  return `cp-photo-thumb--${tone}`;
}

// v1.7.174：拍立得纸色预设 + 自由色相。预设偏浅色纸张，手写留言始终可读。
type PaperPreset = { color: string; label: string };
const PAPER_PRESETS: PaperPreset[] = [
  { color: "#fffefd", label: "经典白" },
  { color: "#f6efdc", label: "米黄" },
  { color: "#f9e4e7", label: "樱粉" },
  { color: "#e4eef7", label: "雾蓝" },
  { color: "#e6f0e2", label: "薄荷" },
  { color: "#efe6f6", label: "丁香" },
];

/** HSL 色相轨道 → 浅色纸张 hex（固定低饱和+高亮度，保证手写体可读）。 */
function hueToPaperColor(hue: number): string {
  const s = 0.55;
  const l = 0.92;
  const a = s * Math.min(l, 1 - l);
  const k = (n: number) => (n + hue / 30) % 12;
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

/** 把当前 hex 反推成色相，用于让轨道滑块停在选中色附近（灰度色回退 0）。 */
function colorToHue(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.02) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.round(((h * 60) + 360) % 360);
}

function PhotoPreviewIcon({ icon, large = false }: { icon: string; large?: boolean }) {
  return (
    <div className={`cp-photo-preview-icon ${large ? "cp-photo-preview-icon--large" : ""}`} aria-hidden="true">
      {icon}
    </div>
  );
}

/** 线下「定格」产生的真实照片：从 IndexedDB 懒加载，直接铺满相册格位。 */
function RealPhoto({ assetId, large = false }: { assetId: string; large?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getChatImageFromIndexedDB(assetId).then((dataUrl) => {
      if (!cancelled && dataUrl) setSrc(dataUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [assetId]);
  if (!src) {
    return <div className={`cp-photo-real-loading ${large ? "is-large" : ""}`} aria-hidden="true" />;
  }
  return <img className="cp-photo-real-img" src={src} alt="" loading="lazy" />;
}

export function CheckPhonePhotosPage({ character, onBack }: CheckPhonePhotosPageProps) {
  const [snapshot, setSnapshot] = useState<CheckPhoneSnapshot<CheckPhonePhotosPayload> | null>(null);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [photoFlipped, setPhotoFlipped] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // 相纸样式：true=拍立得（下方白边手写留言），false=原照片（翻背面看留言）。按角色记住，默认原照片。
  const [polaroidStyle, setPolaroidStyle] = useState(false);
  // 拍立得纸色：预设色块 / 彩虹轨道自由选，按角色记住。
  const [paperColor, setPaperColor] = useState<string>(DEFAULT_PAPER_COLOR);
  const [paperPickerOpen, setPaperPickerOpen] = useState(false);
  const [homeSection, setHomeSection] = useState<"featured" | "albums" | "recent">("featured");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "photos", setSnapshot);
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  // 用户在线下「定格经典画面」生成的真实照片（独立于 LLM 模拟相册，刷新不会被冲掉）
  const [userPhotos, setUserPhotos] = useState<CheckPhoneUserPhoto[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setError(null);
    setDebugRawOutput(null);
    setSnapshot(null);
    setSelectedAlbumId(null);
    setSelectedPhotoId(null);
    setHomeSection("featured");
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhonePhotosPayload>(character.id, "photos");
      const ups = loadCheckPhoneUserPhotos(character.id);
      if (cancelled) return;
      setSnapshot(cached);
      setUserPhotos(ups);
      setPolaroidStyle(loadPhotoPaperStyle(character.id));
      setPaperColor(loadPhotoPaperColor(character.id));
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [character.id]);

  async function handleRefresh() {
    if (loading) return;
    setLoading(true);
    setError(null);
    setDebugRawOutput(null);
    const {
      payload,
      summary,
      error: nextError,
      debugRawOutput: nextDebugRawOutput,
    } = await generateCheckPhonePhotos(
      character.id,
      snapshot?.payload ?? null,
      snapshot?.updatedAt,
    );
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhonePhotosPayload> = {
        id: `${character.id}:photos`,
        characterId: character.id,
        appId: "photos",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      await savePhoneSnapshot(nextSnapshot);
      setSnapshot(nextSnapshot);
      setSelectedAlbumId(null);
      setSelectedPhotoId(null);
      setHomeSection("featured");
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setUserPhotos(loadCheckPhoneUserPhotos(character.id));
    setLoading(false);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    await clearPhoneSnapshot(character.id, "photos");
    setSnapshot(null);
    setSelectedAlbumId(null);
    setSelectedPhotoId(null);
    setHomeSection("featured");
    setError(null);
    setDebugRawOutput(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const baseAlbums = useMemo<CheckPhonePhotoAlbum[]>(() => payload?.albums ?? [], [payload]);
  const basePhotos = useMemo<CheckPhonePhotoItem[]>(() => payload?.photos ?? [], [payload]);

  // 线下「定格经典画面」生成的真实照片：独立成一本相簿，合并进相册展示。
  // 与 LLM 模拟相册解耦——刷新相册只会重生成模拟内容，这里的图不会被冲掉。
  const userPhotoItems = useMemo<CheckPhonePhotoItem[]>(
    () => userPhotos.map((p) => ({
      id: p.id,
      albumId: p.albumId || USER_CLASSIC_FRAMES_ALBUM_ID,
      title: p.title,
      shotAtLabel: p.shotAtLabel,
      locationLabel: p.locationLabel,
      description: p.description,
      ...(p.backNote ? { backNote: p.backNote } : {}),
      tone: p.tone,
      previewIcon: "🖼",
      imageAssetId: p.assetId,
    })),
    [userPhotos],
  );
  // 用户真实照片可能来自不同来源（线下定格 / 聊天生图手动保存），按 albumId 各自成册。
  const userAlbums = useMemo<CheckPhonePhotoAlbum[]>(() => {
    if (userPhotos.length === 0) return [];
    const groups = new Map<string, CheckPhoneUserPhoto[]>();
    for (const photo of userPhotos) {
      const albumId = photo.albumId || USER_CLASSIC_FRAMES_ALBUM_ID;
      const bucket = groups.get(albumId);
      if (bucket) bucket.push(photo);
      else groups.set(albumId, [photo]);
    }
    const itemsById = new Map(userPhotoItems.map((item) => [item.id, item]));
    return Array.from(groups.entries()).map(([albumId, groupPhotos]) => {
      const sorted = [...groupPhotos].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      const cover = sorted.map((p) => itemsById.get(p.id)).find(Boolean);
      return {
        id: albumId,
        title: resolveUserAlbumTitle(albumId, sorted[0]?.albumTitle),
        coverPhotoId: cover?.id ?? "",
        count: sorted.length,
        updatedLabel: sorted[0]?.shotAtLabel || "刚刚",
        moodLabel: albumId === USER_TEXT_PHOTO_ALBUM_ID
          ? "在聊天里生成、没有发出去的那些画面"
          : "线下时光里被你亲手定格的瞬间",
      };
    });
  }, [userPhotos, userPhotoItems]);
  const albums = useMemo(
    () => (userAlbums.length ? [...userAlbums, ...baseAlbums] : baseAlbums),
    [userAlbums, baseAlbums],
  );
  const photos = useMemo(
    () => (userPhotoItems.length ? [...userPhotoItems, ...basePhotos] : basePhotos),
    [userPhotoItems, basePhotos],
  );
  const featuredPhoto = useMemo(
    () => photos.find((photo) => photo.id === payload?.featuredPhotoId) ?? photos[0] ?? null,
    [photos, payload?.featuredPhotoId],
  );
  const selectedAlbum = useMemo<CheckPhonePhotoAlbum | null>(
    () => albums.find((album) => album.id === selectedAlbumId) ?? null,
    [albums, selectedAlbumId],
  );
  const selectedPhoto = useMemo<CheckPhonePhotoItem | null>(
    () => photos.find((photo) => photo.id === selectedPhotoId) ?? null,
    [photos, selectedPhotoId],
  );
  const albumPhotos = useMemo(
    () => (selectedAlbum ? photos.filter((photo) => photo.albumId === selectedAlbum.id) : []),
    [photos, selectedAlbum],
  );
  const highlightedPhotos = useMemo(() => photos.slice(0, 4), [photos]);

  // 切换照片时把卡片翻回正面
  useEffect(() => {
    setPhotoFlipped(false);
  }, [selectedPhotoId]);

  const togglePaperStyle = () => {
    setPhotoFlipped(false);
    setPaperPickerOpen(false);
    setPolaroidStyle((prev) => {
      const next = !prev;
      savePhotoPaperStyle(character.id, next);
      return next;
    });
  };

  const applyPaperColor = (color: string) => {
    setPaperColor(color);
    savePhotoPaperColor(character.id, color);
  };

  const handleDownloadPhoto = async () => {
    if (!selectedPhoto?.imageAssetId || downloading) return;
    setDownloading(true);
    try {
      const dataUrl = await getChatImageFromIndexedDB(selectedPhoto.imageAssetId);
      if (!dataUrl) return;
      const { downloadUrl } = await import("@/lib/download-utils");
      const stamp = (selectedPhoto.shotAtLabel || "photo").replace(/[^\w\u4e00-\u9fa5-]/g, "");
      await downloadUrl(dataUrl, `照片_${stamp || "线下定格"}.png`);
    } finally {
      setDownloading(false);
    }
  };

  const backAction = selectedPhoto
    ? () => setSelectedPhotoId(null)
    : selectedAlbum
      ? () => setSelectedAlbumId(null)
      : onBack;

  const subtitle = selectedPhoto
    ? selectedPhoto.locationLabel
    : selectedAlbum
      ? selectedAlbum.title
      : payload?.headerSubtitle || "相册与回忆";

  return (
    <div className="cp-photos-module">
      <header className="cp-browser-appbar cp-browser-appbar--unified">
        <div className="cp-browser-unified-compact">
          <div className="cp-unified-header-left">
            <button type="button" className="cp-unified-btn" onClick={backAction} aria-label="Back">
              <ChevronLeft size={20} strokeWidth={2.5} />
            </button>
          </div>

          <div className="cp-unified-title-stack">
            <div className="cp-unified-title-row">
              <i className="cp-unified-blink"></i>
              <span className="cp-unified-title">{payload?.headerTitle || "相册"}</span>
            </div>
            <div className="cp-unified-subtitle">{subtitle}</div>
          </div>

          <div className="cp-unified-header-right">
            <div className="cp-unified-actions">
              <button
                type="button"
                className={`cp-unified-btn cp-paper-style-btn ${polaroidStyle ? "is-polaroid" : ""}`}
                onClick={togglePaperStyle}
                title={polaroidStyle ? "当前：拍立得相纸（点此切回原照片）" : "当前：原照片（点此切换拍立得相纸）"}
                aria-label="Toggle polaroid paper style"
              >
                <Images size={16} strokeWidth={2.2} />
              </button>
              {polaroidStyle && selectedPhoto && (
                <button
                  type="button"
                  className={`cp-unified-btn cp-paper-color-btn ${paperPickerOpen ? "is-open" : ""}`}
                  onClick={() => setPaperPickerOpen((v) => !v)}
                  title="更换相纸颜色"
                  aria-label="更换相纸颜色"
                >
                  <Palette size={16} strokeWidth={2.2} />
                </button>
              )}
              <button type="button" className="cp-unified-btn" onClick={handleRefresh} disabled={loading} aria-label="Refresh">
                <RefreshCw size={16} strokeWidth={2.5} className={loading ? "cp-spin" : ""} />
              </button>
              <button
                type="button"
                className="cp-unified-btn cp-unified-btn--danger"
                onClick={() => setConfirmClearOpen(true)}
                disabled={loading || !snapshot}
                aria-label="Clear photos snapshot"
              >
                <Trash2 size={16} strokeWidth={2.5} />
              </button>
            </div>
          </div>
        </div>
        
        <div className="cp-unified-status-bar">
          <span className="cp-unified-mini-text">[ SYS.NET : ONLINE ]</span>
          <span className="cp-unified-mini-text">SEC 9 {">"} PORT 443</span>
        </div>
      </header>

      {loading && (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">正在刷新相册</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i><i></i><i></i>
          </span>
        </div>
      )}

      <div className="cp-photos-body">
        {!loaded && <div className="cp-photos-status">Reading frames...</div>}

        {loaded && !payload && userPhotos.length === 0 && !loading && (
          <div className="cp-photos-status cp-empty-copy">
            <p>暂无照片内容</p>
            <span className="cp-photos-hint">点刷新同步相簿和最近照片</span>
          </div>
        )}

        {error ? <CheckPhoneDebugErrorCard error={error} debugRawOutput={debugRawOutput} /> : null}

        {(payload || userPhotos.length > 0) && !selectedAlbum && !selectedPhoto && (
          <div className="cp-photos-scroll">
            <section className="cp-photo-overview-hero">
              <span className="cp-photo-overview-kicker">MOMENTS</span>
              <div className="cp-photo-overview-metrics">
                <span>{albums.length} 个相簿</span>
                <span>{photos.length} 张照片</span>
              </div>
            </section>

            <div className="cp-photo-overview-tabs" role="tablist" aria-label="相册分区">
              {[
                { id: "featured", label: "精选" },
                { id: "albums", label: "相簿" },
                { id: "recent", label: "最近" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`cp-photo-overview-tab ${homeSection === tab.id ? "is-active" : ""}`}
                  onClick={() => setHomeSection(tab.id as "featured" | "albums" | "recent")}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {homeSection === "featured" && featuredPhoto && (
              <section className="cp-photo-feature">
                <div className={`cp-photo-feature-frame ${getToneClass(featuredPhoto.tone)} ${featuredPhoto.imageAssetId ? "is-real" : ""}`}>
                  {featuredPhoto.imageAssetId
                    ? <RealPhoto assetId={featuredPhoto.imageAssetId} large />
                    : <PhotoPreviewIcon icon={featuredPhoto.previewIcon} large />}
                  <div className="cp-photo-feature-caption">
                    <span>{featuredPhoto.shotAtLabel}</span>
                    <h3><CheckPhoneBilingualText text={featuredPhoto.title} tone="photos" /></h3>
                  </div>
                  <button type="button" className="cp-photo-open-hit" onClick={() => setSelectedPhotoId(featuredPhoto.id)} aria-label="Open featured photo" />
                </div>
                <div className="cp-photo-feature-footnote">
                  <span>{featuredPhoto.locationLabel}</span>
                  <b>精选记录</b>
                </div>
                {highlightedPhotos.length > 1 ? (
                  <div className="cp-photo-mini-grid">
                    {highlightedPhotos.slice(1).map((photo) => (
                      <button
                        key={photo.id}
                        type="button"
                        className={`cp-photo-mini-card ${getToneClass(photo.tone)} ${photo.imageAssetId ? "is-real" : ""}`}
                        onClick={() => setSelectedPhotoId(photo.id)}
                      >
                        {photo.imageAssetId
                          ? <RealPhoto assetId={photo.imageAssetId} />
                          : <PhotoPreviewIcon icon={photo.previewIcon} />}
                        <span><CheckPhoneBilingualText text={photo.title} tone="photos" /></span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            )}

            {homeSection === "albums" && (
              <section className="cp-photo-albums">
                <div className="cp-photo-section-title">相簿</div>
                <div className="cp-photo-album-list">
                  {albums.map((album) => {
                    const cover = photos.find((photo) => photo.id === album.coverPhotoId);
                    return (
                      <button key={album.id} type="button" className="cp-photo-album-card" onClick={() => setSelectedAlbumId(album.id)}>
                        <div className={`cp-photo-album-cover ${cover ? getToneClass(cover.tone) : "cp-photo-thumb--mist"}`}>
                          {cover ? <PhotoPreviewIcon icon={cover.previewIcon} /> : null}
                        </div>
                        <div className="cp-photo-album-meta">
                          <div>
                            <span className="cp-photo-album-eyebrow">{album.updatedLabel}</span>
                            <h4><CheckPhoneBilingualText text={album.title} tone="photos" /></h4>
                            <p><CheckPhoneBilingualText text={album.moodLabel} tone="photos" /></p>
                          </div>
                          <div className="cp-photo-album-side">
                            <span>共</span>
                            <b>{album.count}</b>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {homeSection === "recent" && (
              <section className="cp-photo-grid-wrap">
                <div className="cp-photo-section-title">最近照片</div>
                <div className="cp-photo-grid cp-photo-grid--editorial">
                  {photos.slice(0, 12).map((photo, index) => (
                    <button
                      key={photo.id}
                      type="button"
                      className={`cp-photo-grid-item ${getToneClass(photo.tone)} ${index === 0 ? "is-large" : ""} ${photo.imageAssetId ? "is-real" : ""}`}
                      onClick={() => setSelectedPhotoId(photo.id)}
                    >
                      {photo.imageAssetId
                        ? <RealPhoto assetId={photo.imageAssetId} large={index === 0} />
                        : <PhotoPreviewIcon icon={photo.previewIcon} />}
                      <span><CheckPhoneBilingualText text={photo.title} tone="photos" /></span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {(payload || userPhotos.length > 0) && selectedAlbum && !selectedPhoto && (
          <div className="cp-photos-scroll">
            <section className="cp-photo-album-hero">
              <div className="cp-photo-section-title">相簿详情</div>
              <h3><CheckPhoneBilingualText text={selectedAlbum.title} tone="photos" /></h3>
              <p><CheckPhoneBilingualText text={selectedAlbum.moodLabel} tone="photos" /></p>
              <div className="cp-photo-overview-metrics cp-photo-overview-metrics--compact">
                <span>{selectedAlbum.count} 张照片</span>
                <span>{selectedAlbum.updatedLabel}</span>
              </div>
            </section>
            <div className="cp-photo-grid cp-photo-grid--editorial">
              {albumPhotos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  className={`cp-photo-grid-item ${getToneClass(photo.tone)} ${photo.imageAssetId ? "is-real" : ""}`}
                  onClick={() => setSelectedPhotoId(photo.id)}
                >
                  {photo.imageAssetId
                    ? <RealPhoto assetId={photo.imageAssetId} />
                    : <PhotoPreviewIcon icon={photo.previewIcon} />}
                  <span><CheckPhoneBilingualText text={photo.title} tone="photos" /></span>
                </button>
              ))}
            </div>
          </div>
        )}

        {(payload || userPhotos.length > 0) && selectedPhoto && (
          <div className="cp-photos-scroll">
            {polaroidStyle && paperPickerOpen && (
              <div className="cp-paper-picker">
                <div className="cp-paper-picker-title">相纸颜色</div>
                <div className="cp-paper-swatches">
                  {PAPER_PRESETS.map((preset) => (
                    <button
                      key={preset.color}
                      type="button"
                      className={`cp-paper-swatch ${paperColor.toLowerCase() === preset.color.toLowerCase() ? "is-active" : ""}`}
                      style={{ backgroundColor: preset.color }}
                      onClick={() => applyPaperColor(preset.color)}
                      title={preset.label}
                      aria-label={`相纸颜色：${preset.label}`}
                    />
                  ))}
                </div>
                <div className="cp-paper-hue-row">
                  <span className="cp-paper-hue-label">自由调色</span>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={colorToHue(paperColor)}
                    onChange={(e) => applyPaperColor(hueToPaperColor(Number(e.target.value)))}
                    className="cp-paper-hue-track"
                    aria-label="拖动调整相纸颜色"
                  />
                </div>
              </div>
            )}
            <article className="cp-photo-detail">
              {polaroidStyle ? (
                /* 拍立得：照片在下、手写留言在下方宽白边，整张带轻微倾斜与阴影 */
                <div className="cp-polaroid" style={{ backgroundColor: paperColor }}>
                  <div className="cp-polaroid-photo">
                    {selectedPhoto.imageAssetId
                      ? <RealPhoto assetId={selectedPhoto.imageAssetId} large />
                      : <PhotoPreviewIcon icon={selectedPhoto.previewIcon} large />}
                  </div>
                  <div className="cp-polaroid-caption" style={{ background: `linear-gradient(180deg, ${paperColor} 0%, ${paperColor} 100%)` }}>
                    {selectedPhoto.backNote
                      ? <p className="cp-polaroid-handwriting">{selectedPhoto.backNote}</p>
                      : <p className="cp-polaroid-handwriting is-empty">{selectedPhoto.shotAtLabel}</p>}
                    {selectedPhoto.backNote && <div className="cp-polaroid-sign">—— {character.name}</div>}
                  </div>
                </div>
              ) : (
                <div
                  className={`cp-photo-detail-frame ${getToneClass(selectedPhoto.tone)} ${selectedPhoto.imageAssetId ? "is-real" : ""} ${selectedPhoto.backNote ? "cp-photo-flip" : ""} ${photoFlipped ? "is-flipped" : ""}`}
                  onClick={selectedPhoto.backNote ? () => setPhotoFlipped((v) => !v) : undefined}
                  role={selectedPhoto.backNote ? "button" : undefined}
                  tabIndex={selectedPhoto.backNote ? 0 : undefined}
                  onKeyDown={selectedPhoto.backNote ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPhotoFlipped((v) => !v); } } : undefined}
                  aria-label={selectedPhoto.backNote ? (photoFlipped ? "查看照片正面" : "翻到背面看留言") : undefined}
                >
                  <div className="cp-photo-flip-inner">
                    <div className="cp-photo-flip-front">
                      {selectedPhoto.imageAssetId
                        ? <RealPhoto assetId={selectedPhoto.imageAssetId} large />
                        : <PhotoPreviewIcon icon={selectedPhoto.previewIcon} large />}
                    </div>
                    {selectedPhoto.backNote && (
                      <div className="cp-photo-flip-back">
                        <div className="cp-photo-back-paper">
                          <div className="cp-photo-back-kicker">照片背面 · {character.name}</div>
                          <p className="cp-photo-back-note">{selectedPhoto.backNote}</p>
                          <div className="cp-photo-back-sign">—— {character.name}</div>
                        </div>
                        <div className="cp-photo-back-hint">轻点翻回正面</div>
                      </div>
                    )}
                  </div>
                </div>
              )}
              <div className="cp-photo-detail-meta">
                <div className="cp-photo-detail-kicker">{selectedPhoto.shotAtLabel}</div>
                <h3><CheckPhoneBilingualText text={selectedPhoto.title} tone="photos" /></h3>
                <div className="cp-photo-detail-chips">
                  <span className="cp-photo-detail-location">{selectedPhoto.locationLabel}</span>
                  <span>{selectedAlbum?.title ?? "照片"}</span>
                </div>
                <p><CheckPhoneBilingualText text={selectedPhoto.description} tone="photos" /></p>
                <div className="cp-photo-detail-actions">
                  {selectedPhoto.backNote && !polaroidStyle && (
                    <button type="button" className="cp-photo-action-btn" onClick={() => setPhotoFlipped((v) => !v)}>
                      {photoFlipped ? "看照片" : "看背面留言"}
                    </button>
                  )}
                  {selectedPhoto.imageAssetId && (
                    <button type="button" className="cp-photo-action-btn" onClick={handleDownloadPhoto} disabled={downloading}>
                      {downloading ? "保存中…" : "下载照片"}
                    </button>
                  )}
                </div>
              </div>
            </article>
          </div>
        )}
      </div>
      {confirmClearOpen && (
        <ConfirmDialog
          title="清空相册内容？"
          message="确认后会清空当前相册缓存。之后重新刷新时，不会再带入旧相册内容。"
          variant="danger"
          confirmLabel="确认清空"
          cancelLabel="取消"
          onConfirm={handleClear}
          onCancel={() => setConfirmClearOpen(false)}
        />
      )}
    </div>
  );
}
