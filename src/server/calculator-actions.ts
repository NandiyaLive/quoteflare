import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import { loadPublicCatalogue } from './calculator'

export const getCalculatorCatalog = createServerFn().handler(() =>
  loadPublicCatalogue(createDb(env.DB)),
)
