import React, { useState, useRef, useEffect, useImperativeHandle, forwardRef } from "react";
import Hls from "hls.js";
import { message } from "antd";
import { formatTime } from "./utils";

const VideoPlayer = forwardRef(({ emptyDesc = "切换到对应标签开始播放", onEmptyClick }, ref) => {
  const playerAreaRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);

  const [source, setSource] = useState({ url: "", name: "", kind: "", live: false });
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

  const setupPlayer = () => {
    destroyHls();
    const video = videoRef.current;
    const { url, kind } = source;
    if (!video || !url) return;

    if (kind === "m3u8") {
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker: true });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
        hls.on(Hls.Events.ERROR, (e, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            destroyHls();
            message.error("直播流加载失败");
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

  // 供父组件调用：传入 { url, name, kind, live } 开始播放
  const play = (nextSource) => {
    setSource(nextSource || { url: "", name: "", kind: "", live: false });
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setIsMuted(false);
    setIsLoading(true);
  };

  // 停止播放并清空播放器：切换 tab / 离开页面时调用，释放已缓冲的视频数据
  const reset = () => {
    destroyHls();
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
    setSource({ url: "", name: "", kind: "", live: false });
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
          onPlaying={() => setIsLoading(false)}
          onWaiting={() => setIsLoading(true)}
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