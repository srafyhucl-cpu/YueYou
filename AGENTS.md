# 阅游开发代理入口

本项目唯一权威开发规范为 [`CLAUDE.md`](CLAUDE.md)。开始任务前必须完整阅读。

## 仓库基线

- 发布与集成分支：`yueyou_test`，当前版本 `v1.1.3+5`。
- `main` 是较旧的 `v1.1.1+3` 分支，不是当前发布基线。
- `codex/prod-03-a-tts-guard` 是历史探索分支，包含旧签名泄露历史，**禁止直接合并**。
- `archive/*` 是只读归档分支或标签，不属于发布线。
- 完整说明见 [`docs/BRANCH_STATUS.md`](docs/BRANCH_STATUS.md)。

## 收口要求

1. 先检查 `DevelopmentPlan/` 下当日任务文件；没有则新建，同一天只保留一个汇总文件。
2. 完成任务后更新 `development_log.md`，并按需更新 `README.md`。
3. 提交信息使用中文 Conventional Commits，例如 `docs(repo): 整理分支状态说明`。
4. 提交后推送当前工作分支；不要强推默认分支，不要删除分支除非得到负责人明确确认。
5. 禁止提交 `session-recovery-*.md`、真实密钥、签名文件或本机私密配置。
