process.env.NODE_ENV = 'testing'

/**
 * Aster refuses every builder-code order while the builder wallet (ours) is
 * short of ASTER. The connector words it as a builder refusal plus a note.
 * The account still backs off (no retry storm), but the user is told it is
 * on Gainium's side (no re-approve), and the order's give-up clock does not
 * run for it.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import * as fs from 'fs'
import * as path from 'path'
import {
  BUILDER_WALLET_UNFUNDED_USER_MESSAGE,
  isBuilderWalletUnfunded,
  isHardAuthFailure,
} from './authGuard'
import { classifyRefusal } from './refusalGiveUp'
import MainBot from './main'

// The connector's wording (ASTER_BUILDER_NOT_APPROVED_REASON + note).
const UNFUNDED =
  'Aster builder fee has not been approved for Gainium on this account (approval missing, revoked, or below the fee). Approve it again from your Aster connection in Gainium (the Gainium builder wallet is not ready on Aster)'
const REVOKED =
  'Aster builder fee has not been approved for Gainium on this account (approval missing, revoked, or below the fee). Approve it again from your Aster connection in Gainium (Fee rate bigger than builder maxFeeRate config.)'
const HL_REVOKED = 'Builder fee has not been approved.'

describe('builder wallet unfunded (Aster)', () => {
  it('is recognised by its note only', () => {
    expect(isBuilderWalletUnfunded(UNFUNDED)).to.be.true
    for (const r of [REVOKED, HL_REVOKED, '', null, undefined]) {
      expect(isBuilderWalletUnfunded(r), `${r}`).to.be.false
    }
  })

  it('keeps the auth back-off (still a hard auth refusal)', () => {
    expect(isHardAuthFailure(UNFUNDED)).to.be.true
  })

  it('the user message says it is ours and never asks to re-approve', () => {
    const m = BUILDER_WALLET_UNFUNDED_USER_MESSAGE.toLowerCase()
    expect(m).to.include("gainium's side")
    expect(m).to.include('do not need to approve anything again')
    expect(m).not.to.include('approve it again')
    expect(m).not.to.include('balance')
  })

  it('the send path treats it as transient for the give-up clock', () => {
    const main = fs.readFileSync(path.join(__dirname, 'main.ts'), 'utf8')
    const at = main.indexOf('const cls = classifyRefusal({')
    const block = main.slice(at, main.indexOf('})', at))
    expect(block).to.include('isBuilderWalletUnfunded(reason)')
    // and the transient flag is what keeps it off every class's limit
    expect(
      classifyRefusal({
        reason: UNFUNDED,
        subType: 'Builder fee',
        balance: false,
        hardAuth: true,
        compliance: false,
        riskTier: false,
        marketClosed: false,
        transient: true,
      }),
    ).to.equal(null)
  })

  const runHandleErrors = async (reason: string) => {
    const events: string[] = []
    const processed: unknown[][] = []
    const self = {
      ignoreErrors: false,
      botId: 'b1',
      userId: 'u1',
      botType: 'dca',
      data: { settings: {}, exchangeUUID: 'x1' },
      getErrorSubType: () => 'Builder fee',
      handleDebug: () => undefined,
      handleError: () => undefined,
      handleWarn: () => undefined,
      pushLogs: () => undefined,
      updateData: () => undefined,
      emit: () => undefined,
      botEventDb: {
        createData: async (d: { description: string }) => {
          events.push(d.description)
          return { status: 'NOTOK' }
        },
      },
      processError: (...args: unknown[]) => {
        processed.push(args)
      },
    }
    await (
      MainBot.prototype as unknown as {
        handleErrors: (this: unknown, e: string, m: string) => Promise<void>
      }
    ).handleErrors.call(self, reason, 'placeOrder')
    return { events, processed }
  }

  it('handleErrors shows the Gainium-side message instead of the refusal', async () => {
    const { events, processed } = await runHandleErrors(UNFUNDED)
    expect(events.join(' ')).to.include(BUILDER_WALLET_UNFUNDED_USER_MESSAGE)
    expect(events.join(' ')).not.to.include('Approve it again')
    expect(processed[0][7]).to.equal(BUILDER_WALLET_UNFUNDED_USER_MESSAGE)
  })

  it('a real revoked approval keeps its own text', async () => {
    const { processed } = await runHandleErrors(REVOKED)
    expect(processed[0][7]).not.to.equal(BUILDER_WALLET_UNFUNDED_USER_MESSAGE)
  })
})
