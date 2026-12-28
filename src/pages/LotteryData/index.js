import React, { useEffect, useState } from "react";
import { Tabs, Table, Card, Tag, Empty, Space, Button } from "antd";
import { formatNumber } from "../../utils/number";
import "./index.css";

const SSQ_DATA_URL = "/data/ssq.json";

const PRIZE_GRADE_NAMES = {
    1: "一等奖",
    2: "二等奖",
    3: "三等奖",
    4: "四等奖",
    5: "五等奖",
    6: "六等奖",
    7: "派奖",
};

function Ball({ number, type }) {
    return <span className={`lottery-ball lottery-ball-${type}`}>{number}</span>;
}

function RedBalls({ red }) {
    const nums = red ? red.split(",") : [];
    return (
        <Space size={4} wrap>
            {nums.map((num) => (
                <Ball key={num} number={num} type="red" />
            ))}
        </Space>
    );
}

function predictNextDraw(history) {
    const RED_MAX = 33;
    const BLUE_MAX = 16;

    const redFreq = new Array(RED_MAX + 1).fill(0);
    const blueFreq = new Array(BLUE_MAX + 1).fill(0);
    const redLast = new Array(RED_MAX + 1).fill(-1);
    const blueLast = new Array(BLUE_MAX + 1).fill(-1);

    history.forEach((rec, idx) => {
        String(rec.red || "").split(",").map(Number).forEach((n) => {
            if (n >= 1 && n <= RED_MAX) {
                redFreq[n] += 1;
                redLast[n] = idx;
            }
        });
        const b = Number(rec.blue);
        if (b >= 1 && b <= BLUE_MAX) {
            blueFreq[b] += 1;
            blueLast[b] = idx;
        }
    });

    const total = history.length;
    const gapOf = (lastIdx) => (lastIdx === -1 ? total : total - 1 - lastIdx);

    const maxRedFreq = Math.max(...redFreq.slice(1));
    const maxBlueFreq = Math.max(...blueFreq.slice(1));
    const redGap = new Array(RED_MAX + 1).fill(0);
    const blueGap = new Array(BLUE_MAX + 1).fill(0);
    for (let n = 1; n <= RED_MAX; n++) redGap[n] = gapOf(redLast[n]);
    for (let n = 1; n <= BLUE_MAX; n++) blueGap[n] = gapOf(blueLast[n]);
    const maxRedGap = Math.max(...redGap.slice(1));
    const maxBlueGap = Math.max(...blueGap.slice(1));

    const redScore = [];
    for (let n = 1; n <= RED_MAX; n++) {
        redScore.push({
            n,
            freq: redFreq[n],
            gap: redGap[n],
            score: (redFreq[n] / maxRedFreq) * 0.5 + (redGap[n] / maxRedGap) * 0.5,
        });
    }
    redScore.sort((a, b) => b.score - a.score);

    const blueScore = [];
    for (let n = 1; n <= BLUE_MAX; n++) {
        blueScore.push({
            n,
            freq: blueFreq[n],
            gap: blueGap[n],
            score: (blueFreq[n] / maxBlueFreq) * 0.5 + (blueGap[n] / maxBlueGap) * 0.5,
        });
    }
    blueScore.sort((a, b) => b.score - a.score);

    const odd = redScore.filter((x) => x.n % 2 === 1);
    const even = redScore.filter((x) => x.n % 2 === 0);
    const redPicked = [...odd.slice(0, 3), ...even.slice(0, 3)]
        .map((x) => x.n)
        .sort((a, b) => a - b);

    const blue = blueScore[0].n;

    const maxCode = Math.max(...history.map((r) => Number(r.code) || 0));
    const nextCode = String(maxCode + 1);

    return {
        code: nextCode,
        red: redPicked,
        blue,
        sum: redPicked.reduce((s, n) => s + n, 0),
        oddCount: redPicked.filter((n) => n % 2 === 1).length,
        evenCount: redPicked.filter((n) => n % 2 === 0).length,
        hotRed: [...redScore].sort((a, b) => b.freq - a.freq).slice(0, 6).map((x) => x.n).sort((a, b) => a - b),
        coldRed: [...redScore].sort((a, b) => b.gap - a.gap).slice(0, 6).map((x) => x.n).sort((a, b) => a - b),
        hotBlue: [...blueScore].sort((a, b) => b.freq - a.freq).slice(0, 3).map((x) => x.n).sort((a, b) => a - b),
        coldBlue: [...blueScore].sort((a, b) => b.gap - a.gap).slice(0, 3).map((x) => x.n).sort((a, b) => a - b),
    };
}

