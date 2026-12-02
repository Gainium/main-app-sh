import { describe, it } from 'mocha'
import { expect } from 'chai'
import { DCATypeEnum } from '../../../types'
import { hedgeDealTypeScope } from './signalDealScope'

const matches = (cond: Record<string, unknown>, type: string) =>
  '$eq' in cond
    ? cond.$eq === type
    : !(cond.$nin as string[]).includes(type)

describe('spec 347 — Signal Bot deals are not hedge DCA deals', () => {
  it('the hedge DCA deal list leaves Signal Bot and terminal deals out', () => {
    const scope = hedgeDealTypeScope()
    expect(matches(scope, DCATypeEnum.signal)).to.equal(false)
    expect(matches(scope, DCATypeEnum.terminal)).to.equal(false)
    expect(matches(scope, DCATypeEnum.regular)).to.equal(true)
    expect(hedgeDealTypeScope(false)).to.deep.equal(scope)
  })

  it('the Signal Bot deal list keeps only Signal Bot deals', () => {
    const scope = hedgeDealTypeScope(true)
    expect(matches(scope, DCATypeEnum.signal)).to.equal(true)
    expect(matches(scope, DCATypeEnum.regular)).to.equal(false)
    expect(matches(scope, DCATypeEnum.terminal)).to.equal(false)
  })
})
