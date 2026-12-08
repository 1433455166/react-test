import React, { useState } from "react";
import { Menu } from "antd";
import { ReadOutlined, CustomerServiceOutlined, PlayCircleOutlined } from "@ant-design/icons";
import Video from "./Video";
import "./index.css";

const items = [
  { key: "novel", icon: <ReadOutlined />, label: "小说" },
  { key: "music", icon: <CustomerServiceOutlined />, label: "音乐" },
  { key: "video", icon: <PlayCircleOutlined />, label: "视频" }
];

const Media = () => {
  const [activeTab, setActiveTab] = useState("video");

  return (
    <div className="media-page">
      <Menu
        className="media-menu"
        mode="inline"
        theme="dark"
        items={items}
        selectedKeys={[activeTab]}
        onClick={(e) => setActiveTab(e.key)}
      />
      <div className="media-body">
        {activeTab === "video" ? (
          <Video />
        ) : (
          <div className="media-coming">
            <div className="media-coming-icon">🚧</div>
            <div className="media-coming-text">敬请期待</div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Media;