function ShuangSeQiu() {
    const [data, setData] = useState([]);
    const [loading, setLoading] = useState(false);
    const [prediction, setPrediction] = useState(null);
    const [predicting, setPredicting] = useState(false);

    useEffect(() => {
        setLoading(true);
        fetch(SSQ_DATA_URL)
            .then((res) => res.json())
            .then((res) => {
                setData(res?.result || []);
                setLoading(false);
            })
            .catch(() => setLoading(false));
    }, []);

    const handlePredict = () => {
        if (!data.length) return;
        setPredicting(true);
        setTimeout(() => {
            setPrediction(predictNextDraw(data));
            setPredicting(false);
        }, 300);
    };

    const columns = [
        {
            title: "期号",
            dataIndex: "code",
            key: "code",
            width: 120,
        },
        {
            title: "开奖日期",
            dataIndex: "date",
            key: "date",
            width: 160,
        },
        {
            title: "红球",
            dataIndex: "red",
            key: "red",
            width: 220,
            render: (red) => <RedBalls red={red} />,
        },
        {
            title: "蓝球",
            dataIndex: "blue",
            key: "blue",
            width: 80,
            render: (blue) => <Ball number={blue} type="blue" />,
        },
        {
            title: "销售额",
            dataIndex: "sales",
            key: "sales",
            width: 120,
            render: (sales) => (sales ? formatNumber(Number(sales)) : "-"),
        },
        {
            title: "奖池金额",
            dataIndex: "poolmoney",
            key: "poolmoney",
            width: 120,
            render: (poolmoney) => (poolmoney ? formatNumber(Number(poolmoney)) : "-"),
        },
    ];

    const expandedRowRender = (record) => {
        const grades = record?.prizegrades || [];
        return (
            <div className="lottery-detail">
                {record?.content ? (
                    <div className="lottery-detail-item">
                        <span className="lottery-detail-label">中奖地区</span>
                        <span>{record.content}</span>
                    </div>
                ) : null}
                {record?.prizeSpecialInfo ? (
                    <div className="lottery-detail-item">
                        <span className="lottery-detail-label">特别说明</span>
                        <span>{record.prizeSpecialInfo}</span>
                    </div>
                ) : null}
                <div className="lottery-detail-item">
                    <span className="lottery-detail-label">中奖情况</span>
                    <Space size={[4, 8]} wrap>
                        {grades
                            .filter((grade) => grade?.typenum)
                            .map((grade) => (
                                <Tag key={grade.type} color="blue">
                                    {PRIZE_GRADE_NAMES[grade.type] || "其他"}：{grade.typenum}注，{Number(grade.typemoney).toLocaleString()}元/注
                                </Tag>
                            ))}
                    </Space>
                </div>
            </div>
        );
    };

    return (
        <Card title="双色球开奖数据">
            <Space direction="vertical" size={16} style={{ width: "100%" }}>
                <Button type="primary" onClick={handlePredict} loading={predicting}>
                    预测下一期
                </Button>
                {prediction ? (
                    <Card
                        size="small"
                        title={`预测下一期 · 第 ${prediction.code} 期`}
                        extra={<Tag color="orange">仅供娱乐</Tag>}
                    >
                        <Space direction="vertical" size={12} style={{ width: "100%" }}>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">红球</span>
                                <Space size={4} wrap>
                                    {prediction.red.map((n) => (
                                        <Ball key={n} number={n} type="red" />
                                    ))}
                                </Space>
                            </div>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">蓝球</span>
                                <Ball number={prediction.blue} type="blue" />
                            </div>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">和值 / 奇偶</span>
                                <span>{prediction.sum}（{prediction.oddCount} 奇 {prediction.evenCount} 偶）</span>
                            </div>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">红球热号</span>
                                <span>{prediction.hotRed.join("、")}</span>
                            </div>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">红球冷号</span>
                                <span>{prediction.coldRed.join("、")}</span>
                            </div>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">蓝球热号</span>
                                <span>{prediction.hotBlue.join("、")}</span>
                            </div>
                            <div className="lottery-detail-item">
                                <span className="lottery-detail-label">蓝球冷号</span>
                                <span>{prediction.coldBlue.join("、")}</span>
                            </div>
                        </Space>
                    </Card>
                ) : null}
                <Table
                    rowKey="code"
                    columns={columns}
                    dataSource={data}
                    loading={loading}
                    expandable={{ expandedRowRender }}
                    pagination={{ pageSize: 10, showTotal: (total) => `共 ${total} 期` }}
                />
            </Space>
        </Card>
    );
}

function DaLeTou() {
    return (
        <Card title="大乐透开奖数据">
            <Empty description="暂无大乐透数据" />
        </Card>
    );
}

const tabItems = [
    {
        key: "ssq",
        label: "双色球",
        children: <ShuangSeQiu />,
    },
    {
        key: "dlt",
        label: "大乐透",
        children: <DaLeTou />,
    },
];

function LotteryData() {
    return <Tabs items={tabItems} />;
}

export default LotteryData;
