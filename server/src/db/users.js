// Author:      Wajid Ali Saleem Chaudhry
// Description: Queries for the users table and the player_stats view.

// Profile with role and org (S3), or null if not yet created
export async function findUser(db, userId) {
  const { rows } = await db.query(
    `select id, role, organization_id as "organizationId",
            accepted_terms_at as "acceptedTermsAt"
       from users
      where id = $1`,
    [userId],
  )
  return rows[0] ?? null
}

// Create the caller's profile as a player with no org (S4). Returns
// true if a row was created, false if it already existed.
export async function createPlayer(db, userId) {
  const { rowCount } = await db.query(
    `insert into users (id, role, organization_id, accepted_terms_at)
     values ($1, 'player', null, now())
     on conflict (id) do nothing`,
    [userId],
  )
  return rowCount === 1
}

// Score, streak and completed count; zeros before the first attempt
export async function findStats(db, userId) {
  const { rows } = await db.query(
    `select total_score as "totalScore",
            current_streak as "currentStreak",
            cases_completed as "casesCompleted"
       from player_stats
      where user_id = $1`,
    [userId],
  )
  return rows[0] ?? { totalScore: 0, currentStreak: 0, casesCompleted: 0 }
}
