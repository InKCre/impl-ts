---
'@inkcre/core': patch
'@inkcre/webext': patch
'@inkcre/ext-bilibili': patch
---

WebExt 直接维护网页采集、正文提取和材料读取。PDF 与 B 站封面使用 Core SDK 提供的按连接选择可写存储和存储池成员的能力，仍按已记录的存储地址读取文件。
