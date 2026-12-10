const pool = require('../config/db')
const withTransaction = require('../utils/withTransaction')
const mediaService = require('./mediaService')
const videoService = require('./videoService')

async function cleanupExpiredAssets({ limit = 100, assetIds = null } = {}) {
  const candidates = await withTransaction(async (db) => {
    const params = []
    // A process may stop after marking a row deleted but before unlinking its file.
    // Keep tombstones retryable instead of leaving them orphaned forever.
    let where =
      "(a.status='deleted' OR (a.status='temporary' AND a.expires_at IS NOT NULL AND a.expires_at<=NOW()))"
    if (assetIds && assetIds.length) {
      const ids = assetIds.map(Number).filter(Number.isInteger)
      if (!ids.length) {
        return []
      }
      where += ` AND a.id IN (${ids.map(() => '?').join(',')})`
      params.push(...ids)
    }
    params.push(String(Math.max(1, Math.min(Number(limit) || 100, 500))))
    const [rows] = await db.execute(
      `SELECT a.id, a.url, a.hash, a.owner_id FROM upload_assets a
       WHERE ${where} AND NOT EXISTS (SELECT 1 FROM post_assets pa WHERE pa.asset_id=a.id)
       AND NOT EXISTS (SELECT 1 FROM post_revision_assets ra WHERE ra.asset_id=a.id)
       AND NOT EXISTS (SELECT 1 FROM users u WHERE u.avatar COLLATE utf8mb4_bin = a.url COLLATE utf8mb4_bin)
       AND NOT EXISTS (SELECT 1 FROM games g WHERE g.cover COLLATE utf8mb4_bin = a.url COLLATE utf8mb4_bin)
       ORDER BY a.id LIMIT ? FOR UPDATE`,
      params,
    )
    if (!rows.length) {
      return []
    }
    const marks = rows.map(() => '?').join(',')
    await db.execute(
      `UPDATE upload_assets SET status='deleted' WHERE id IN (${marks})`,
      rows.map((row) => row.id),
    )
    return rows
  })

  for (const asset of candidates) {
    const removed = await mediaService.unlinkUploads(asset.url)
    if (removed && asset.hash) {
      await videoService.clearDoneMarker(asset.hash, asset.url, asset.owner_id)
    }
    if (removed) {
      await pool.execute("DELETE FROM upload_assets WHERE id=? AND status='deleted'", [asset.id])
    } else {
      await pool.execute(
        "UPDATE upload_assets SET status='temporary',expires_at=DATE_ADD(NOW(),INTERVAL 1 HOUR) WHERE id=? AND status='deleted'",
        [asset.id],
      )
    }
  }
  return candidates.length
}

const CLEANUP_QUEUES = new Set(['user_asset_cleanup', 'game_cover_cleanup'])

async function drainCleanupQueue(table, label) {
  if (!CLEANUP_QUEUES.has(table)) {
    throw new Error(`Unsupported cleanup queue: ${table}`)
  }
  const [rows] = await pool.execute(`SELECT url FROM ${table} ORDER BY queued_at LIMIT 100`)
  for (const { url } of rows) {
    try {
      const removed = await mediaService.unlinkUploads(url)
      if (removed === true || removed === undefined || (await mediaService.hasActiveReference(url))) {
        // 已删除、非法路径或仍有活跃引用（含临时 TTL 内的 upload_assets，由 cleanupExpiredAssets 接管）
        // 均出队，避免滞留队列头部造成队头阻塞。
        await pool.execute(`DELETE FROM ${table} WHERE url=?`, [url])
      } else {
        // 未被引用但 I/O 临时失败：保留记录并后移 queued_at，避免阻塞后续资产回收。
        await pool.execute(`UPDATE ${table} SET queued_at=NOW() WHERE url=?`, [url])
      }
    } catch (e) {
      console.error(`[cleanup] ${label}清理稍后重试:`, e.message)
    }
  }
}

async function cleanupUserAssets() {
  return drainCleanupQueue('user_asset_cleanup', '用户资产')
}

async function cleanupGameCovers() {
  return drainCleanupQueue('game_cover_cleanup', '游戏封面')
}

let initialTimer = null
let recurringTimer = null
let activeRun = null

function startCleanupJobs() {
  if (initialTimer || recurringTimer) {
    return
  }
  const intervalMs = Math.max(60_000, Number(process.env.CLEANUP_INTERVAL_MS) || 60 * 60 * 1000)
  const run = () => {
    if (activeRun) {
      return activeRun
    }
    activeRun = (async () => {
      try {
        await cleanupExpiredAssets()
        await cleanupUserAssets()
        await cleanupGameCovers()
        await videoService.cleanupStaleTmp()
        await require('./analyticsMaintenance').cleanupTransientAnalytics()
        await require('../middlewares/responsiveImage').cleanup()
      } catch (err) {
        console.error('[cleanup] 清理任务失败:', err.message)
      } finally {
        activeRun = null
      }
    })()
    return activeRun
  }
  initialTimer = setTimeout(run, Math.min(intervalMs, 5 * 60 * 1000))
  initialTimer.unref()
  recurringTimer = setInterval(run, intervalMs)
  recurringTimer.unref()
}

async function stopCleanupJobs() {
  if (initialTimer) {
    clearTimeout(initialTimer)
    initialTimer = null
  }
  if (recurringTimer) {
    clearInterval(recurringTimer)
    recurringTimer = null
  }
  if (activeRun) {
    await activeRun.catch(() => {})
  }
}

module.exports = {
  cleanupExpiredAssets,
  cleanupUserAssets,
  cleanupGameCovers,
  startCleanupJobs,
  stopCleanupJobs,
}
