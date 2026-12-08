// 顶部引入
import { createProxyMiddleware } from 'http-proxy-middleware';
import { videoMiddleware } from './videoMiddleware.js';

/* eslint-disable no-unused-vars */
export const webpack = {
  // 保留你原来的 configure 配置
  configure: (webpackConfig, { env, paths }) => {
    // ...你原来的 Sass 配置...
    webpackConfig.resolve.extensions = ['.js', '.jsx', '.ts', '.tsx'];
    return webpackConfig;
  },
};

// AI 接口配置：API 地址与 Key 统一在此处维护，前端只通过相对路径访问，
// 代理转发时自动注入 Authorization 头，前端不再持有任何密钥。
const AI_APIS = [
  {
    path: '/grok2api',
    target: 'http://186.241.112.70:8000',
    apiKey: 'g2a_0c0063f75b69_UMn_ha_dcVyDlxlM3iGrcsWpzc5tp7hH',
  },
  {
    path: '/cliproxyapi',
    target: 'http://localhost:8317',
    apiKey: 'sk-mU8oCBy3Va4vZ0ttpegWaq8dB9eyEsMTvW5ojnPLP3JkKPCG',
  },
  {
    path: '/localgrok',
    target: 'http://192.168.31.106:8000',
    apiKey: 'g2a_5a99e9e12ba3_SdSk2Ua4ijYZVApy-x0eWiAnrn7b-9cK',
  },
];

// devServer 代理配置（必须作为顶层导出，CRACO 才会识别）
export const devServer = {
  setupMiddlewares: (middlewares, devServer) => {
    if (!devServer) {
      throw new Error('webpack-dev-server is not defined');
    }

    // 你自己的后端
    devServer.app.use(
      '/api',
      createProxyMiddleware({
        target: 'http://127.0.0.1:888',
        changeOrigin: true,
        pathRewrite: { '^/api': '' },
      })
    );

    // Grok2API（旧路径，保留兼容）
    devServer.app.use(
      '/v1',
      createProxyMiddleware({
        target: 'http://localhost:8000',
        changeOrigin: true,
      })
    );

    // AI 接口统一代理：注入 Authorization，前端无需携带密钥
    AI_APIS.forEach(({ path, target, apiKey }) => {
      devServer.app.use(
        path,
        createProxyMiddleware({
          target,
          changeOrigin: true,
          pathRewrite: { [`^${path}`]: '' },
          on: {
            proxyReq: (proxyReq) => {
              if (apiKey) {
                proxyReq.setHeader('Authorization', `Bearer ${apiKey}`);
              }
            },
          },
        })
      );
    });

    // 视频代理中间件：/vproxy（通用地址代理，用于直播/解析接口的 m3u8 地址重写）
    devServer.app.use(videoMiddleware);

    return middlewares;
  },
};