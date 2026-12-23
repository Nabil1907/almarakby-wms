import { OrdersService } from './orders.service';

const { computeStatus } = OrdersService;

describe('order status', () => {
  it('is OPEN when nothing has been issued', () => {
    expect(computeStatus([{ unit: 'SETS', qtySets: 5, qtyPiecesBySize: null, setsIssued: 0, piecesIssued: 0 }])).toBe('OPEN');
  });

  it('is PARTIAL when some but not all sets are issued', () => {
    expect(computeStatus([{ unit: 'SETS', qtySets: 5, qtyPiecesBySize: null, setsIssued: 3, piecesIssued: 0 }])).toBe('PARTIAL');
  });

  it('is FULFILLED when every line is fully issued, across SETS and PIECES lines', () => {
    expect(
      computeStatus([
        { unit: 'SETS', qtySets: 5, qtyPiecesBySize: null, setsIssued: 5, piecesIssued: 0 },
        { unit: 'PIECES', qtySets: null, qtyPiecesBySize: { '44': 2, '46': 3 }, setsIssued: 0, piecesIssued: 5 },
      ]),
    ).toBe('FULFILLED');
  });

  it('is PARTIAL when one line is fulfilled but another is not', () => {
    expect(
      computeStatus([
        { unit: 'SETS', qtySets: 5, qtyPiecesBySize: null, setsIssued: 5, piecesIssued: 0 },
        { unit: 'SETS', qtySets: 3, qtyPiecesBySize: null, setsIssued: 1, piecesIssued: 0 },
      ]),
    ).toBe('PARTIAL');
  });

  it('is OPEN for an order with no lines yet', () => {
    expect(computeStatus([])).toBe('OPEN');
  });

  it('is FULFILLED for a PIECES line issued exactly to its total, regardless of size distribution', () => {
    expect(
      computeStatus([{ unit: 'PIECES', qtySets: null, qtyPiecesBySize: { '44': 2, '46': 3, '48': 1 }, setsIssued: 0, piecesIssued: 6 }]),
    ).toBe('FULFILLED');
  });

  it('is PARTIAL for a PIECES line issued less than its total', () => {
    expect(
      computeStatus([{ unit: 'PIECES', qtySets: null, qtyPiecesBySize: { '44': 2, '46': 3 }, setsIssued: 0, piecesIssued: 1 }]),
    ).toBe('PARTIAL');
  });

  it('CLOSED and CANCELLED are not derived by computeStatus (set explicitly by close()/cancel())', () => {
    // computeStatus only ever returns OPEN/PARTIAL/FULFILLED; CLOSED/CANCELLED are terminal states
    // the order moves to explicitly and which an issue must never silently overwrite.
    expect(['OPEN', 'PARTIAL', 'FULFILLED']).toContain(
      computeStatus([{ unit: 'SETS', qtySets: 5, qtyPiecesBySize: null, setsIssued: 5, piecesIssued: 0 }]),
    );
  });
});
