# 前端开发与发布约定

## 设计理念与界面规范

- 所有 UI 新增与重构必须遵循 [DESIGN.md](./DESIGN.md)（Quiet Workbench ·「一屏一框」无框层级原则）：弹窗与卡片内部禁止层层嵌套带边框盒子，优先使用 `src/styles/common.scss` 提供的 `.mp-well`、`.mp-selectable-tile`、`.mp-pill-strip` 与 `--mp-hairline` 原语，通过色阶、留白与字重构建清晰层级。

## 发布约定

发布或修改 Release 时，遵循 [.github/release-notes/README.md](.github/release-notes/README.md)。
Release 标题仅为版本号，正文从对应版本的 Markdown 文件读取，只写简洁准确的中文改动列表。
同版本补充改动合并进原列表；不要用自动生成的提交清单替代改动说明。
