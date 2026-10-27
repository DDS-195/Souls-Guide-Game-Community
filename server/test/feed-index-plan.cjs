// Opt-in, isolated local MySQL query-plan comparison. Does not connect to the online site.
const path = require('node:path')
const assert = require('node:assert/strict')
require('dotenv').config({ path: path.join(__dirname, '../.env') })
const { prepareTestDatabase, dropTestDatabase } = require('./setupTestDatabase')

async function main() {
  let ownedDatabase
  let pool
  try {
    await prepareTestDatabase({
      onCreated: (name) => {
        ownedDatabase = name
      },
    })
    pool = require('../src/config/db')
    const [[owner]] = await pool.execute("SELECT id FROM users WHERE username='admin'")
    for (let start = 0; start < 4000; start += 500) {
      const values = Array.from({ length: 500 }, (_, i) => {
        const n = start + i
        return [
          'plan-' + n,
          '<p>plan fixture</p>',
          (n % 7) + 1,
          '新手入门',
          n % 11 ? 'published' : 'draft',
          owner.id,
          new Date(1700000000000 + n * 60000),
          n % 5 ? new Date(1700000000000 + n * 120000) : null,
          (n * 71) % 1700,
        ]
      })
      await pool.query(
        `INSERT INTO posts(title,content,game_id,category,status,user_id,created_at,published_at,view_count) VALUES ${values.map(() => '(?,?,?,?,?,?,?,?,?)').join(',')}`,
        values.flat(),
      )
    }
    const queries = ['latest', 'game-latest', 'hot', 'game-hot'].map((name) => ({
      name,
      sql: `SELECT p.id,p.title,p.cover,u.username,g.name FROM posts p JOIN users u ON u.id=p.user_id JOIN games g ON g.id=p.game_id WHERE p.status='published'${name.startsWith('game-') ? ' AND p.game_id=3' : ''} ORDER BY ${name.endsWith('hot') ? 'p.view_count' : 'COALESCE(p.published_at,p.created_at)'} DESC,p.id DESC LIMIT 15`,
    }))
    const explain = async (q) => {
      const [plan] = await pool.query('EXPLAIN ' + q.sql)
      const [rows] = await pool.query(q.sql)
      return {
        name: q.name,
        filesort: plan.some((row) => row.Extra?.includes('Using filesort')),
        pageFilesort: plan.some(
          (row) => row.select_type === 'DERIVED' && row.Extra?.includes('Using filesort'),
        ),
        keys: plan.map((row) => `${row.table}:${row.key}`),
        rows: rows.map((row) => row.id),
      }
    }
    const before = await Promise.all(queries.map(explain))
    await require('../db/migrations/018_feed_sort_indexes').up(pool)
    await pool.query('ANALYZE TABLE posts')
    for (const q of queries) {
      const sort = q.name.endsWith('hot') ? 'p.view_count' : 'p.feed_sort_at'
      q.sql = `SELECT p.id,p.title,p.cover,u.username,g.name FROM
        (SELECT p.id,${sort} AS sort_value FROM posts p WHERE p.status='published'${q.name.startsWith('game-') ? ' AND p.game_id=3' : ''} ORDER BY ${sort} DESC,p.id DESC LIMIT 15) page
        JOIN posts p ON p.id=page.id JOIN users u ON u.id=p.user_id JOIN games g ON g.id=p.game_id ORDER BY page.sort_value DESC,page.id DESC`
    }
    const after = await Promise.all(queries.map(explain))
    for (let i = 0; i < queries.length; i++) {
      console.log(JSON.stringify({ before: before[i], after: after[i] }))
      assert.deepEqual(after[i].rows, before[i].rows, 'sorting semantics must not change')
      assert.equal(
        after[i].pageFilesort,
        false,
        'the inner page lookup must use ordering indexes; sorting the final 15 joined rows is bounded',
      )
      assert.ok(
        after[i].keys.some((key) => /p:idx_posts_.*(latest|hot)/.test(key)),
        'the page lookup must select the candidate index',
      )
    }
  } finally {
    try {
      if (pool) {
        await pool.end()
      }
    } finally {
      if (ownedDatabase) {
        await dropTestDatabase(ownedDatabase)
        console.log('QUERY_PLAN_TEST_DB_REMOVED')
      }
    }
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
