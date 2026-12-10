// 为媒体鉴权（mediaAccess）和引用清理（unlinkUploads）的高频 URL 等值查询补齐索引，避免每次 /uploads/* 全表扫描。
module.exports = {
  version: '019_media_url_indexes',
  async up(db) {
    for (const [table, name, columns] of [
      ['media', 'idx_media_url', 'url(255)'],
      ['posts', 'idx_posts_cover_status', 'cover(255), status'],
      ['users', 'idx_users_avatar', 'avatar(255)'],
      ['games', 'idx_games_cover', 'cover(255)'],
    ]) {
      const [rows] = await db.execute(
        'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?',
        [table, name],
      )
      if (!rows.length) {
        await db.execute(`ALTER TABLE ${table} ADD INDEX ${name} (${columns})`)
      }
    }
  },
}
