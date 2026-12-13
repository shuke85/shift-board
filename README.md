# 班次看板网页版

这是从 Chrome / Edge 插件 v4.0.23 拆出的独立网页入口。打开站点后直接显示看板，可进入配置、待办、班次概览与备份恢复。

## 使用

- 数据保存在当前浏览器的本机存储中，不会上传到 GitHub。
- 首次使用时，在「配置 → 备份与恢复」选择电脑插件导出的 JSON 备份并导入。
- 在「备份与恢复」中导出 JSON 文件；另一台设备打开本站后，可选择该文件导入。
- 加班登记仅在看板本地保存和统计，不会跳转到业务系统。

## 部署

GitHub Actions 会把仓库根目录发布到 GitHub Pages。首次推送后，在仓库 Settings → Pages 中将 Build and deployment source 设为 GitHub Actions（若尚未启用）。
