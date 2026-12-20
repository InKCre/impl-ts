---
'@inkcre/core': patch
'@inkcre/web': patch
---

Web Peer 的设备页和扩展页共用设备与在线状态查询。新增 ExtensionModel.listWithInstallations()，一次读取共享配置和各设备的安装记录。Peer.saveName() 支持直接传入新名称。
