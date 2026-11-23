# PDF 中文字体

Noto Sans SC，来自 Google Fonts 官方仓库：
https://github.com/google/fonts/tree/main/ofl/notosanssc

下载文件：NotoSansSC[wght].ttf，保存为 NotoSansSC.ttf。
许可见 OFL.txt。运行时使用 Fontkit 选择 400 字重，并由 PDFKit 将使用到的字形嵌入 PDF。不得将完整字体或签字数据暴露为静态公开目录。

Next.js 的 outputFileTracingIncludes 保证服务端部署包含字体；PDFKit 使用 serverComponentsExternalPackages 避免打包时字体文件 URL 被重写。
