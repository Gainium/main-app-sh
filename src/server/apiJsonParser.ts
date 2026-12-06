import bodyParser from 'body-parser'
import type express from 'express'

/**
 * Body limit for the shared JSON parser on `/`, which every GraphQL request
 * goes through. Saving a backtest sends the whole result in one mutation, and
 * a many-pair run is well past body-parser's 100 KB default: the request was
 * refused with an HTML `413 Payload Too Large` before any resolver ran, so the
 * backtest was never stored. 16 MB matches the largest document MongoDB can
 * store, so no body under it is refused here that could otherwise be saved.
 *
 * Endpoints that need a smaller limit (webhooks, trade signals) mount their
 * own parser before this one; body-parser skips a body that is already parsed.
 */
export const API_JSON_BODY_LIMIT = '16mb'

/**
 * Shared by the cloud (`main-app/src/server/index.ts`) and self-hosted
 * (`core/src/server/index.ts`) servers so both accept the same request sizes.
 */
export function mountApiJsonParser(app: express.Express): void {
  app.use('/', bodyParser.json({ limit: API_JSON_BODY_LIMIT }))
}
