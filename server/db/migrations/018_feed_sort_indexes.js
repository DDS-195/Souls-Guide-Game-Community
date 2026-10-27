// Generated sort time retains published_at ?? created_at without backfilling historical facts.
module.exports = {
  version: '018_feed_sort_indexes',
  async up(db) {
    const [columns] = await db.execute(
      "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='posts' AND COLUMN_NAME='feed_sort_at'",
    )
    if (!columns.length) {
      await db.execute(
        'ALTER TABLE posts ADD COLUMN feed_sort_at DATETIME GENERATED ALWAYS AS (COALESCE(published_at,created_at)) VIRTUAL',
      )
    }
    for (const [name, keys] of [
      ['idx_posts_feed_latest', 'status, feed_sort_at, id'],
      ['idx_posts_game_feed_latest', 'game_id, status, feed_sort_at, id'],
      ['idx_posts_feed_hot', 'status, view_count, id'],
      ['idx_posts_game_feed_hot', 'game_id, status, view_count, id'],
    ]) {
      const [rows] = await db.execute(
        "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='posts' AND INDEX_NAME=?",
        [name],
      )
      if (!rows.length) {
        await db.execute(`ALTER TABLE posts ADD INDEX ${name} (${keys})`)
      }
    }
  },
}
