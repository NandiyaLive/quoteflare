import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

const databases = new WeakMap<D1Database, Db>()

/** One Drizzle client for each binding. Building it rebuilds the relational config. */
export const createDb = (d1: D1Database): Db => {
  let db = databases.get(d1)
  if (!db) {
    db = drizzle(d1, { schema })
    databases.set(d1, db)
  }
  return db
}

export type Db = ReturnType<typeof drizzle<typeof schema, D1Database>>
export { schema }
