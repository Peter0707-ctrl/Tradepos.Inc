import { describe, expect, it } from "vitest";
import { clearOfflineQueue, readOfflineQueue, writeOfflineQueue } from "@/lib/offlineQueue";
import {
  computeCashDrawerSummary,
  computeSoldProductsBreakdown,
} from "@/lib/shiftMetrics";
import {
  buildEatIsoTimestamp,
  EAT_TIMEZONE,
  getEatDateStr,
  toEatDateKey,
} from "@/lib/timezone";
import type { CashRegister, Expense, Product, Sale } from "@/types";

describe("EAT Timezone, Cash Drawer Shift Metrics & Offline Queue", () => {
  it("formats dates cleanly in Africa/Dar_es_Salaam (+03:00)", () => {
    expect(EAT_TIMEZONE).toBe("Africa/Dar_es_Salaam");
    expect(getEatDateStr(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(buildEatIsoTimestamp("2026-08-15")).toMatch(/^2026-08-15T\d{2}:\d{2}:\d{2}\+03:00$/);
    // 22:30 UTC on Aug 15 is 01:30 EAT on Aug 16
    expect(toEatDateKey("2026-08-15T22:30:00Z")).toBe("2026-08-16");
  });

  it("computes cash drawer totals excluding refunded sales and using product COGS", () => {
    const products: Product[] = [
      {
        id: "prod-1",
        tenantId: "t-1",
        branchId: "b-1",
        name: "Sukari 1kg",
        sku: "SUG-1",
        barcode: "",
        category: "Chakula",
        brand: "Kilombero",
        buyingPrice: 2500,
        sellingPrice: 3200,
        wholesalePrice: 3000,
        stockQuantity: 18,
        minStock: 5,
        maxStock: 100,
        unit: "Kg",
      },
    ];

    const sales: Sale[] = [
      {
        id: "sale-1",
        tenantId: "t-1",
        branchId: "b-1",
        saleNumber: "POS-001",
        items: [
          { productId: "prod-1", productName: "Sukari 1kg", quantity: 4, price: 3200, total: 12800 },
        ],
        subtotal: 12800,
        tax: 0,
        discount: 0,
        total: 12800,
        paidAmount: 12800,
        balance: 0,
        paymentMethod: "CASH",
        cashierName: "Asha",
        status: "COMPLETED",
        createdAt: "2026-08-15T10:00:00+03:00",
      },
      {
        id: "sale-2",
        tenantId: "t-1",
        branchId: "b-1",
        saleNumber: "POS-002",
        items: [
          { productId: "prod-1", productName: "Sukari 1kg", quantity: 2, price: 3200, total: 6400 },
        ],
        subtotal: 6400,
        tax: 0,
        discount: 0,
        total: 6400,
        paidAmount: 6400,
        balance: 0,
        paymentMethod: "MPESA",
        cashierName: "Asha",
        status: "REFUNDED",
        createdAt: "2026-08-15T11:00:00+03:00",
      },
    ];

    const expenses: Expense[] = [
      {
        id: "exp-1",
        tenantId: "t-1",
        branchId: "b-1",
        title: "Umeme",
        description: "Luku",
        category: "Utilities",
        amount: 2000,
        date: "2026-08-15",
        recordedBy: "Asha",
        paymentMethod: "CASH",
      },
    ];

    const drawer: CashRegister = {
      openingBalance: 10000,
      cashSales: 12800,
      cashExpenses: 2000,
      cashDeposits: 5000,
      cashWithdrawals: 1000,
      actualCash: 24800,
      isOpen: true,
      openedAt: "2026-08-15 08:00",
    };

    const summary = computeCashDrawerSummary(sales, expenses, products, drawer);
    expect(summary.validSales).toHaveLength(1);
    expect(summary.totalSalesAll).toBe(12800);
    expect(summary.totalCashSales).toBe(12800);
    expect(summary.totalCogsToday).toBe(10000);
    expect(summary.grossProfitToday).toBe(2800);
    expect(summary.netProfitToday).toBe(800);
    expect(summary.expectedCash).toBe(24800);

    const breakdown = computeSoldProductsBreakdown(summary.validSales, products);
    expect(breakdown.totalUnitsSold).toBe(4);
    expect(breakdown.soldProductsList[0]?.remainingInStore).toBe(18);
  });

  it("handles offline queue operations safely in non-DOM environments", () => {
    expect(() => writeOfflineQueue([])).not.toThrow();
    expect(() => clearOfflineQueue()).not.toThrow();
    expect(readOfflineQueue()).toEqual([]);
  });
});
