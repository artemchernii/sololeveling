import { describe, expect, test } from 'vitest'

import { brokerOrder } from './brokerOrder'

describe('brokerOrder', () => {
  test('an order on a broker cash list', () => {
    expect(brokerOrder('Nebius Group (A) 4 Dec • Sell Order')).toBe(true)
    expect(brokerOrder('NVIDIA 2 Dec • Buy Order')).toBe(true)
    expect(brokerOrder('Core MSCI World 1 Dec • Savings plan')).toBe(true)
    expect(brokerOrder('Saveback execution')).toBe(true)
  })

  test('a transfer, a card top-up or a dividend is not one', () => {
    expect(brokerOrder('TRF. P/O A. CHERNII')).toBe(false)
    expect(brokerOrder('Visa 1 Dec • Cash dividend')).toBe(false)
    expect(brokerOrder('Apple Pay Top up')).toBe(false)
    expect(brokerOrder('Ordering supplies')).toBe(false)
  })
})
