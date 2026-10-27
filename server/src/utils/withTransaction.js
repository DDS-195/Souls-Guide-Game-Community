const pool = require('../config/db')

async function attemptTransaction(work) {
  // 所有事务语句必须使用这个 connection，不能在 work 内改用连接池独立执行写入。
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const result = await work(connection)
    await connection.commit()
    return result
  } catch (err) {
    await connection.rollback().catch(() => {}) // 保留导致事务失败的原始错误。
    throw err
  } finally {
    connection.release()
  }
}

// 仅由可完整回滚的数据库操作主动启用重试；每次重试都重新取连接并执行整个回调。
// 文件写入、事务外通知等不可回滚副作用不能放入重试回调；其他异常直接交给上层。
async function withTransaction(work, { deadlockRetries = 0 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await attemptTransaction(work)
    } catch (err) {
      if (err.code !== 'ER_LOCK_DEADLOCK' || attempt >= deadlockRetries) {
        throw err
      }
      await new Promise((resolve) =>
        setTimeout(resolve, 20 * (attempt + 1) + Math.floor(Math.random() * 30)),
      )
    }
  }
}

module.exports = withTransaction
