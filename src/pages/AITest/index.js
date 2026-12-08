import React, { useState, useEffect, useRef, useCallback } from "react";
import { Select, Spin, message, Modal, Input, Radio } from "antd";
import {
  SendOutlined,
  RobotOutlined,
  CloudServerOutlined,
  PlusOutlined,
  SoundOutlined,
  FileOutlined,
  CloseOutlined,
  BulbOutlined,
  BulbFilled,
  LoadingOutlined,
  AudioOutlined,
  AudioMutedOutlined,
  EditOutlined,
  DeleteOutlined,
  DownOutlined,
} from "@ant-design/icons";
import { useVoice, VoiceSettings } from "./voice";
import { MessageBubble } from "./components";
import { useSendMessage } from "./utils/useSendMessage";
import { isImageModel } from "./utils/imageGeneration";
import "./index.css";

const { Option } = Select;

const TOPICS = [
  { key: "general", label: "通用对话", theme: "auto" },
  { key: "work", label: "工作助理", theme: "light" },
  { key: "study", label: "学习助手", theme: "light" },
  { key: "code", label: "代码助手", theme: "dark" },
  { key: "creative", label: "创意写作", theme: "auto" },
];

// API 地址与 Key 已下沉到代理层（craco.config.js），前端只持有相对路径
const apiOptions = [
  {
    value: "/grok2api/",
    label: "云服务 Grok2API",
    description: "http://186.241.112.70:8000/v1",
  },
  {
    value: "/cliproxyapi/",
    label: "本地 cliproxyapi",
    description: "http://localhost:8317/",
  },
  {
    value: "/localgrok/",
    label: "本地Grok2API",
    description: "http://192.168.31.106:8000/v1",
  },
];

// ===== 多会话管理 =====
const SESSIONS_STORAGE_KEY = "aiTest.sessions.v1";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_SESSION_NAME = "新对话";

const SESSION_TYPES = [
  { key: "chat", label: "对话" },
  { key: "image", label: "生图" },
];

const SESSION_RETENTIONS = [
  { key: "7d", label: "7天" },
  { key: "permanent", label: "永久" },
];

const IMAGE_RETRY_OPTIONS = [1, 2, 3];

const sessionTypeLabel = (type) =>
  SESSION_TYPES.find((t) => t.key === type)?.label || "对话";

// 过滤掉语音/视频类模型（不在对话/生图下拉中展示）
const isVoiceOrVideoModel = (model) =>
  /voice|video/i.test(`${model?.id || ""} ${model?.name || ""}`);

// 对话模型排序：名称含 "chat" 的排前面
const chatModelPriority = (model) =>
  /chat/i.test(`${model?.id || ""} ${model?.name || ""}`) ? 0 : 1;

// 生图模型默认选中：优先含 "lite" 的模型
const pickDefaultImageModel = (list) =>
  list.find((m) => /lite/i.test(`${m?.id || ""} ${m?.name || ""}`)) || list[0];

const sessionRetentionLabel = (retention) =>
  SESSION_RETENTIONS.find((r) => r.key === retention)?.label || "7天";

const createSession = (name, options = {}) => ({
  id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  name: name || DEFAULT_SESSION_NAME,
  type: options.type || "chat",
  retention: options.retention || "7d",
  messages: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
});

const loadSessions = () => {
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const now = Date.now();
    const valid = Array.isArray(list)
      ? list.filter((s) => {
          // 永久保留的会话不自动清理，其余（默认 7 天）过期后自动删除
          if (s.retention === "permanent") return true;
          return now - (s.updatedAt || 0) < SESSION_TTL_MS;
        })
      : [];
    // 全部删除/过期后不再自动创建默认会话，由用户手动新建
    return valid;
  } catch (_) {
    return [];
  }
};

