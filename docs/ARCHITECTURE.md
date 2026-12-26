# RealTrixWhale 架构设计 

## 系统全景
```
QQ(NapCat) → bridge(对话/护栏/质检) → api(SHW适配器) → SHW 2.0(记忆大坝)
                  ↑                    ↑
              media(入库管线)     storage(本地缓存)
```

## 模块职责
| 模块 | 职责 |
|---|---|
| `bridge/` | QQ 对话入口：收消息、检索、护栏、发送；角色卡在 `bridge/roles/` |
| `api/` | SHW 适配器（`shw_client.js`）：检索、取描述、取原图 |
| `media/` | 照片入库管线：`album_resolver` 归相册、`shw_ingest` 补 EXIF 入 SHW、`local_index` 本地索引 |
| `data/` | 人工标注与素材：`people_map.json`、`photo_notes.json`、`testframes_v2/` |
| `docs/` | 架构 / 相册规则 / 部署 / 运维 |
| `scripts/` | 启动、健康检查、批量导入 testframe |
| `monitoring/` | 日志轮转 |

> 历史文档里提到的 `demo/`、`tests/`、`storage/`、`plugins/`、`cli/` 目录当前不存在，
> 那些是 CEA / 224 分工时期的规划，已不在本仓库。

## 数据流
1. **对话流**: 用户QQ消息 → bridge解析 → DS生成回答(附SHW检索证据) → 返回QQ
2. **记忆写入流**: 用户发照片/事件 → media管线 → caption生成 → SHW入库 → 索引更新
3. **检索流**: 用户问"上周拍了什么" → bridge → api.shwSearch → SHW四通道检索 → 证据链返回

## 阶段里程碑
- **Week 1**: 检索全通(已达成) + 媒体入库管线alpha + 部署脚本
- **Week 2**: 端到端闭环(发照片→入库→检索→回答) + 监控告警
- **Week 3**: 私域验证(5-10用户) + 插件架构预留

## 关键决策
1. **记忆库位置**: 224起SHW 2.0(同缸local-first)
2. **双记忆并存**: memory.json(快) + SHW(深)
3. **隐私分级**: 记忆本地/对话过QQ/模型可切换本地
4. **模型演进**: DS Flash(原型) → Qwen3.5-Q4KM(产品化)
