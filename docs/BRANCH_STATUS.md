# 仓库分支与文档状态

> 更新日期：2026-11-29
> 本文是分支关系的唯一状态入口；具体开发规范仍以根目录 `CLAUDE.md` 为准。

## 当前分支

| 分支或标签 | 版本 / 提交 | 角色 | 使用规则 |
| --- | --- | --- | --- |
| `yueyou_test` | `v1.1.4+6` | 集成分支 | 新功能、修复和发布材料以这里为基线 |
| `main` | `v1.1.4+6` | GitHub 默认发布分支 | 与 `yueyou_test` 保持快进同步，不引入分叉历史 |
| `codex/prod-03-a-tts-guard` | `cce6ec9` | XIAOYO 产品探索线 | 暂不合并、暂不关闭；包含旧签名泄露历史，禁止直接 merge |
| `archive/miniprogram-2026-11` | `3febbd6` | 微信小程序实验归档 | 只读；不是可发布版本，不进入发布线 |

## 为什么不能合并探索分支

- `yueyou_test` 与 `codex/prod-03-a-tts-guard` 自 `256450f` 后独立演进，相差 380 个文件，预演合并会产生 80 个冲突。
- 探索分支历史包含硬编码 Android 签名凭据的旧提交；发布线已通过历史重写移除这些内容。
- 直接 merge 会把旧泄露提交重新带回发布线，并覆盖发布线已有的隐私、TTS 安全、Go 测试和 CI 修复。

未来若需要迁移 XIAOYO 内容，应从 `yueyou_test` 新建干净分支，只移植文档或经过审查的代码，不得 merge 探索分支历史。

## 实验与历史资料

- XIAOYO 方向资料：[`docs/experiments/xiaoyo/`](experiments/xiaoyo/README.md)。仅保留文档，不代表发布线已实现。
- 微信小程序代码与测试：`archive/miniprogram-2026-11` 分支及同名标签。当前存在启动级 `TypeError`，未真机验证。
- 早期任务清单：[`docs/historical/task.md`](historical/task.md)。
- `session-recovery-*.md` 是私密会话备份，只允许保留在本机，不进入版本库。

## `main` 同步策略

`main` 是 GitHub 默认分支，`yueyou_test` 是集成分支。两者当前保持同一版本和同一提交：

- 日常集成与功能验证在 `yueyou_test` 进行。
- 需要发布时，将 `yueyou_test` 快进到 `main`，不创建分叉 merge commit。
- 禁止强推 `main`；若 `main` 出现独有提交，必须先停止并重新评估同步方式。

## 2026-11-29 文档整理边界

该次只整理文档、归档小程序实验和明确分支角色；没有合并或删除 `codex/prod-03-a-tts-guard`，没有修改发布线业务代码。2026-11-30 的稳定性修复记录见 `DevelopmentPlan/20261130_核心内容与服务稳定性修复.md`。
