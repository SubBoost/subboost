# SubBoost v2.13.0

## 相比 v2.12.0 的主要更新

- **节点表单新增五种协议**。除了 Tailscale，现在还可以用表单添加 WireGuard、SSH、SOCKS5、HTTP(S) 和 Snell 节点。SSH 支持密码或私钥认证。
- **订阅可以创建副本**。在订阅设置中点击“复制订阅”，即可保留原有节点、配置和自动更新间隔。副本有独立链接，修改副本不影响原订阅。
- **代理组可以在客户端隐藏**。使用支持此功能的客户端时，可以隐藏不常手动切换的组，分流规则仍可使用这些组。
- **MRS 规则集识别不再依赖特定路径**。即使链接中没有 `geosite` 或 `geoip`，也能通过文件头区分域名规则和 IP 网段规则。
- **自部署支持从网页更新**。管理员在宿主机启用后，即可从设置页发起后续更新。系统会先备份数据库，更新期间服务可能短暂中断。

### 主要修复

- 修复合并多个订阅源时流量漏算或重复计算的问题。
- 修复同名节点在刷新或改名后，代理组、规则和监听端口可能关联到错误节点的问题。
- 修复刷新页面后模板选择丢失的问题。切换模板可能覆盖自定义规则或规则顺序时，会先提示确认。
- 修复复制 YAML 时原文可能被改动的问题，并更新依赖以修复已知安全问题。

### 升级提示

建议先备份实例，再运行 `subboost update`。已有 YAML 可继续在“粘贴节点”中编辑。要逐项填写新节点，请选择“表单节点”。

## Highlights since v2.12.0

- **Node forms now support five more protocols**. In addition to Tailscale, you can now add WireGuard, SSH, SOCKS5, HTTP(S) and Snell nodes using a form. SSH supports password or private key authentication.
- **You can now duplicate subscriptions**. Choose “Duplicate subscription” in subscription settings to retain the original nodes, configuration and automatic update interval. The copy has its own link, and editing it leaves the original subscription unchanged.
- **You can hide proxy groups in supported clients**. Hide groups you rarely switch manually while keeping them available to routing rules.
- **MRS detection now works with more URLs**. Even when the path contains neither `geosite` nor `geoip`, SubBoost can read the file header to distinguish domain rules from IP range rules.
- **Self-hosted installations support web updates**. Once an administrator enables this feature on the host, future updates can be started from Settings. The system backs up the database first. Service may be interrupted briefly during the update.

### Key fixes

- Fixed missing or double-counted traffic usage when combining subscription sources.
- Fixed cases where refreshing or renaming nodes with identical names could link proxy groups, rules or listener ports to the wrong node.
- Fixed lost template selections after reloading the page. SubBoost now asks for confirmation when switching templates could overwrite custom rules or rule order.
- Fixed cases where copying YAML could alter the original text. Updated dependencies to address known security issues.

### Upgrade notes

Back up your instance before running `subboost update`. Existing YAML remains editable under “Paste nodes”. To add nodes field by field, choose “Form nodes”.
