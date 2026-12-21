// 视频播放页通用工具：地址代理、类型探测、m3u 解析、格式化等

// 将任意 http/https 地址转成同源代理地址，绕过跨域与混合内容限制
export function proxyUrl(u) {
  return '/vproxy?u=' + encodeURIComponent(u)
}

// 探测目标地址最终类型：跟随重定向，区分 m3u8 / html / 直链
export async function resolveUrl(targetUrl, depth = 0) {
  if (depth > 5) return { url: targetUrl, kind: 'unknown' }
  let res
  try {
    res = await fetch(proxyUrl(targetUrl), { redirect: 'manual' })
  } catch {
    return { url: targetUrl, kind: 'unknown' }
  }

  const status = res.status
  const location = res.headers.get('location')
  const contentType = res.headers.get('content-type') || ''
  if (res.body) res.body.cancel().catch(() => {})

  if (status >= 300 && status < 400 && location) {
    const next = new URL(location, targetUrl).toString()
    return resolveUrl(next, depth + 1)
  }
  if (/mpegurl|m3u8/i.test(contentType)) return { url: targetUrl, kind: 'm3u8' }
  if (/text\/html/i.test(contentType)) return { url: targetUrl, kind: 'html' }
  return { url: targetUrl, kind: 'direct' }
}

// 解析 m3u / 猫影视(TVBox) 频道列表
export function parseM3u(text) {
  const lines = text.split(/\r?\n/)
  const result = []
  let currentGroup = '默认'
  let extinf = null

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue

    // 猫影视/TVBox 分组头：xxx,#genre#
    if (/#genre#/i.test(line)) {
      currentGroup = line.replace(/#genre#/i, '').replace(/[,，\s]+$/g, '').trim() || '默认'
      continue
    }

    // 标准 m3u：#EXTINF 行，地址在下一行
    if (line.startsWith('#EXTINF')) {
      const item = { name: '', logo: '', group: currentGroup }
      const nameMatch = line.match(/,(.*)$/)
      if (nameMatch) item.name = nameMatch[1].trim()
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i)
      if (logoMatch) item.logo = logoMatch[1]
      const groupMatch = line.match(/group-title="([^"]*)"/i)
      if (groupMatch) item.group = groupMatch[1]
      extinf = item
      continue
    }

    if (line.startsWith('#')) continue

    if (extinf) {
      extinf.url = line.split('#')[0].trim()
      result.push(extinf)
      extinf = null
      continue
    }

    // 猫影视/TVBox 频道行：频道名,地址（去掉 #udp://… 之类的组播提示片段）
    const idx = line.indexOf(',')
    if (idx > 0) {
      const name = line.slice(0, idx).trim()
      const url = line.slice(idx + 1).trim().split('#')[0].trim()
      if (url) result.push({ name, url, group: currentGroup, logo: '' })
    }
  }

  return result
}

// 归一化频道名：把「CCTV-1HD」「CCTV1综合」「CCTV1-综合」「东方卫视高清」等不同写法统一成 cctv1 / 东方卫视，便于主源与备用源按名称匹配
export function normalizeChannelName(name) {
  const s = String(name || '').trim()
  if (!s) return ''
  const cctv = s.match(/^cctv[-—_\s]*(\d+)(\+?)(k)?/i)
  if (cctv) {
    return 'cctv' + cctv[1] + (cctv[2] || '') + (cctv[3] ? cctv[3].toLowerCase() : '')
  }
  return s
    .toLowerCase()
    .replace(/[\s\-—_·]+/g, '')
    .replace(/(hd|sd|高清|超高清|标清|超清)$/g, '')
}

// 合并主源与备用源：按归一化频道名给每个主频道附加备用线路，去除与主源重复的地址
export function mergeChannelSources(primary, backup, maxBackup = 6) {
  const backupMap = new Map()
  for (const b of backup || []) {
    const key = normalizeChannelName(b.name)
    if (!key || !b.url) continue
    if (!backupMap.has(key)) backupMap.set(key, [])
    const list = backupMap.get(key)
    if (!list.includes(b.url)) list.push(b.url)
  }
  return (primary || []).map((ch) => {
    const key = normalizeChannelName(ch.name)
    const backups = (backupMap.get(key) || []).filter((u) => u !== ch.url).slice(0, maxBackup)
    return { ...ch, sources: [ch.url, ...backups] }
  })
}

// 文件大小格式化
export function formatSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  return (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB'
}

// 秒 -> 时长文本（本地文件列表展示用）
export function formatDuration(seconds) {
  if (!seconds || !isFinite(seconds)) return ''
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

// 秒 -> 播放器时间文本
export function formatTime(sec) {
  const t = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

// 探测本地视频时长与缩略图（结果写回传入的 video 对象；onDone 在探测结束/失败/超时后回调一次）
export function probeVideo(url, video, onDone) {
  const probe = document.createElement('video')
  probe.preload = 'metadata'
  probe.muted = true
  probe.playsInline = true

  let timer = null
  let done = false
  const release = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    try {
      // 停掉并重置媒体元素，释放解码器与 blob 引用，避免内存被多个探测实例占满
      probe.pause()
      probe.removeAttribute('src')
      probe.load()
    } catch (e) {
      // ignore
    }
    if (typeof onDone === 'function') onDone()
  }
  // 兜底：元数据/seek 一直不触发时，超时强制释放，防止探测实例残留
  timer = setTimeout(release, 8000)

  probe.addEventListener('loadedmetadata', () => {
    if (probe.duration && isFinite(probe.duration)) video.duration = probe.duration
    probe.currentTime = Math.min(0.1, probe.duration || 0.1)
  })
  probe.addEventListener('seeked', () => {
    try {
      const vw = probe.videoWidth
      const vh = probe.videoHeight
      // 按视频原始宽高比生成缩略图，避免竖屏/横屏视频被强行拉伸成固定的 120×68
      let w = 120
      let h = 68
      if (vw && vh) {
        const scale = Math.min(120 / vw, 68 / vh)
        w = Math.max(1, Math.round(vw * scale))
        h = Math.max(1, Math.round(vh * scale))
      }
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      ctx.drawImage(probe, 0, 0, w, h)
      video.thumb = canvas.toDataURL('image/jpeg', 0.6)
    } catch (e) {
      video.thumb = ''
    }
    release()
  })
  probe.addEventListener('error', release)
  probe.src = url
}