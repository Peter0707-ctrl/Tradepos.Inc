import type { CashRegister, Expense, Product, Sale } from "@/types";

export interface CashDrawerSummary {
  validSales: Sale[];
  totalSalesAll: number;
  totalCashSales: number;
  totalMobileSales: number;
  totalCreditSales: number;
  totalExpensesToday: number;
  totalCogsToday: number;
  grossProfitToday: number;
  netProfitToday: number;
  expectedCash: number;
}

export interface SoldProductSummaryRow {
  name: string;
  quantity: number;
  revenue: number;
  lastCashier: string;
  remainingInStore: number;
  unit: string;
}

const MOBILE_PAYMENT_METHODS = new Set(["MPESA", "AIRTEL_MONEY", "MIXX", "HALOPESA"]);

/** Computes shift cash drawer, payment channel breakdown, COGS, and profit metrics. */
export function computeCashDrawerSummary(
  sales: Sale[],
  expenses: Expense[],
  products: Product[],
  cashRegister: CashRegister
): CashDrawerSummary {
  const validSales = sales.filter((s) => s.status !== "REFUNDED");
  const totalSalesAll = validSales.reduce((acc, s) => acc + s.total, 0);
  const totalCashSales = validSales
    .filter((s) => s.paymentMethod === "CASH")
    .reduce((acc, s) => acc + s.total, 0);
  const totalMobileSales = validSales
    .filter((s) => MOBILE_PAYMENT_METHODS.has(s.paymentMethod))
    .reduce((acc, s) => acc + s.total, 0);
  const totalCreditSales = validSales
    .filter((s) => s.paymentMethod === "CREDIT")
    .reduce((acc, s) => acc + s.total, 0);

  const totalExpensesToday = expenses.reduce((acc, e) => acc + e.amount, 0);

  const totalCogsToday = Math.round(
    validSales.reduce((accSale, s) => {
      const saleCost = s.items.reduce((accItem, it) => {
        const matchedProd = products.find(
          (p) => p.id === it.productId || p.name.toLowerCase() === it.productName.toLowerCase()
        );
        if (matchedProd && matchedProd.buyingPrice > 0) {
          return accItem + matchedProd.buyingPrice * it.quantity;
        }
        return accItem;
      }, 0);
      return accSale + saleCost;
    }, 0)
  );

  const grossProfitToday = totalSalesAll - totalCogsToday;
  const netProfitToday = grossProfitToday - totalExpensesToday;

  const expectedCash =
    cashRegister.openingBalance +
    (totalCashSales > 0 ? totalCashSales : cashRegister.cashSales) +
    cashRegister.cashDeposits -
    cashRegister.cashExpenses -
    cashRegister.cashWithdrawals;

  return {
    validSales,
    totalSalesAll,
    totalCashSales,
    totalMobileSales,
    totalCreditSales,
    totalExpensesToday,
    totalCogsToday,
    grossProfitToday,
    netProfitToday,
    expectedCash,
  };
}

/** Aggregates sold quantities, revenue, and live remaining store stock per product. */
export function computeSoldProductsBreakdown(
  validSales: Sale[],
  products: Product[]
): { soldProductsList: SoldProductSummaryRow[]; totalUnitsSold: number } {
  const soldProductsMap: Record<string, SoldProductSummaryRow> = {};

  for (const s of validSales) {
    for (const item of s.items) {
      const matchedProd = products.find(
        (p) => p.id === item.productId || p.name.toLowerCase() === item.productName.toLowerCase()
      );
      if (!soldProductsMap[item.productName]) {
        soldProductsMap[item.productName] = {
          name: item.productName,
          quantity: 0,
          revenue: 0,
          lastCashier: s.cashierName || "Mhudumu",
          remainingInStore: matchedProd ? matchedProd.stockQuantity : 0,
          unit: matchedProd ? matchedProd.unit : "Pcs",
        };
      }
      soldProductsMap[item.productName].quantity += item.quantity;
      soldProductsMap[item.productName].revenue += item.total;
      if (matchedProd) {
        soldProductsMap[item.productName].remainingInStore = matchedProd.stockQuantity;
      }
    }
  }

  const soldProductsList = Object.values(soldProductsMap).sort((a, b) => b.quantity - a.quantity);
  const totalUnitsSold = soldProductsList.reduce((acc, row) => acc + row.quantity, 0);

  return { soldProductsList, totalUnitsSold };
}
