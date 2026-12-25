import ExchangeChooser from '../../exchange/exchangeChooser'
import {
  ExchangeEnum,
  ExchangeInUser,
  StatusEnum,
  VenueAccount,
} from '../../../types'

export type VenueAccountReturn = {
  status: StatusEnum
  reason: string | null
  data: (VenueAccount & { exchangeUUID: string }) | null
}

const refuse = (reason: string): VenueAccountReturn => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

const LIVE_BYBIT: ExchangeEnum[] = [
  ExchangeEnum.bybit,
  ExchangeEnum.bybitUsdm,
  ExchangeEnum.bybitCoinm,
]

/** The named fields only; a missing one is unknown (null), never zero. */
const pick = <T extends object, K extends keyof T>(from: T, names: K[]) =>
  Object.fromEntries(names.map((n) => [n, from?.[n] ?? null])) as Pick<T, K>

/**
 * Read-only diagnostic (spec 487): one of the caller's own live Bybit accounts
 * as the venue reports it. Nothing is stored, and the answer carries nothing
 * from the connection but its uuid.
 *
 * `exchanges` must be the caller's own connections; a uuid outside them is
 * "not found", so one user can never read another's venue.
 */
export const getVenueAccount = async (
  exchanges: ExchangeInUser[],
  input: { exchangeUUID: string; symbol: string; side: string },
  paperContext: boolean,
  ec = ExchangeChooser,
): Promise<VenueAccountReturn> => {
  if (paperContext) {
    return refuse('Venue account is not available in paper mode')
  }
  const exchange = (exchanges ?? []).find((e) => e.uuid === input?.exchangeUUID)
  if (!exchange) {
    return refuse('Exchange not found')
  }
  const notBybit = 'Venue account is only available for Bybit'
  if (!LIVE_BYBIT.includes(exchange.provider)) {
    return refuse(notBybit)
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
  if (!('getVenueAccount' in instance)) {
    return refuse(notBybit)
  }
  try {
    const res = await instance.getVenueAccount(input.symbol, input.side)
    const d = res?.data
    if (res?.status !== StatusEnum.ok || !d || !Array.isArray(d.positions)) {
      return refuse(`Venue answered NOTOK: ${res?.reason ?? 'no reason'}`)
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...pick(d, [
          'time',
          'marginMode',
          'unifiedMarginStatus',
          'totalAvailableBalance',
        ]),
        usdt: d.usdt
          ? pick(d.usdt, [
              'walletBalance',
              'equity',
              'unrealisedPnl',
              'spotBorrow',
              'locked',
            ])
          : null,
        spotLimit: pick(d.spotLimit, [
          'symbol',
          'side',
          'spotMaxTradeAmount',
          'maxTradeAmount',
        ]),
        positions: d.positions.map((p) =>
          pick(p, [
            'symbol',
            'settleCoin',
            'side',
            'size',
            'positionIdx',
            'positionStatus',
            'avgPrice',
            'positionValue',
            'markPrice',
            'liqPrice',
            'leverage',
            'unrealisedPnl',
            'createdTime',
            'updatedTime',
          ]),
        ),
        exchangeUUID: exchange.uuid,
      },
    }
  } catch (e) {
    return refuse(
      `Venue read threw: ${e instanceof Error ? e.message : String(e)}`,
    )
  }
}
