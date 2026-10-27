const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

// 单进程上传恢复记录：processing 保留分片供重试，ready 补偿最终文件和数据库登记。
// 只清理本模块命名的中间产物，不把“文件落盘 + 入库”描述成跨系统原子事务。
module.exports = function createVideoRecovery({
  videoRoot,
  register,
  onRecoveryError = (session, error) =>
    console.error('[video] recovery failed', session, error.message),
}) {
  const tmpRoot = path.resolve(videoRoot, 'tmp')
  const journal = '__merge__.json'
  const invalid = () =>
    Object.assign(new Error('视频任务记录无效，请联系管理员'), { statusCode: 500 })
  function checkSession(session) {
    if (
      path.dirname(path.resolve(session)) !== tmpRoot ||
      !/^(?:\d+-)?[a-f0-9]{32}$/.test(path.basename(session))
    ) {
      throw invalid()
    }
  }
  async function atomicWrite(file, contents) {
    // 完整写入并刷新临时文件，关闭后再原子替换记录，避免恢复时读到半份 JSON。
    const temporary = file + '.new'
    const handle = await fs.open(temporary, 'w')
    try {
      await handle.writeFile(contents)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await fs.rename(temporary, file)
  }
  async function read(session) {
    checkSession(session)
    let raw
    try {
      raw = await fs.readFile(path.join(session, journal), 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    }
    let job
    try {
      job = JSON.parse(raw)
    } catch {
      throw invalid()
    }
    const name = path.basename(session)
    if (
      job.version !== 1 ||
      !Number.isSafeInteger(job.ownerId) ||
      job.ownerId < 1 ||
      !/^[a-f0-9]{32}$/.test(job.hash) ||
      ![`${job.ownerId}-${job.hash}`, job.hash].includes(name) ||
      !['processing', 'ready'].includes(job.phase)
    ) {
      throw invalid()
    }
    const owner = (await fs.readFile(path.join(session, '__owner__'), 'utf8')).trim()
    if (owner !== String(job.ownerId)) {
      throw invalid()
    }
    if (
      job.phase === 'ready' &&
      (!/^\.merge-[a-zA-Z0-9.-]+$/.test(job.staged) ||
        !/^\d{4}\/\d{2}\/[a-f0-9]{32}\.(mp4|webm|mov|avi|mkv|flv)$/.test(job.target) ||
        !Number.isSafeInteger(job.size) ||
        job.size <= 0)
    ) {
      throw invalid()
    }
    return job
  }
  async function cleanupStaging(session) {
    checkSession(session)
    for (const entry of await fs.readdir(session, { withFileTypes: true })) {
      if (entry.isFile() && /^\.merge-[a-zA-Z0-9.-]+$/.test(entry.name)) {
        await fs.unlink(path.join(session, entry.name))
      }
    }
  }
  async function discardProcessing(session) {
    const job = await read(session)
    if (job?.phase !== 'processing') {
      return
    }
    await cleanupStaging(session)
    await fs.unlink(path.join(session, journal))
  }
  async function recover(session) {
    const job = await read(session)
    if (!job) {
      return null
    }
    if (job.phase === 'processing') {
      await discardProcessing(session)
      return null
    }
    // 目标路径已记录在 ready 日志中；移动前后中断都应继续使用同一个最终文件。
    const staged = path.join(session, job.staged)
    const target = path.join(videoRoot, job.target)
    const exists = await fs.stat(target).catch((error) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (!exists) {
      const source = await fs.stat(staged)
      if (!source.isFile() || source.size !== job.size) {
        throw invalid()
      }
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.rename(staged, target)
    } else if (!exists.isFile() || exists.size !== job.size) {
      throw invalid()
    }
    const url = '/uploads/videos/' + job.target
    // 登记成功后才写完成标记、删分片；数据库暂时失败时保留日志供下次补偿。
    await register(job.ownerId, { url, hash: job.hash, type: 'video' })
    await atomicWrite(path.join(session, '__done__'), url)
    await cleanupStaging(session)
    for (const entry of await fs.readdir(session, { withFileTypes: true })) {
      if (entry.isFile() && /^\d{4}$/.test(entry.name)) {
        await fs.unlink(path.join(session, entry.name))
      }
    }
    await fs.unlink(path.join(session, journal))
    return url
  }
  async function begin(session, ownerId, hash) {
    checkSession(session)
    await atomicWrite(
      path.join(session, journal),
      JSON.stringify({ version: 1, phase: 'processing', ownerId, hash }),
    )
  }
  async function publish(session, stagedPath) {
    const job = await read(session)
    if (!job || job.phase !== 'processing' || path.dirname(stagedPath) !== session) {
      throw invalid()
    }
    const now = new Date()
    job.phase = 'ready'
    job.staged = path.basename(stagedPath)
    job.size = (await fs.stat(stagedPath)).size
    job.target = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${crypto.randomBytes(16).toString('hex')}${path.extname(stagedPath)}`
    // Record the destination before rename, so a crash on either side is recoverable.
    await atomicWrite(path.join(session, journal), JSON.stringify(job))
    return recover(session)
  }
  async function recoverAll() {
    let entries
    try {
      entries = await fs.readdir(tmpRoot, { withFileTypes: true })
    } catch (error) {
      if (error.code === 'ENOENT') {
        return
      }
      throw error
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^(?:\d+-)?[a-f0-9]{32}$/.test(entry.name)) {
        continue
      }
      // A corrupt individual upload must not prevent the entire website from starting.
      // Preserve its journal/chunks for diagnosis or a later retry; never silently remove it.
      try {
        await recover(path.join(tmpRoot, entry.name))
      } catch (error) {
        onRecoveryError(entry.name, error)
      }
    }
  }
  return { begin, publish, recover, recoverAll, discardProcessing }
}
