// Caller holds the affected post row locks and deletes those posts in this same transaction.
// Disconnect only their own trees before deletion, avoiding MySQL's 15-level FK cascade ceiling.
module.exports = async function deletePostComments(db, postIds) {
  const ids = [...new Set(postIds)]
  for (let start = 0; start < ids.length; start += 500) {
    const batch = ids.slice(start, start + 500)
    const marks = batch.map(() => '?').join(',')
    await db.execute(
      `UPDATE comments SET parent_id=NULL WHERE post_id IN (${marks}) AND parent_id IS NOT NULL`,
      batch,
    )
    await db.execute(`DELETE FROM comments WHERE post_id IN (${marks})`, batch)
  }
}
