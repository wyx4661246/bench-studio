# DeepSeek 网关接入

本示例连接 New API 的 OpenAI 兼容聊天接口。岗位仍使用同栈的任务包和审批流程，适配器通过 JSONL 返回岗位交付。

## 启动与连接

用仓库要求的 Node 22 启动服务。若使用 nvm，先在仓库根目录执行 `nvm use`。在 zsh 中输入以下命令，密钥通过隐藏输入读取。

```zsh
read -rs 'SHUAI_DEEPSEEK_API_KEY?网关密钥（隐藏输入） '
echo
export SHUAI_DEEPSEEK_API_KEY
npm start
```

在「工作室 → 岗位预设」填写岗位模型 ID，选择 OpenCode 协议，执行器填本目录 `newapi-deepseek.cjs` 的绝对路径，凭据变量填 `SHUAI_DEEPSEEK_API_KEY`。启动服务的 PATH 应包含所用 Node 22 的 bin 目录。本示例直接请求网关，OpenCode 为兼容的命令行事件格式。各岗位依然可以选择自己的执行器。

## 模型配置

`models.json` 保存网关地址、凭据变量名和模型 ID。运行 `./newapi-deepseek.cjs --models` 可列出登记的文本模型。五个文本 ID 均通过本次短对话测试。网关在四个 Flash ID 的响应中都报告 `deepseek-flash`，在 Pro 响应中报告 `deepseek-v4-pro`。语音、OCR、检索等目录条目单独记录，未接入聊天任务。

## 开发范围

分析任务传入岗位 Skill 与已冻结的上下文。开发任务将方案中明确列出的已有文件及任务包发送到已配置网关。这个轻量示例适配器适合范围明确的小改动，每个文件上限 64 KB，仅接收列出的相对文件路径。需要创建文件、遍历目录或多轮调用工程工具的任务可以绑定完整的 OpenCode 或 DSH 执行器。

网关调用关闭深度思考以便在有限输出额度内获得结构化正文。每次请求最长 120 秒。工作台负责写入范围、契约摘要、命令回执以及提交签收。凭据由环境变量提供，重新启动服务时需再次注入。
