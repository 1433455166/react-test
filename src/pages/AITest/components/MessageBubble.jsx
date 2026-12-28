import {
  FileOutlined,
  UserOutlined,
  RobotOutlined,
  DownloadOutlined,
  CopyOutlined,
  DeleteOutlined,
  EyeOutlined,
} from "@ant-design/icons";
import { Avatar, message } from "antd";
import { MarkdownView } from "./MarkdownView";
import { TTSToggle } from "../voice";

export const MessageBubble = ({
  item,
  isTtsPlaying,
  onTTSClick,
  onPreview,
  onDelete,
}) => {
  const isUser = item.type === "user";

  const handleCopy = async (text) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (!ok) throw new Error("copy failed");
      }
      message.success("已复制");
    } catch (e) {
      message.error("复制失败");
    }
  };

  const handleDownload = (url, index) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = `ai-image-${item.id}-${index}.png`;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className={`message-item ${item.type}`}>
      <Avatar
        icon={isUser ? <UserOutlined /> : <RobotOutlined />}
        className={`avatar ${item.type}`}
      />
      <div className="message-content">
        {isUser ? (
          <div className="message-text">
            {item.attachments && item.attachments.length > 0 && (
              <div className="msg-attachments">
                {item.attachments.map((att, idx) => (
                  <div key={idx} className="msg-attachment">
                    {att.type === "image" ? (
                      <img
                        src={att.url}
                        alt={att.name}
                        onClick={() => onPreview?.(att.url)}
                      />
                    ) : (
                      <div className="file-attachment">
                        <FileOutlined />
                        <span>{att.name}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {item.content && <span>{item.content}</span>}
          </div>
        ) : (
          <>
            {item.images && item.images.length > 0 && (
              <div className="ai-generated-images">
                {item.images.map((imgUrl, idx) => (
                  <div key={idx} className="ai-image-wrapper">
                    <img
                      src={imgUrl}
                      alt={`AI生成图片 ${idx + 1}`}
                      onClick={() => onPreview?.(imgUrl)}
                    />
                    <div className="ai-image-actions">
                      <button
                        className="ai-image-btn"
                        onClick={() => onPreview?.(imgUrl)}
                        title="预览大图"
                      >
                        <EyeOutlined /> 预览
                      </button>
                      <button
                        className="ai-image-btn"
                        onClick={() => handleDownload(imgUrl, idx)}
                        title="下载图片"
                      >
                        <DownloadOutlined /> 下载
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {item.content && <MarkdownView content={item.content} />}
          </>
        )}

        <div className="message-actions">
          <div className="message-time">
            <span>{item.timestamp}</span>
          </div>
          <div className="msg-action-btns">
            {item.content ? (
              <button
                className="msg-copy-btn"
                onClick={() => handleCopy(item.content)}
                title="复制"
              >
                <CopyOutlined />
              </button>
            ) : null}
            {!isUser && (
              <TTSToggle
                item={item}
                isPlaying={isTtsPlaying}
                onTTSClick={onTTSClick}
              />
            )}
            <button
              className="msg-delete-btn"
              onClick={() => onDelete?.(item.id)}
              title="删除"
            >
              <DeleteOutlined />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};