import React, { useState, useRef, useEffect, useCallback } from "react";
import { message } from "antd";
import VideoPlayer from "./VideoPlayer";
import { LIVE_SOURCE_URL, parseApis, tabs } from "./constants";
import {
  proxyUrl,
  resolveUrl,
  parseM3u,
  formatSize,
  formatDuration,
  probeVideo,
} from "./utils";
import "./index.css";

// 当前列表内非视频扩展名，用于在没有 File.type 时兜底排除非视频文件
const NON_VIDEO_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'mp3', 'wav', 'aac', 'flac', 'm4a', 'ogg', 'wma', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'zip', 'rar', '7z', 'apk'];

function isVideoFile(file) {
  if (file.type) return file.type.startsWith('video/');
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return !NON_VIDEO_EXTS.includes(ext);
}

// ---- IndexedDB 持久化：把视频文件(Blob) + 元信息落盘，刷新后直接重建播放地址 ----
const VIDEO_DB = 'us-video-db';
const VIDEO_STORE = 'videos';

function openVideoDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not supported'));
      return;
    }
    const req = indexedDB.open(VIDEO_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VIDEO_STORE)) {
        db.createObjectStore(VIDEO_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const Video = () => {
  const playerRef = useRef(null);
  const fileInputRef = useRef(null);
  const idCounter = useRef(0);
  // videoId -> Blob（非响应式，避免大 Blob 被 React 代理）
  const localBlobs = useRef(new Map());

  const [selectedParse, setSelectedParse] = useState(0);
  const [activeTab, setActiveTab] = useState('local');
  const [videos, setVideos] = useState([]);
  // 保持最新 videos 引用，供卸载 cleanup 释放 blob 地址使用
  const videosRef = useRef(videos);
  const [currentIndex, setCurrentIndex] = useState(-1);

  const [channels, setChannels] = useState([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [activeChannelUrl, setActiveChannelUrl] = useState('');

  const [parseInput, setParseInput] = useState('');
  const [parseLoading, setParseLoading] = useState(false);

  const liveGroups = (() => {
    const map = new Map();
    for (const c of channels) {
      const g = c.group || '默认';
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(c);
    }
    return Array.from(map.entries()).map(([name, list]) => ({ name, list }));
  })();

  // 当前列表内视频大小合计（即已占用 IndexedDB 的空间，删除列表项即释放）
  const localTotalSize = videos.reduce((sum, v) => sum + (v.size || 0), 0);

  // 写入/覆盖一条记录（含文件本身），探测出时长/缩略图后再次调用以更新元信息
  const saveVideo = async (video, blob) => {
    if (!video || !video.id || !blob) return;
    try {
      const db = await openVideoDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(VIDEO_STORE, 'readwrite');
        tx.objectStore(VIDEO_STORE).put({
          id: video.id,
          name: video.name,
          size: video.size || 0,
          duration: video.duration || 0,
          thumb: video.thumb || '',
          blob
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      });
    } catch (e) {
      // 配额不足/隐私模式等场景写入失败时静默降级，不影响本次播放
      if (e && e.name === 'QuotaExceededError') {
        message.warning('本地存储空间不足，刷新后可能无法直接播放');
      }
    }
  };

  // 删除列表项时同步删除落盘的视频文件，释放空间
  const removeStoredVideo = async (id) => {
    if (!id) return;
    try {
      const db = await openVideoDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(VIDEO_STORE, 'readwrite');
        tx.objectStore(VIDEO_STORE).delete(id);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      });
    } catch (e) {
      // ignore
    }
  };

  // 刷新后从 IndexedDB 恢复列表：为每个存储的 blob 重建 objectURL，点击即可直接播放
  const restoreVideos = useCallback(async () => {
    let records = [];
    try {
      const db = await openVideoDB();
      records = await new Promise((resolve, reject) => {
        const tx = db.transaction(VIDEO_STORE, 'readonly');
        const req = tx.objectStore(VIDEO_STORE).getAll();
        req.onsuccess = () => { db.close(); resolve(req.result || []); };
        req.onerror = () => { db.close(); reject(req.error); };
      });
    } catch (e) {
      records = [];
    }

    // 按 id 的 `时间戳_序号` 恢复原始添加顺序（字符串排序会把 _10 排在 _2 前）
    records.sort((a, b) => {
      const [ta, ca] = String(a.id || '').split('_').map((s) => parseInt(s, 10));
      const [tb, cb] = String(b.id || '').split('_').map((s) => parseInt(s, 10));
      return (ta || 0) - (tb || 0) || (ca || 0) - (cb || 0);
    });

    const restored = [];
    for (const r of records) {
      if (!r || !r.blob || !r.name) continue;
      localBlobs.current.set(r.id, r.blob);
      restored.push({
        id: r.id,
        name: r.name,
        size: r.size || 0,
        duration: r.duration || 0,
        thumb: r.thumb || '',
        url: URL.createObjectURL(r.blob)
      });
    }
    setVideos(restored);
  }, []);

  const playLocal = (index) => {
    const v = videos[index];
    if (!v) return;
    if (!v.url) {
      message.warning('该视频文件已失效，请删除后重新导入');
      return;
    }
    setCurrentIndex(index);
    setActiveChannelUrl('');
    playerRef.current?.play({ url: v.url, name: v.name, kind: 'blob', live: false });
  };

  const handleFiles = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const newVideos = [];
    let added = 0;
    let totalSize = 0;
    for (const file of files) {
      if (!isVideoFile(file)) continue;
      const video = {
        id: `${Date.now()}_${idCounter.current++}`,
        name: file.name,
        size: file.size,
        url: URL.createObjectURL(file),
        duration: 0,
        thumb: ''
      };
      newVideos.push(video);
      localBlobs.current.set(video.id, file);
      // 先立即把文件落盘，再在探测完成后更新时长/缩略图，保证中途刷新也不丢
      saveVideo(video, file);
      probeVideo(video.url, video, () => {
        saveVideo(video, file);
        // 探测完成后把时长/缩略图回写到 React 状态，触发列表刷新
        setVideos((prev) => prev.map((v) => (v.id === video.id ? { ...v, duration: video.duration, thumb: video.thumb } : v)));
      });
      totalSize += file.size || 0;
      added++;
    }

    if (!added) {
      message.warning('请选择视频文件');
      return;
    }

    const firstNewIndex = videos.length;
    setVideos((prev) => [...prev, ...newVideos]);

    // 首次添加（当前无播放）时，直接播放第一个新加入的视频
    if (currentIndex === -1) {
      setCurrentIndex(firstNewIndex);
      setActiveChannelUrl('');
      playerRef.current?.play({ url: newVideos[0].url, name: newVideos[0].name, kind: 'blob', live: false });
    }

    const sizeText = formatSize(totalSize);
    message.success(`已添加 ${added} 个视频，共 ${sizeText}`);
    // 体积较大时提醒：视频已落盘 IndexedDB，删除列表项可释放空间
    if (totalSize > 200 * 1024 * 1024) {
      message.warning(`本次导入体积较大（${sizeText}），已占用本地存储空间，删除列表项可释放`);
    }
  };

  const removeVideo = (index) => {
    const v = videos[index];
    if (!v) return;
    // 删除的正是当前正在播放的视频：先重置播放器，停止播放并清空画面
    if (index === currentIndex) {
      playerRef.current?.reset();
    }
    if (v.url) URL.revokeObjectURL(v.url);
    removeStoredVideo(v.id);
    localBlobs.current.delete(v.id);
    const next = videos.filter((_, i) => i !== index);
    setVideos(next);

    if (!next.length) {
      setCurrentIndex(-1);
    } else if (index === currentIndex) {
      setCurrentIndex(Math.min(index, next.length - 1));
    } else if (index < currentIndex) {
      setCurrentIndex((c) => c - 1);
    }
  };

  const loadChannels = async () => {
    setLiveLoading(true);
    setLiveError('');
    try {
      const res = await fetch(proxyUrl(LIVE_SOURCE_URL));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const list = parseM3u(text);
      setChannels(list);
      if (!list.length) setLiveError('未解析到频道');
    } catch (e) {
      setLiveError('频道列表加载失败：' + (e.message || ''));
    } finally {
      setLiveLoading(false);
    }
  };

  const playChannel = async (ch) => {
    setActiveChannelUrl(ch.url);
    setCurrentIndex(-1);

    if (/\.m3u8($|\?)/i.test(ch.url)) {
      playerRef.current?.play({ url: proxyUrl(ch.url), name: ch.name, kind: 'm3u8', live: true });
      return;
    }

    const r = await resolveUrl(ch.url);
    if (r.kind === 'html') {
      message.error('该频道返回网页，无法播放');
      return;
    }
    playerRef.current?.play({ url: proxyUrl(r.url), name: ch.name, kind: r.kind === 'm3u8' ? 'm3u8' : 'direct', live: true });
  };

  const parsePlay = async () => {
    const input = parseInput.trim();
    if (!input) {
      message.warning('请先粘贴视频链接');
      return;
    }

    setParseLoading(true);
    try {
      const parseUrl = parseApis[selectedParse].url + encodeURIComponent(input);
      const r = await resolveUrl(parseUrl);
      if (r.kind === 'html') {
        message.error('解析接口返回网页，可能已失效');
        return;
      }
      setCurrentIndex(-1);
      setActiveChannelUrl('');
      playerRef.current?.play({ url: proxyUrl(r.url), name: input, kind: r.kind === 'm3u8' ? 'm3u8' : 'direct', live: false });
    } catch (e) {
      message.error('解析失败：' + (e.message || ''));
    } finally {
      setParseLoading(false);
    }
  };

  const directPlay = async () => {
    const input = parseInput.trim();
    if (!input) {
      message.warning('请先粘贴视频链接');
      return;
    }
    if (!/^https?:\/\//i.test(input)) {
      message.warning('请输入完整的 http/https 链接');
      return;
    }

    setParseLoading(true);
    try {
      const r = await resolveUrl(input);
      if (r.kind === 'html') {
        message.error('该链接返回网页，无法直接播放');
        return;
      }
      setCurrentIndex(-1);
      setActiveChannelUrl('');
      playerRef.current?.play({ url: proxyUrl(r.url), name: input, kind: r.kind === 'm3u8' ? 'm3u8' : 'direct', live: false });
    } catch (e) {
      message.error('播放失败：' + (e.message || ''));
    } finally {
      setParseLoading(false);
    }
  };

  const switchTab = (t) => {
    setActiveTab(t.key);
    // 切换 tab 时重置播放器：停止播放并清空缓冲，避免切换后残留旧视频
    playerRef.current?.reset();
    setCurrentIndex(-1);
    setActiveChannelUrl('');
  };

  const onEmptyClick = () => {
    if (activeTab === 'local') fileInputRef.current?.click();
  };

  useEffect(() => {
    restoreVideos();
    loadChannels();
  }, []);

  useEffect(() => {
    videosRef.current = videos;
  });

  useEffect(() => {
    return () => {
      // 离开页面时重置播放器并释放 blob 地址，避免 app/页面缓存越积越大
      playerRef.current?.reset();
      videosRef.current.forEach((v) => {
        if (v.url) URL.revokeObjectURL(v.url);
      });
    };
  }, []);

  return (
    <div className="video-page">
      <header className="video-header">
        <div className="video-header-inner">
          <div className="video-toolbar">
            <span className="video-title">视频播放</span>
          </div>
          <div className="video-tabs">
            {tabs.map((t) => (
              <button
                key={t.key}
                className={`tab${activeTab === t.key ? ' active' : ''}`}
                onClick={() => switchTab(t)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        className="hidden-input"
        accept="video/*"
        multiple
        onChange={handleFiles}
      />

      <div className="video-body">
        <div className="player-wrap">
          <VideoPlayer
            ref={playerRef}
            emptyDesc={activeTab === 'local' ? '点击选择本地视频文件' : '切换到对应标签开始播放'}
            onEmptyClick={onEmptyClick}
          />
        </div>

        <div className="panel">
          {/* 本地 */}
        {activeTab === 'local' && (
          <div className="local-panel">
            <button className="pick-btn" onClick={() => fileInputRef.current?.click()}>＋ 添加本地视频</button>
            {videos.length ? (
              <div className="playlist">
                <div className="playlist-title">播放列表（{videos.length}）</div>
                {videos.map((v, index) => (
                  <div
                    key={v.id}
                    className={`playlist-item${currentIndex === index ? ' active' : ''}`}
                    onClick={() => playLocal(index)}
                  >
                    <div className="thumb">
                      {v.thumb ? <img src={v.thumb} alt="" /> : <span className="thumb-placeholder">🎞️</span>}
                    </div>
                    <div className="meta">
                      <div className="name">{v.name}</div>
                      <div className="info">
                        {formatSize(v.size)}
                        {v.duration ? <span> · {formatDuration(v.duration)}</span> : null}
                      </div>
                    </div>
                    <button className="remove-btn" aria-label="移除" onClick={(e) => { e.stopPropagation(); removeVideo(index); }}>×</button>
                  </div>
                ))}
                <div className="playlist-total">
                  <span>已占用空间：{formatSize(localTotalSize)}</span>
                  <span className="playlist-total-tip">删除列表项清除缓存</span>
                </div>
              </div>
            ) : (
              <div className="hint">还没有本地视频，点击上方按钮选择</div>
            )}
          </div>
        )}

        {/* 直播 */}
        {activeTab === 'live' && (
          <div className="live-panel">
            <div className="panel-bar">
              <span className="panel-title">直播频道</span>
              <button className="refresh-btn" onClick={loadChannels}>{liveLoading ? '加载中…' : '刷新'}</button>
            </div>
            {liveError ? (
              <div className="error-hint">{liveError}</div>
            ) : liveLoading ? (
              <div className="hint">正在加载频道列表…</div>
            ) : !channels.length ? (
              <div className="hint">暂无频道</div>
            ) : (
              <div className="channel-list">
                {liveGroups.map((g) => (
                  <div key={g.name} className="channel-group">
                    <div className="group-title">{g.name}（{g.list.length}）</div>
                    {g.list.map((c) => (
                      <div
                        key={c.url}
                        className={`channel-item${activeChannelUrl === c.url ? ' active' : ''}`}
                        onClick={() => playChannel(c)}
                      >
                        <span className="channel-name">{c.name}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 解析 */}
        {activeTab === 'parse' && (
          <div className="parse-panel">
            <div className="panel-title">在线解析</div>
            <input
              className="parse-input"
              type="text"
              placeholder="粘贴视频链接，例如 https://v.qq.com/..."
              value={parseInput}
              onChange={(e) => setParseInput(e.target.value)}
            />
            <select className="parse-select" value={selectedParse} onChange={(e) => setSelectedParse(Number(e.target.value))}>
              {parseApis.map((p, i) => (
                <option key={i} value={i}>{p.name}</option>
              ))}
            </select>
            <div className="parse-btns">
              <button className="parse-btn primary" disabled={parseLoading} onClick={parsePlay}>
                {parseLoading ? '解析中…' : '接口解析'}
              </button>
              <button className="parse-btn" disabled={parseLoading} onClick={directPlay}>直接播放</button>
            </div>
          </div>
        )}

        </div>
      </div>
    </div>
  );
};

export default Video;