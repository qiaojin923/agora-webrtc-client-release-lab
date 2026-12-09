# GitHub Release 制品批次

此目录不再保存每版本发布 manifest。普通发布使用 GitHub Release 资产：

- SHA256SUMS
- 一个或多个 Jenkins 已验收的 .tgz

Actions 从 Release 下载并验证这些文件。GitHub Release tag 只标识批次，不代表 npm 包版本；npm 包名和版本来自 tgz 内 package.json。
