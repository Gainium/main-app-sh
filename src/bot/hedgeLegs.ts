import { BotStatusEnum } from '../../types'

export type HedgeLegState = {
  status?: BotStatusEnum | string
  settings?: { useBotController?: boolean }
}

/** The leg fields {@link noLegRunning} reads. */
export const hedgeLegProjection = {
  status: 1,
  'settings.useBotController': 1,
}

/**
 * Whether a hedge has legs and none of them runs. A leg in error counts as
 * running (it is waiting for the user), and so does a stopped leg on a bot
 * controller, which can start itself again.
 */
export const noLegRunning = (legs?: HedgeLegState[] | null): boolean =>
  !!legs?.length &&
  legs.every(
    (l) =>
      (l.status === BotStatusEnum.closed ||
        l.status === BotStatusEnum.archive) &&
      !l.settings?.useBotController,
  )
