import React, { useState, useEffect } from "react";
import { Menu } from "antd";
import { QrcodeOutlined } from "@ant-design/icons";
import QRCode from "./QRCode";
import "./index.css";

const menuItems = [
    { key: "qrcode", label: "二维码", icon: <QrcodeOutlined /> },
];

const pageComponents = {
    qrcode: QRCode,
};

function Tools() {
    const [current, setCurrent] = useState("qrcode");

    useEffect(() => {
        const hash = window.location.hash;
        const match = hash.match(/#\/tool\/(\w+)/);
        if (match && pageComponents[match[1]]) {
            setCurrent(match[1]);
        }
    }, []);

    const handleMenuClick = (e) => {
        setCurrent(e.key);
        window.location.hash = `/tool/${e.key}`;
    };

    const CurrentComponent = pageComponents[current] || QRCode;

    return (
        <div className="tools">
            <div className="tools-left">
                <Menu
                    theme="dark"
                    mode="inline"
                    selectedKeys={[current]}
                    onClick={handleMenuClick}
                    items={menuItems}
                />
            </div>
            <div className="tools-right">
                <CurrentComponent />
            </div>
        </div>
    );
}

export default Tools;