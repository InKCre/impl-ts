---
'@inkcre/core': patch
'@inkcre/web': patch
'@inkcre/ext-github': patch
'@inkcre/ext-bilibili': patch
'@inkcre/ext-mail': patch
'@inkcre/ext-twitter': patch
---

图谱和检索结果可按需读取预览。GitHub、B 站、Twitter 和邮件减少关联内容读取，文件大小优先使用已有元数据。旧扩展仍可用完整内容渲染预览。关键词检索独立解析展示信息，避免替换屏幕上仍在使用的预览。图谱和语义列表各自管理卡片资源，卡片移除时释放图片和视频预览地址。

邮件预览和阅读不再占用全局解析器缓存。补取附件后，正文图片与附件链接共用一次读取结果，关闭邮件时释放相关资源。
