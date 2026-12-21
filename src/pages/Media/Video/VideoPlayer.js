import React, { useState, useRef, useEffect, useImperativeHandle, forwardRef } from "react";
import Hls from "hls.js";
import { message } from "antd";
import { formatTime } from "./utils";

// 卡顿超过该时长（毫秒）判定为异常，触发自动切源
const STALL_TIMEOUT = 10000;
// 检测到直播流切换后自动刷新的最小间隔（毫秒），避免频繁重载
const RELOAD_COOLDOWN = 20000;
// 预热：跳过前几次 m3u8 更新，避免首帧装配时误判为「换源」
const WARMUP_UPDATES = 2;

const VideoPlayer = forwardRef(({ emptyDesc = "切换到对应标签开始播放", onEmptyClick }, ref) => {
  const playerAreaRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);

  // 多源冗余：sources 为当前频道的所有备选线路（含主源），sourceIndex 指向当前播放的线路
  const sourcesRef = useRef([]);
  const sourceIndexRef = useRef(0);
  const sourceRef = useRef({ url: "", name: "", kind: "", live: false });
  const fatalCountRef = useRef(0);
  const stallTimerRef = useRef(null);
  const updateCountRef = useRef(0);
  const lastSeqRef = useRef(null);
  const lastPathRef = useRef(null);
  const lastReloadRef = useRef(0);
  const switchingRef = useRef(false);

  const [source, setSource] = useState({ url: "", name: "", kind: "", live: false });
  const [sourceCount, setSourceCount] = useState(0);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const destroyHls = () => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  };

  // 当前应播放的地址：优先取 sources 中 sourceIndex 指向的线路，无备选时回退主源地址
  const currentSourceUrl = () => {
    const arr = sourcesRef.current;
    if (arr.length) return arr[sourceIndexRef.current] || arr[0];
    return sourceRef.current.url;
  };

  const clearStallTimer = () => {
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  // 卡顿超时未恢复（onWaiting 后长时间未 onPlaying），判定为当前线路失效
  const startStallTimer = () => {
    clearStallTimer();
    stallTimerRef.current = setTimeout(() => {
      if (sourceRef.current.live) switchToNextSource();
    }, STALL_TIMEOUT);
  };

  // 重载当前线路（等同手动刷新）；带冷却，避免检测抖动导致频繁重载
  const reloadCurrentSource = () => {
    const now = Date.now();
    if (now - lastReloadRef.current < RELOAD_COOLDOWN) return;
    lastReloadRef.current = now;
    message.info("检测到直播源切换，自动刷新");
    setupPlayer();
  };

  // 切换到下一条备用线路；无备用时重载当前源
  const switchToNextSource = () => {
    if (switchingRef.current) return;
    const arr = sourcesRef.current;
    if (!arr.length || arr.length <= 1) {
      reloadCurrentSource();
      return;
    }
    switchingRef.current = true;
    sourceIndexRef.current = (sourceIndexRef.current + 1) % arr.length;
    const nextUrl = arr[sourceIndexRef.current];
    sourceRef.current = { ...sourceRef.current, url: nextUrl };
    setSourceIndex(sourceIndexRef.current);
    message.info(`${sourceRef.current.name || "直播"} 已自动切换线路 ${sourceIndexRef.current + 1}/${arr.length}`);
    setSource((prev) => ({ ...prev, url: nextUrl }));
  };

  // m3u8 层级突变检测：媒体序号倒退 / 分片路径变化 / 出现 DISCONTINUITY 都说明中转源切换了上游（常见于插广告）
  const onLevelUpdated = (data) => {
    const details = data && data.details;
    if (!details || !Array.isArray(details.fragments) || !details.fragments.length) return;
    updateCountRef.current += 1;
    const frags = details.fragments;
    const first = frags[0];
    const last = frags[frags.length - 1];
    const pathKey = typeof first.url === "string"
      ? (first.url.replace(/^[a-z]+:\/\/[^/]+/i, "").split("/").filter(Boolean)[0] || "")
      : "";
    const lastSn = typeof last.sn === "number" ? last.sn : 0;
    const hasDiscont = typeof first.cc === "number" && typeof last.cc === "number" && first.cc !== last.cc;

    if (updateCountRef.current > WARMUP_UPDATES) {
      const jumpedBack = lastSeqRef.current != null && lastSn < lastSeqRef.current;
      const pathChanged = lastPathRef.current != null && lastPathRef.current !== "" && pathKey !== "" && pathKey !== lastPathRef.current;
      if (hasDiscont || jumpedBack || pathChanged) {
        reloadCurrentSource();
        lastSeqRef.current = lastSn;
        lastPathRef.current = pathKey;
        return;
      }
    }
    lastSeqRef.current = lastSn;
    lastPathRef.current = pathKey;
  };

  const setupPlayer = () => {
    switchingRef.current = false;
    clearStallTimer();
    // 重置检测状态，避免切换/重载后沿用旧判断
    fatalCountRef.current = 0;
    updateCountRef.current = 0;
    lastSeqRef.current = null;
    lastPathRef.current = null;

    destroyHls();
    const video = videoRef.current;
    const url = currentSourceUrl();
    const { kind } = sourceRef.current;
    if (!video || !url) return;

    if (kind === "m3u8") {
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker: true });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
        hls.on(Hls.Events.LEVEL_UPDATED, (_e, data) => onLevelUpdated(data));
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          fatalCountRef.current += 1;

          // 播放列表（主清单/层级）加载或解析失败：说明该线路已不可用（如上游 502、token 过期），立即切源
          if (
            data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
            data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
            data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
            data.details === Hls.ErrorDetails.LEVEL_LOAD_ERROR ||
            data.details === Hls.ErrorDetails.LEVEL_LOAD_TIMEOUT
          ) {
            switchToNextSource();
            return;
          }

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (fatalCountRef.current > 2) { switchToNextSource(); return; }
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            if (fatalCountRef.current > 2) { switchToNextSource(); return; }
            hls.recoverMediaError();
          } else {
            switchToNextSource();
          }
        });
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = url;
        video.play().catch(() => {});
      } else {
        message.error("当前浏览器不支持 HLS 播放");
      }
    } else {
      video.src = url;
      video.play().catch(() => {});
    }
  };

  // 供父组件调用：传入 { url, name, kind, live, sources } 开始播放
  const play = (nextSource) => {
    const src = nextSource || { url: "", name: "", kind: "", live: false };
    const sources = src.live && Array.isArray(src.sources) && src.sources.length ? src.sources : [];
    sourceRef.current = src;
    sourcesRef.current = sources;
    sourceIndexRef.current = 0;
    fatalCountRef.current = 0;
    updateCountRef.current = 0;
    lastSeqRef.current = null;
    lastPathRef.current = null;
    switchingRef.current = false;
    clearStallTimer();

    setSource(src);
    setSourceCount(sources.length);
    setSourceIndex(0);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setIsMuted(false);
    setIsLoading(true);
  };

  // 停止播放并清空播放器：切换 tab / 离开页面时调用，释放已缓冲的视频数据
  const reset = () => {
    destroyHls();
    clearStallTimer();
    const v = videoRef.current;
    if (v) {
      try {
        // 先静音再暂停，确保声音立即停止；不置空 src / 调 load()，避免触发空源 error
        v.muted = true;
        v.pause();
        v.removeAttribute("src");
      } catch (e) {
        /* ignore */
      }
    }
    sourcesRef.current = [];
    sourceIndexRef.current = 0;
    sourceRef.current = { url: "", name: "", kind: "", live: false };
    setSource({ url: "", name: "", kind: "", live: false });
    setSourceCount(0);
    setSourceIndex(0);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setIsMuted(false);
    setIsLoading(false);
  };

  // 供父组件在长耗时操作前手动展示/关闭 loading
  const setLoading = (v) => {
    setIsLoading(!!v);
  };

  useImperativeHandle(ref, () => ({ play, reset, setLoading }));

  // source 变化后，等 video 元素渲染完成再装配播放器
  useEffect(() => {
    if (source.url) {
      setupPlayer();
    }
  }, [source]);

  // 组件卸载时销毁 hls 实例
  useEffect(() => {
    return () => destroyHls();
  }, []);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  };

  const toggleFullscreen = () => {
    const el = playerAreaRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.();
  };

  // 用 JS 状态而非 :fullscreen 伪类：规避全屏样式不生效的问题
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const refreshLive = () => {
    if (!source.url) return;
    setupPlayer();
  };

  const onSeek = (e) => {
    const v = videoRef.current;
    if (!v) return;
    const t = Number(e.target.value);
    setCurrentTime(t);
    v.currentTime = t;
  };

  const onVideoPlay = () => setIsPlaying(true);
  const onVideoPause = () => setIsPlaying(false);
  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (v) setCurrentTime(v.currentTime);
  };
  const onLoadedMeta = () => {
    const v = videoRef.current;
    if (v && isFinite(v.duration)) setDuration(v.duration);
  };
  const onDurationChange = () => {
    const v = videoRef.current;
    if (v && isFinite(v.duration)) setDuration(v.duration);
  };
  const onVideoError = () => {
    setIsLoading(false);
    // reset 清空 src 后 media 元素可能派发空源 error，此时 source.url 已为空，忽略以免误弹提示
    if (!source.url) return;
    message.error("视频加载失败，请检查地址是否有效");
  };

  return (
    <div
      ref={playerAreaRef}
      className={`player-area${isFullscreen ? " fullscreen-active" : ""}`}
    >
      {source.url ? (
        <video
          ref={videoRef}
          className="video-element"
          autoPlay
          playsInline
          onClick={togglePlay}
          onPlay={onVideoPlay}
          onPause={onVideoPause}
          onPlaying={() => { setIsLoading(false); clearStallTimer(); }}
          onWaiting={() => { setIsLoading(true); startStallTimer(); }}
          onTimeUpdate={onTimeUpdate}
          onLoadedMetadata={onLoadedMeta}
          onDurationChange={onDurationChange}
          onError={onVideoError}
        />
      ) : (
        <div className="empty-player" onClick={onEmptyClick}>
          <div className="empty-icon">🎬</div>
          <p className="empty-title">还没有视频</p>
          <p className="empty-desc">{emptyDesc}</p>
        </div>
      )}

      {isLoading && (
        <div className="video-loading">
          <div className="loading-spinner"></div>
          <span className="loading-text">加载中…</span>
        </div>
      )}

      {source.url && (
        <div className="control-bar" onClick={(e) => e.stopPropagation()}>
          <button className="ctrl-btn" aria-label="播放/暂停" onClick={togglePlay}>
            {isPlaying ? "⏸" : "▶"}
          </button>

          {source.live ? (
            <>
              <span className="live-badge">LIVE</span>
              <span className="ctrl-name">{source.name}</span>
              {sourceCount > 1 && (
                <span className="line-badge">线路 {sourceIndex + 1}/{sourceCount}</span>
              )}
            </>
          ) : (
            <>
              <span className="ctrl-time">{formatTime(currentTime)}</span>
              <input
                type="range"
                className="seek-bar"
                min={0}
                max={duration || 0}
                step="0.1"
                value={currentTime}
                onChange={onSeek}
              />
              <span className="ctrl-time">{formatTime(duration)}</span>
            </>
          )}

          {source.live && (
            <button className="ctrl-btn" aria-label="刷新直播" onClick={refreshLive}>
              ⟳
            </button>
          )}
          <button className="ctrl-btn" aria-label="静音" onClick={toggleMute}>
            {isMuted ? "🔇" : "🔊"}
          </button>
          <button className="ctrl-btn" aria-label="全屏" onClick={toggleFullscreen}>
            ⛶
          </button>
        </div>
      )}
    </div>
  );
});

export default VideoPlayer;