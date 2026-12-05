/* A broker's cash list prints each order as a row: "Nebius Group (A)
   4 Dec • Sell Order" (5 Dec, a Trade Republic screenshot). The money
   came out of his shares in that same account, not from another one —
   so it is his own money moving, with no other side to ask about
   ("I simply sold nebius"). A statement with the ISIN and the quantity
   splits these out as trades instead (tradeInRow). */
const ORDER =
  /\b(sell|buy|limit|market|stop) order\b|\b(savings plan|saveback|round ?up)( execution)?\b|\b(buy|sell) trade\b/i

export const brokerOrder = (raw: string): boolean => ORDER.test(raw)
