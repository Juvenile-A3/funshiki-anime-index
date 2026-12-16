# 诶嘿漫谈部

[访问网站](https://funshiki-anime-index.cn/) · 非官方粉丝项目

从作品出发，寻找泛式动漫杂谈的相关切片，也可以按录播浏览和搜索。本站只提供索引，点击片段会跳转到B站原视频。

12 月 16 日更新后共收录 1,798 部作品、301 期录播和 6,846 个切片。[在 GitHub 阅读更新说明](./CHANGELOG.md) · [在网站查看](https://funshiki-anime-index.cn/about/)

## 本地运行

需要 Node.js 22+，无需安装额外 npm 依赖。

Windows 下双击项目根目录的 `启动网页预览.cmd`，会重新构建发布版并自动打开浏览器。默认地址为 http://127.0.0.1:4180 ，占用时自动尝试 4181–4193，以启动窗口显示的地址为准。该范围避开整理台及早期手机版的本地入口，防止浏览器沿用那些地址的离线页面。请使用启动脚本打开的新地址，不要沿用旧的 4173–4175 预览书签。

保持启动窗口开启；关闭窗口或按 Ctrl+C 停止。修改网页后重新运行。预览直接读取与 GitHub Pages 相同构建流程生成的 `dist/`。

```sh
npm run preview
```

运行 `npm run check` 检查并构建网站，输出目录为 `dist/`。主分支通过 GitHub Actions 部署到 GitHub Pages。

构建时按公开展示范围生成作品页 `/anime/{Bangumi ID}/`、录播页 `/video/{BV号}/`、目录分页和关于页。关闭 JavaScript 后仍可浏览目录、查看时间轴并跳转原视频。旧版 `#/anime/…`、`#/video/…` 等链接由浏览器自动转换，搜索和筛选条件只保留在网址片段中。

规范网址和 `sitemap.xml` 使用 `CNAME` 中的正式域名。构建会同步生成 `robots.txt` 和 `404.html`，无需手动维护页面清单。

## 数据与致谢

感谢泛式、[下播型泛式录播组](https://space.bilibili.com/281341996)、[泛式档案](https://space.bilibili.com/1463485213)与录播视频的轴man，以及 [Bangumi](https://bgm.tv/) 的条目维护者们。

片段索引来自公开整理，作品资料参考 Bangumi。视频、图片及原始整理内容的权利归各自权利人。

## 反馈

发现时轴、作品关联或链接错误，欢迎提交 [Issue](https://github.com/Juvenile-A3/funshiki-anime-index/issues)，或联系[作者B站](https://space.bilibili.com/412633250)。
