module.exports = {
  version: '017_review_guards',
  async up(db) {
    for (const [table, name, columns] of [
      ['reports', 'idx_report_pending_actor_target', 'reporter_id,target_type,target_id,status'],
      ['comments', 'idx_comment_actor_recent', 'post_id,user_id,created_at'],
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
