import ExchangeChooser from '../../exchange/exchangeChooser'
import {
  ExchangeEnum,
  ExchangeInUser,
  RawBalanceRow,
  StatusEnum,
} from '../../../types'
import { isPaper } from '../../utils'

export type VenueRawBalanceRow = RawBalanceRow & { exchangeUUID: string }

export type VenueRawBalanceReturn = {
  status: StatusEnum
  reason: string | null
  data: VenueRawBalanceRow[] | null
}

const refuse = (reason: string): VenueRawBalanceReturn => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

const str = (v: unknown) =>
  v === undefined || v === null || `${v}`.trim() === '' ? '0' : `${v}`

/**
 * Read-only diagnostic (spec 426): the venue's own per-asset balance rows for
 * ONE of the caller's live Kraken spot connections, before they are reduced to
 * free/locked. Nothing is stored. The answer carries only the five balance
 * fields and the connection uuid — never anything from the connection itself.
 *
 * `exchanges` must be the caller's own connections; a uuid outside them is
 * "not found", so one user can never read another's venue.
 */
export const getVenueRawBalance = async (
  exchanges: ExchangeInUser[],
  exchangeUUID: string,
  paperContext: boolean,
  ec = ExchangeChooser,
): Promise<VenueRawBalanceReturn> => {
  if (paperContext) {
    return refuse('Raw balance is not available in paper mode')
  }
  const exchange = (exchanges ?? []).find((e) => e.uuid === exchangeUUID)
  if (!exchange) {
    return refuse('Exchange not found')
  }
  if (isPaper(exchange.provider) || exchange.provider !== ExchangeEnum.kraken) {
    return refuse('Raw balance is only available for Kraken spot')
  }
  const instance = ec.chooseExchangeFactory(exchange.provider)(
    exchange.key,
    exchange.secret,
    exchange.passphrase,
    undefined,
    exchange.keysType,
    exchange.okxSource,
    exchange.bybitHost,
  )
  if (!('getRawBalance' in instance)) {
    return refuse('Raw balance is only available for Kraken spot')
  }
  try {
    const res = await (instance as any).getRawBalance()
    if (res?.status !== StatusEnum.ok || !Array.isArray(res.data)) {
      return refuse(`Venue answered NOTOK: ${res?.reason ?? 'no reason'}`)
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: res.data.map((r: Partial<RawBalanceRow>) => ({
        asset: `${r?.asset ?? ''}`,
        balance: str(r?.balance),
        credit: str(r?.credit),
        credit_used: str(r?.credit_used),
        hold_trade: str(r?.hold_trade),
        exchangeUUID: exchange.uuid,
      })),
    }
  } catch (e) {
    return refuse(
      `Venue read threw: ${e instanceof Error ? e.message : String(e)}`,
    )
  }
}
