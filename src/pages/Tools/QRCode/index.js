import React, { useRef, useState } from "react";
import { Button, Input, Space, message } from "antd";
import { DownloadOutlined } from "@ant-design/icons";
import { QRCodeCanvas } from "qrcode.react";
import "./index.css";

const QRCodePage = () => {
    const canvasRef = useRef(null);
    const [text, setText] = useState("https://www.baidu.com");
    const [inputValue, setInputValue] = useState("https://www.baidu.com");

    const handleGenerate = () => {
        if (!inputValue.trim()) {
            message.warning("请输入要生成二维码的内容");
            return;
        }
        setText(inputValue.trim());
    };

    const handleDownload = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const url = canvas.toDataURL("image/png");
        const link = document.createElement("a");
        link.href = url;
        link.download = "qrcode.png";
        link.click();
    };

    return (
        <div className="qrcode-page">
            <h2>二维码生成</h2>
            <Space direction="vertical" size="large" style={{ width: "100%" }}>
                <Space wrap>
                    <Input.TextArea
                        placeholder="请输入要生成二维码的内容（网址、文本等）"
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        autoSize={{ minRows: 2, maxRows: 4 }}
                        style={{ width: 360 }}
                    />
                    <Button type="primary" onClick={handleGenerate}>
                        生成二维码
                    </Button>
                </Space>
                <div className="qrcode-result">
                    <QRCodeCanvas
                        ref={canvasRef}
                        value={text}
                        size={256}
                        level="M"
                        marginSize={2}
                        title="二维码"
                    />
                    <Button icon={<DownloadOutlined />} onClick={handleDownload}>
                        下载二维码
                    </Button>
                </div>
            </Space>
        </div>
    );
};

export default QRCodePage;