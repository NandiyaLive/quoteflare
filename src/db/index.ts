import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

const databases = new WeakMap<D1Database, Db>()

/**
 * A Drizzle client for one request or one server function. Building the
 * relational config is the costly part, so it is built once for each binding.
 * Each call returns a new object that inherits from it, so a value kept on the
 * returned `Db` (the settings row) lives only as long as its caller.
 */
export const createDb = (d1: D1Database): Db => {
  let shared = databases.get(d1)
  if (!shared) {
    shared = drizzle(d1, { schema })
    databases.set(d1, shared)
  }
  return Object.create(shared) as Db
}

export type Db = ReturnType<typeof drizzle<typeof schema, D1Database>>
export { schema }