const AITest = () => {
  const [selectedApi, setSelectedApi] = useState(apiOptions?.[0]);
  const [models, setModels] = useState([]);
  const [selectedChatModel, setSelectedChatModel] = useState("");
  const [selectedImageModel, setSelectedImageModel] = useState("");
  const [imageRetryCount, setImageRetryCount] = useState(1);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  const [selectedTopic, setSelectedTopic] = useState(TOPICS[0]);
  const [systemTheme, setSystemTheme] = useState("light");
  const [themeOverride, setThemeOverride] = useState(null);

  const [attachments, setAttachments] = useState([]);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newSessionType, setNewSessionType] = useState("chat");
  const [newSessionRetention, setNewSessionRetention] = useState("7d");

  const [previewImage, setPreviewImage] = useState(null);
  const [renameSession, setRenameSession] = useState(null);
  const [renameValue, setRenameValue] = useState("");

  // 会话数据：list 为全部会话，activeId 为当前会话
  const [sessionData, setSessionData] = useState(() => {
    const list = loadSessions();
    return { list, activeId: list[0]?.id ?? null };
  });

  const sessions = sessionData.list;
  const activeSessionId = sessionData.activeId;
  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0] || null;
  const messages = activeSession?.messages || [];

  const messagesEndRef = useRef(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  const handleSendRef = useRef(null);

  const voice = useVoice({
    onSend: (text) => handleSendRef.current?.(text),
    onFillInput: (text) => setInputValue(text),
  });

  const {
    isRecording,
    voiceChatMode,
    ttsPlayingId,
    ttsVoices,
    selectedTtsVoice,
    setSelectedTtsVoice,
    startVoiceInput,
    toggleVoiceChat,
    handleTTSClick,
    cleanup: voiceCleanup,
    handleAIReplyDone,
  } = voice;

  // 更新当前会话的消息列表（自动在首次出现用户消息时用其内容命名会话）
  const updateActiveSession = useCallback((updater) => {
    setSessionData((prev) => {
      const id = prev.activeId;
      return {
        ...prev,
        list: prev.list.map((s) => {
          if (s.id !== id) return s;
          const nextMessages =
            typeof updater === "function" ? updater(s.messages) : updater;
          let name = s.name;
          if (name === DEFAULT_SESSION_NAME && nextMessages.length > 0) {
            const firstUser = nextMessages.find((m) => m.type === "user");
            if (firstUser?.content) {
              name = firstUser.content.slice(0, 20);
            }
          }
          return { ...s, name, messages: nextMessages, updatedAt: Date.now() };
        }),
      };
    });
  }, []);

  const switchSession = useCallback((id) => {
    setSessionData((prev) => ({ ...prev, activeId: id }));
  }, []);

  const handleNewSession = useCallback(() => {
    setNewSessionType("chat");
    setNewSessionRetention("7d");
    setNewSessionOpen(true);
  }, []);

  const handleCreateSessionOk = useCallback(() => {
    const session = createSession(null, {
      type: newSessionType,
      retention: newSessionRetention,
    });
    setSessionData((prev) => ({ list: [...prev.list, session], activeId: session.id }));
    setNewSessionOpen(false);
  }, [newSessionType, newSessionRetention]);

  const handleDeleteSession = useCallback((id) => {
    Modal.confirm({
      title: "删除会话",
      content: "确定要删除该会话吗？此操作不可恢复。",
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: () => {
        setSessionData((prev) => {
          const list = prev.list.filter((s) => s.id !== id);
          const activeId =
            prev.activeId === id ? (list[0]?.id ?? null) : prev.activeId;
          return { list, activeId };
        });
      },
    });
  }, []);

  const openRename = useCallback((session) => {
    setRenameSession(session);
    setRenameValue(session.name);
  }, []);

  const handleRenameOk = useCallback(() => {
    const name = renameValue.trim();
    if (name && renameSession) {
      setSessionData((prev) => ({
        ...prev,
        list: prev.list.map((s) => (s.id === renameSession.id ? { ...s, name } : s)),
      }));
    }
    setRenameSession(null);
  }, [renameValue, renameSession]);

  const handleDeleteMessage = useCallback(
    (id) => {
      updateActiveSession((prev) => prev.filter((m) => m.id !== id));
    },
    [updateActiveSession]
  );

  const chatModels = models
    .filter((m) => !isImageModel(m.id) && !isVoiceOrVideoModel(m))
    .sort((a, b) => chatModelPriority(a) - chatModelPriority(b));
  const imageModels = models.filter(
    (m) => isImageModel(m.id) && !isVoiceOrVideoModel(m)
  );

  // 根据当前会话类型决定本次请求使用对话模型还是生图模型
  const isImageSession = activeSession?.type === "image";
  const resolvedModel = isImageSession ? selectedImageModel : selectedChatModel;

  const { handleSend, abortControllerRef } = useSendMessage({
    inputValue,
    attachments,
    selectedApi,
    selectedModel: resolvedModel,
    sessionType: activeSession?.type,
    imageRetryCount,
    messages,
    setInputValue,
    setAttachments,
    setIsLoading,
    setMessages: updateActiveSession,
    onReplyDone: handleAIReplyDone,
  });

  handleSendRef.current = handleSend;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = messagesEndRef.current;
    if (!el) return;
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesEndRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBtn(distance > 80);
  }, []);

  useEffect(() => {
    scrollToBottom();
    setShowScrollBtn(false);
  }, [messages, scrollToBottom]);

  useEffect(() => {
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    } catch (_) {
      // 存储失败忽略（隐私模式等）
    }
  }, [sessions]);

  useEffect(() => {
    const darkModeMq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e) => setSystemTheme(e.matches ? "dark" : "light");
    handler(darkModeMq);
    darkModeMq.addEventListener("change", handler);
    return () => {
      darkModeMq.removeEventListener("change", handler);
      abortControllerRef.current?.abort();
      voiceCleanup();
    };
  }, []);

  const resolvedTheme = (() => {
    if (themeOverride) return themeOverride;
    if (selectedTopic.theme === "auto") return systemTheme;
    return selectedTopic.theme;
  })();

  const currentThemeSource = (() => {
    if (themeOverride) return `手动: ${themeOverride === "dark" ? "深色" : "浅色"}`;
    if (selectedTopic.theme === "auto") return `跟随系统(${systemTheme === "dark" ? "深色" : "浅色"})`;
    return `主题预设: ${selectedTopic.theme === "dark" ? "深色" : "浅色"}`;
  })();

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (selectedApi) {
      fetchModels();
    } else {
      setModels([]);
      setSelectedChatModel("");
      setSelectedImageModel("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedApi]);

  const fetchModels = async () => {
    setIsLoadingModels(true);
    try {
      const response = await fetch(`${selectedApi.value}v1/models`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      });
      if (response.ok) {
        const data = await response.json();
        const list = (data.data || []).map((model) => ({
          id: model.id,
          name: model.name || model.id,
        }));
        setModels(list);
        const chat = list
          .filter((m) => !isImageModel(m.id) && !isVoiceOrVideoModel(m))
          .sort((a, b) => chatModelPriority(a) - chatModelPriority(b));
        const img = list.filter((m) => isImageModel(m.id) && !isVoiceOrVideoModel(m));
        setSelectedChatModel((prev) => prev || chat[0]?.id || "");
        setSelectedImageModel((prev) => prev || pickDefaultImageModel(img)?.id || "");
      } else {
        setModels([]);
        message.warning(`获取模型列表失败（HTTP ${response.status}），请检查API服务是否可用`);
      }
    } catch (error) {
      setModels([]);
      message.warning("获取模型列表失败，请检查API服务是否可用");
    } finally {
      setIsLoadingModels(false);
    }
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  };

  const handleApiChange = (value) => {
    const apiOption = apiOptions.find((option) => option.value === value);
    setSelectedApi(apiOption);
    setModels([]);
    setSelectedChatModel("");
    setSelectedImageModel("");
  };

  const handleChatModelChange = (value) => setSelectedChatModel(value);
  const handleImageModelChange = (value) => setSelectedImageModel(value);

  // 下拉打开时若列表为空（此前拉取失败）则自动重试
  const handleModelsDropdownOpen = (open) => {
    if (open && selectedApi && models.length === 0 && !isLoadingModels) {
      fetchModels();
    }
  };

  const autoResize = () => {
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = "auto";
      ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileSelect = (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    const newAttachments = files.map((file) => ({
      name: file.name,
      type: file.type.startsWith("image/") ? "image" : "file",
      url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
      size: file.size,
    }));

    setAttachments((prev) => [...prev, ...newAttachments]);
    message.success(`已添加 ${files.length} 个文件`);
    e.target.value = "";
  };

  const removeAttachment = (index) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent?.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className={`ai-test theme-${resolvedTheme}`}>
      <div className="ai-page-header">
        <div className="ai-title-wrap">
          <h1 className="ai-main-title">AI 对话助手</h1>
          <span className="ai-theme-indicator" title={currentThemeSource}>
            {resolvedTheme === "dark" ? "🌙" : "☀️"}
            {!themeOverride && selectedTopic.theme === "auto" && <span className="theme-auto-tag">自动</span>}
          </span>
          <button
            className={`theme-toggle-btn ${themeOverride ? "overridden" : ""}`}
            onClick={() => {
              if (themeOverride === null) {
                setThemeOverride(resolvedTheme === "dark" ? "light" : "dark");
              } else {
                setThemeOverride(null);
              }
            }}
            title={`${themeOverride ? "点击恢复自动" : "点击切换主题"}\n当前: ${currentThemeSource}`}
          >
            {themeOverride === "dark" || (!themeOverride && resolvedTheme === "dark")
              ? <BulbOutlined />
              : <BulbFilled />}
          </button>
          <div className="mode-badges">
            {voiceChatMode && (
              <span className="mode-badge voice-chat-badge">
                <AudioOutlined /> 语音对话
              </span>
            )}
          </div>
        </div>

        <div className="ai-config-row">
          <div className="config-item">
            <label>主题场景：</label>
            <Select
              value={selectedTopic.key}
              onChange={(val) => {
                const topic = TOPICS.find((t) => t.key === val);
                setSelectedTopic(topic);
                setThemeOverride(null);
              }}
              style={{ width: 160 }}
            >
              {TOPICS.map((t) => (
                <Option key={t.key} value={t.key}>
                  <span>{t.label}</span>
                  <span className="theme-tag">
                    ({t.theme === "auto" ? "跟随系统" : t.theme === "dark" ? "深色" : "浅色"})
                  </span>
                </Option>
              ))}
            </Select>
          </div>

          <div className="config-item">
            <label>API：</label>
            <Select
              value={selectedApi?.value}
              onChange={handleApiChange}
              style={{ width: 240 }}
              placeholder="请选择API服务"
              optionLabelProp="label"
            >
              {apiOptions.map((option) => (
                <Option key={option.value} value={option.value} label={option.label}>
                  <div>{option.label}</div>
                  <div className="option-description">{option.description}</div>
                </Option>
              ))}
            </Select>
          </div>

          {selectedApi && (
            <div className="config-item">
              <label>对话模型：</label>
              <Select
                value={selectedChatModel}
                onChange={handleChatModelChange}
                onOpenChange={handleModelsDropdownOpen}
                style={{ width: 250 }}
                placeholder="请选择对话模型"
                loading={isLoadingModels}
              >
                {chatModels.map((model) => (
                  <Option key={model.id} value={model.id}>
                    {model.name}
                  </Option>
                ))}
              </Select>
            </div>
          )}

          {selectedApi && (
            <div className="config-item">
              <label>生图模型：</label>
              <Select
                value={selectedImageModel}
                onChange={handleImageModelChange}
                onOpenChange={handleModelsDropdownOpen}
                style={{ width: 250 }}
                placeholder="请选择生图模型"
                loading={isLoadingModels}
              >
                {imageModels.map((model) => (
                  <Option key={model.id} value={model.id}>
                    {model.name}
                  </Option>
                ))}
              </Select>
              {isLoadingModels && <Spin size="small" className="loading-spin" />}
            </div>
          )}

          {selectedApi && (
            <VoiceSettings
              voices={ttsVoices}
              value={selectedTtsVoice}
              onChange={setSelectedTtsVoice}
            />
          )}
        </div>
      </div>

      {selectedApi && (selectedChatModel || selectedImageModel) ? (
        <div className="chat-container">
          <aside className="session-sidebar">
            <div className="session-sidebar-header">
              <span className="session-sidebar-title">会话</span>
              <button className="session-new-btn" onClick={handleNewSession} title="新建会话">
                <PlusOutlined />
              </button>
            </div>
            <div className="session-list">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className={`session-item ${s.id === activeSessionId ? "active" : ""}`}
                  onClick={() => switchSession(s.id)}
                >
                  <div className="session-name-wrap">
                    <span className="session-name" title={s.name}>{s.name}</span>
                    <span
                      className={`session-retention-badge ${s.retention === "permanent" ? "permanent" : ""}`}
                      title={
                        s.retention === "permanent"
                          ? "永久保留，仅可手动删除"
                          : "7天后自动删除，也可手动删除"
                      }
                    >
                      {sessionTypeLabel(s.type)}·{sessionRetentionLabel(s.retention)}
                    </span>
                  </div>
                  <div className="session-item-actions">
                    <button
                      className="session-icon-btn"
                      title="重命名"
                      onClick={(e) => {
                        e.stopPropagation();
                        openRename(s);
                      }}
                    >
                      <EditOutlined />
                    </button>
                    <button
                      className="session-icon-btn danger"
                      title="删除"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSession(s.id);
                      }}
                    >
                      <DeleteOutlined />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>

          <div className="chat-main">
            {!activeSession ? (
              <div className="chat-empty chat-empty--full">
                <RobotOutlined className="empty-icon" />
                <p className="empty-title">暂无会话</p>
                <p className="empty-desc">请先新建会话，开始对话或生成图片</p>
                <button className="welcome-btn" onClick={handleNewSession}>
                  <PlusOutlined /> 新建会话
                </button>
              </div>
            ) : (
              <>
                <div className="chat-messages" ref={messagesEndRef} onScroll={handleMessagesScroll}>
              {messages.length === 0 && (
                <div className="chat-empty">
                  <RobotOutlined className="empty-icon" />
                  <p className="empty-title">你好，我是 AI 助手</p>
                  <p className="empty-desc">有什么可以帮你的吗？试试下面的输入框吧～</p>
                </div>
              )}
              {messages.map((item) => (
                <MessageBubble
                  key={item.id}
                  item={item}
                  isTtsPlaying={ttsPlayingId === item.id}
                  onTTSClick={handleTTSClick}
                  onPreview={setPreviewImage}
                  onDelete={handleDeleteMessage}
                />
              ))}
              {isLoading && (
                <div className="loading-message">
                  <LoadingOutlined />
                  <span>AI正在思考...</span>
                </div>
              )}
            </div>

            <div className="chat-footer">
              {showScrollBtn && (
                <button
                  className="scroll-bottom-btn"
                  onClick={() => scrollToBottom(true)}
                  title="回到底部"
                >
                  <DownOutlined />
                </button>
              )}
              {attachments.length > 0 && (
                <div className="attachment-preview">
                  {attachments.map((att, idx) => (
                    <div key={idx} className="attachment-item">
                      {att.type === "image" ? (
                        <img src={att.url} alt={att.name} />
                      ) : (
                        <div className="file-icon"><FileOutlined /></div>
                      )}
                      <span className="attachment-name">{att.name}</span>
                      <button
                        className="attachment-remove"
                        onClick={() => removeAttachment(idx)}
                      >
                        <CloseOutlined />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="quick-actions-bar">
                <button className="quick-action-btn" title="上传图片/文件" onClick={handleUploadClick}>
                  <PlusOutlined />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.doc,.docx,.txt,.json"
                  style={{ display: "none" }}
                  onChange={handleFileSelect}
                />

                {isImageSession && (
                  <div className="retry-selector" title="生图重试次数">
                    <span className="retry-selector-label">重试次数</span>
                    <div className="retry-selector-group">
                      {IMAGE_RETRY_OPTIONS.map((count) => (
                        <button
                          key={count}
                          className={`retry-option ${imageRetryCount === count ? "active" : ""}`}
                          onClick={() => setImageRetryCount(count)}
                        >
                          {count}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="spacer" />

                <button
                  className={`quick-action-btn icon-only voice-btn ${isRecording ? "recording" : ""}`}
                  title={isRecording ? "停止录音" : "语音输入"}
                  onClick={startVoiceInput}
                >
                  <SoundOutlined />
                </button>

                <button
                  className={`quick-action-btn voice-chat-btn ${voiceChatMode ? "active" : ""}`}
                  title={voiceChatMode ? "关闭语音对话" : "开启语音对话模式"}
                  onClick={() => toggleVoiceChat({
                    canStart: () => {
                      if (isLoading) { message.warning("AI 正在回复，请稍候"); return false; }
                      if (!selectedChatModel) { message.warning("请先选择对话模型"); return false; }
                      return true;
                    },
                  })}
                >
                  {voiceChatMode ? <AudioMutedOutlined /> : <AudioOutlined />}
                  <span>{voiceChatMode ? "关闭语音对话" : "语音对话"}</span>
                </button>
              </div>

              <div className="chat-input-wrapper">
                <textarea
                  ref={textareaRef}
                  className="chat-textarea"
                  value={inputValue}
                  onChange={(e) => {
                    setInputValue(e.target.value);
                    autoResize();
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={isRecording ? "正在聆听，请说话..." : "尽管问，带图也行"}
                  disabled={isLoading}
                  rows={1}
                />
                <button
                  className={`send-btn stop-btn ${isLoading ? "active" : ""}`}
                  onClick={handleStop}
                  disabled={!isLoading}
                  title="停止生成"
                  style={{ display: isLoading ? "flex" : "none" }}
                >
                  <CloseOutlined />
                </button>
                <button
                  className={`send-btn ${inputValue.trim() && !isLoading ? "active" : ""}`}
                  onClick={() => handleSend()}
                  disabled={!inputValue.trim() || isLoading}
                  title="发送"
                  style={{ display: isLoading ? "none" : "flex" }}
                >
                  <SendOutlined />
                </button>
              </div>

              <p className="chat-disclaimer">
                内容由AI生成，可能不准确，请仔细甄别
              </p>
            </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="no-selection">
          <CloudServerOutlined style={{ fontSize: 48, color: "var(--text-secondary)" }} />
          <p>{!selectedApi ? "请先选择API服务" : "请选择AI模型"}</p>
        </div>
      )}

      <Modal
        open={!!previewImage}
        footer={null}
        onCancel={() => setPreviewImage(null)}
        width="auto"
        centered
        className="image-preview-modal"
      >
        <img className="image-preview-img" src={previewImage} alt="预览" />
      </Modal>

      <Modal
        open={newSessionOpen}
        title="新建会话"
        okText="创建"
        cancelText="取消"
        onOk={handleCreateSessionOk}
        onCancel={() => setNewSessionOpen(false)}
        destroyOnClose
      >
        <div className="new-session-form">
          <div className="new-session-field">
            <label className="new-session-label">会话类型</label>
            <Radio.Group
              value={newSessionType}
              onChange={(e) => setNewSessionType(e.target.value)}
            >
              {SESSION_TYPES.map((t) => (
                <Radio.Button key={t.key} value={t.key}>
                  {t.label}
                </Radio.Button>
              ))}
            </Radio.Group>
          </div>
          <div className="new-session-field">
            <label className="new-session-label">保留时间</label>
            <Radio.Group
              value={newSessionRetention}
              onChange={(e) => setNewSessionRetention(e.target.value)}
            >
              {SESSION_RETENTIONS.map((r) => (
                <Radio.Button key={r.key} value={r.key}>
                  {r.label}
                </Radio.Button>
              ))}
            </Radio.Group>
            <span className="new-session-hint">
              {newSessionRetention === "permanent"
                ? "永久保留，仅可手动删除"
                : "7天后自动删除，也可手动删除"}
            </span>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!renameSession}
        title="重命名会话"
        okText="确定"
        cancelText="取消"
        onOk={handleRenameOk}
        onCancel={() => setRenameSession(null)}
        destroyOnClose
      >
        <Input
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onPressEnter={handleRenameOk}
          placeholder="请输入会话名称"
          maxLength={40}
          autoFocus
        />
      </Modal>
    </div>
  );
};

export default AITest;