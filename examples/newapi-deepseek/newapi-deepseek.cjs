#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'models.json'), 'utf8'))

function targetFile(relativePath) {
  if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) ||
      relativePath.split('/').some(part => !part || part === '.' || part.startsWith('.'))) {
    throw new Error('只支持方案中明确列出的工作区文件')
  }
  const file = path.join(fs.realpathSync('.'), relativePath)
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || fs.realpathSync(file) !== file || stat.nlink !== 1 || stat.size > 64000) {
    throw new Error('本适配器支持已存在且不超过 64 KB 的普通文件')
  }
  return file
}

function complete(model, messages, maxTokens) {
  const key = process.env[config.credentialEnv]
  if (!key || /["\\\r\n]/.test(key)) throw new Error('凭据引用缺失或格式无效')
  const url = new URL(config.baseURL.replace(/\/$/, '') + '/chat/completions')
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('请配置 HTTPS 网关地址')
  }
  const payload = { model, messages, max_tokens: maxTokens, thinking: { type: 'disabled' } }
  const result = spawnSync('/usr/bin/curl', [
    '--disable', '--silent', '--show-error', '--proto', '=https',
    '--connect-timeout', '10', '--max-time', '120', '--config', '-',
    '--json', JSON.stringify(payload), '--write-out', '\n%{http_code}', url.href,
  ], {
    input: 'header = "Authorization: Bearer ' + key + '"\n',
    encoding: 'utf8', maxBuffer: 1800000, env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
  })
  if (result.status !== 0) throw new Error('网关连接失败，curl 退出码 ' + result.status)
  const split = result.stdout.lastIndexOf('\n')
  const status = result.stdout.slice(split + 1)
  if (status !== '200') throw new Error('网关 HTTP ' + status)
  const reply = JSON.parse(result.stdout.slice(0, split))
  const choice = reply.choices?.[0]
  const answer = choice?.message?.content
  const receipt = { requested: model, returned: reply.model, tokens: reply.usage?.total_tokens, finish: choice?.finish_reason }
  console.error('网关回执 ' + JSON.stringify(receipt))
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('网关未返回正文，请检查完成原因及输出额度')
  if (choice.finish_reason === 'length') throw new Error('网关回复达到输出额度，尚未完成')
  return answer
}

function develop(model, packet) {
  const files = packet.allowedPaths.map(name => ({ path: name, content: fs.readFileSync(targetFile(name), 'utf8') }))
  const messages = [
    {role: 'system', content: '按批准任务修改给定文件，保留公共导出。仅返回 JSON 对象，含 files 数组，每项有 path 和修改后的完整源码 content。'},
    {role: 'user', content: JSON.stringify({ packet, files })},
  ]
  const answer = complete(model, messages, 3600)
  const json = answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
  const changes = JSON.parse(json).files
  if (!Array.isArray(changes) || !changes.length || changes.length > files.length) throw new Error('交付文件数量无效')
  const touched = new Set()
  for (const change of changes) {
    if (touched.has(change.path) || !files.some(file => file.path === change.path) ||
        typeof change.content !== 'string' || Buffer.byteLength(change.content) > 64000) {
      throw new Error('交付含重复、越界或过大的文件')
    }
    touched.add(change.path)
  }
  for (const change of changes) fs.writeFileSync(targetFile(change.path), change.content)
  return '完成变更：' + [...touched].join('、')
}

function main(args) {
  if (args[0] === '--version') return console.log('Tongzhan New API JSONL adapter 1.1')
  if (args[0] === '--models') return console.log(config.textModels.join('\n'))
  const flag = args.indexOf('--model')
  const model = args[flag + 1]
  if (flag < 0 || !config.textModels.includes(model)) throw new Error('请选择配置中登记的文本模型')
  const packet = JSON.parse(args.at(-1))
  let answer
  if (packet.protocol === 'delivery-analysis/1') {
    const messages = [{role: 'user', content: JSON.stringify(packet)}]
    answer = complete(model, messages, 5000)
  } else if (packet.protocol === 'delivery-work/1') {
    answer = develop(model, packet)
  } else {
    throw new Error('本适配器无法处理该任务协议')
  }
  console.log(JSON.stringify({type: 'text', part: {text: answer}}))
}

try { main(process.argv.slice(2)) } catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
