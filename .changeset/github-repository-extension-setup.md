---
'@inkcre/core': patch
'@inkcre/web': patch
'@inkcre/ext-bilibili': patch
'@inkcre/ext-caldav': patch
'@inkcre/ext-capture': patch
'@inkcre/ext-github': patch
'@inkcre/ext-local-files': patch
'@inkcre/ext-mail': patch
'@inkcre/ext-memos': patch
'@inkcre/ext-twitter': patch
---

Resolve repository-backed Extension selections, use the matching Python repository during first-party setup, and publish all existing first-party Web Extensions through their repository.

Support both manifest and single-script Module Federation releases from a publisher repository.

Read and update Peer installation choices through the shared Extension record. This requires the `extension-installations-v1` database contract.
