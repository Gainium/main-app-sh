/**
 * Who may add an Aster connection.
 *
 * Aster opens on the cloud first, to an invited group (a beta that only an
 * admin can grant). The cloud answers from its beta settings; self-hosted does
 * not offer Aster yet, so here every Aster add is refused.
 *
 * Only adding a connection is gated. Connections, bots, orders and jobs that
 * already exist on Aster are never asked, so taking access away never strands
 * a running bot.
 */
import { ExchangeEnum } from '../../types'

export const ASTER_EXCHANGES: readonly ExchangeEnum[] = [
  ExchangeEnum.aster,
  ExchangeEnum.asterUsdm,
  ExchangeEnum.paperAster,
  ExchangeEnum.paperAsterUsdm,
]

export const isAsterExchange = (e: ExchangeEnum | string | null | undefined) =>
  !!e && (ASTER_EXCHANGES as readonly string[]).includes(`${e}`)

export const ASTER_NOT_AVAILABLE =
  'Aster is in a private beta and not available for your account yet.'

export const ASTER_NOT_ON_SELF_HOSTED =
  'Aster is not available on self-hosted yet.'

/** Self-hosted: the refusal for an add, or null when it is not an Aster add. */
export const selfHostedAsterRefusal = (
  provider: ExchangeEnum | string | null | undefined,
): string | null =>
  isAsterExchange(provider) ? ASTER_NOT_ON_SELF_HOSTED : null
