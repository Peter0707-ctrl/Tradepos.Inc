"use client";

import React, { useState } from "react";
import { useApp } from "@/context/AppContext";
import { getEatDateStr } from "@/lib/timezone";
import { Download, Printer } from "lucide-react";

type ReportTab = "SALES" | "PROFIT" | "INVENTORY" | "EXPENSES" | "DEBTS" | "BRANCH";

function sanitizeCsvCell(val: unknown): string {
  const s = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const ReportsCenterModule: React.FC = () => {
  const { sales, expenses, products, customers, currentBranch, language } = useApp();
  const [reportType, setReportType] = useState<ReportTab>("SALES");

  const validSales = sales.filter((s) => s.status !== "REFUNDED");

  let costMissingCount = 0;
  const getSaleProfit = (s: typeof sales[0]) =>
    s.items.reduce((acc, item) => {
      const prod = products.find(
        (p) => p.id === item.productId || p.name.toLowerCase() === item.productName.toLowerCase()
      );
      const unitCost = prod && prod.buyingPrice > 0 ? prod.buyingPrice : 0;
      if (!prod || prod.buyingPrice <= 0) costMissingCount++;
      return acc + (item.price - unitCost) * item.quantity;
    }, 0);

  const totalSales = validSales.reduce((a, b) => a + b.total, 0);
  const totalGrossProfit = validSales.reduce((a, b) => a + getSaleProfit(b), 0);
  const totalExpenses = expenses.reduce((a, b) => a + b.amount, 0);
  const estProfit = totalGrossProfit - totalExpenses;
  const todayDateStr = getEatDateStr(0);

  const handleExportCsv = () => {
    const headers = [
      "Receipt Number",
      "Date",
      "Customer",
      "Payment Method",
      "Cost Basis (TZS)",
      "Total Sales (TZS)",
      "Net Margin (TZS)",
    ];
    const rows = validSales.map((s) => {
      const saleProfit = getSaleProfit(s);
      const costBasis = Math.max(0, s.total - saleProfit);
      return [
        sanitizeCsvCell(s.saleNumber),
        sanitizeCsvCell(s.createdAt),
        sanitizeCsvCell(s.customerName || "Walk-in"),
        sanitizeCsvCell(s.paymentMethod),
        sanitizeCsvCell(costBasis),
        sanitizeCsvCell(s.total),
        sanitizeCsvCell(saleProfit),
      ].join(",");
    });

    const csvContent = "\uFEFF" + [headers.map(sanitizeCsvCell).join(","), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `crestpos-report-${todayDateStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const totalCustomerDebt = customers.reduce((sum, c) => sum + c.debtBalance, 0);

  return (
    <div className="flex-1 flex flex-col h-full p-4 lg:p-6 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <div>
          <h2 className="text-xl font-black text-[#162709] tracking-tight">
            {language === "sw"
              ? "Ripoti za Biashara & Taarifa za Kifedha"
              : "Commercial Business Reports & Financial Statements"}
          </h2>
          <p className="text-xs text-[#526848]">
            {language === "sw"
              ? "Ripoti rasmi zinazoweza kupakuliwa kama CSV/Excel au kuchapishwa kama PDF."
              : "Audit-ready reporting with real CSV export and printable PDF statements."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl bg-white border border-[#D5E5C4] hover:bg-[#F2F7EB] text-xs font-bold text-[#2A3E1D] flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Printer className="w-4 h-4 text-[#3C6415]" />
            <span>{language === "sw" ? "Chapisha PDF" : "Print PDF"}</span>
          </button>
          <button
            onClick={handleExportCsv}
            className="px-4 py-2 rounded-xl neu-btn text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{language === "sw" ? "Pakua CSV / Excel" : "Export CSV / Excel"}</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-4">
        {[
          { id: "SALES" as ReportTab, label: language === "sw" ? "Mauzo & Mzunguko" : "Sales & Turnover" },
          { id: "PROFIT" as ReportTab, label: language === "sw" ? "Faida & Hasara (P&L)" : "Profit & Loss (P&L)" },
          { id: "INVENTORY" as ReportTab, label: language === "sw" ? "Thamani ya Stoo" : "Inventory Valuation" },
          { id: "EXPENSES" as ReportTab, label: language === "sw" ? "Mchanganuo wa Matumizi" : "Expense Breakdown" },
          { id: "DEBTS" as ReportTab, label: language === "sw" ? "Madeni ya Wateja" : "Accounts Receivable & Debts" },
          { id: "BRANCH" as ReportTab, label: language === "sw" ? "Ulinganifu wa Matawi" : "Branch Comparison" },
        ].map((rep) => (
          <button
            key={rep.id}
            onClick={() => setReportType(rep.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-black shrink-0 transition cursor-pointer ${
              reportType === rep.id
                ? "bg-[#E1FFAC] text-[#162A08] border border-[#9EDE31] shadow-xs"
                : "bg-white text-[#4A613E] border border-[#D5E5C4]"
            }`}
          >
            {rep.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto bg-white rounded-2xl border border-[#D8E6CC] shadow-xs p-6 space-y-6">
        <div className="pb-4 border-b border-[#EDF4E4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-[#162709]">
              {reportType === "SALES"
                ? "Comprehensive Sales Ledger Report"
                : reportType === "PROFIT"
                ? "Statement of Profit or Loss"
                : reportType === "INVENTORY"
                ? "Stock Quantity & Valuation Ledger"
                : reportType === "EXPENSES"
                ? "Itemized Operating Expense Schedule"
                : reportType === "DEBTS"
                ? `Customer Credit Receivables (Total: TZS ${totalCustomerDebt.toLocaleString()})`
                : "Branch Operations Summary"}
            </h3>
            <span className="text-xs text-[#5D7351]">
              Reporting Entity: {currentBranch?.name || "Main Branch"} • {todayDateStr}
            </span>
          </div>
          {costMissingCount > 0 && (
            <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
              {language === "sw"
                ? "Baadhi ya bidhaa hazina bei ya kununulia (buying price = 0)."
                : "Some items have no buying price recorded."}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-[#F7FCF0] border border-[#D2E7BD]">
            <span className="text-xs text-[#566E49] font-bold block">Gross Invoiced Revenue</span>
            <span className="text-xl font-black text-[#162709] mt-0.5 block">
              TZS {totalSales.toLocaleString()}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-[#F7FCF0] border border-[#D2E7BD]">
            <span className="text-xs text-[#566E49] font-bold block">Operating Expenses Deducted</span>
            <span className="text-xl font-black text-rose-700 mt-0.5 block">
              TZS {totalExpenses.toLocaleString()}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-[#F7FCF0] border border-[#D2E7BD]">
            <span className="text-xs text-[#566E49] font-bold block">Calculated Net Operating Surplus</span>
            <span className={`text-xl font-black mt-0.5 block ${estProfit >= 0 ? "text-emerald-800" : "text-rose-700"}`}>
              TZS {estProfit.toLocaleString()}
            </span>
          </div>
        </div>

        <div className="border border-[#EBF2E2] rounded-xl overflow-hidden">
          <table className="w-full text-left text-xs divide-y divide-[#EBF2E2]">
            <thead className="bg-[#F8FAF4] font-bold text-[#4D6340]">
              <tr>
                <th className="py-3 px-4">Line Item / Invoice</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Cost Basis</th>
                <th className="py-3 px-4">Realized Amount</th>
                <th className="py-3 px-4 text-right">Net Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F6EB] text-[#1A2E0A]">
              {validSales.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#65795e]">
                    No transactions recorded yet.
                  </td>
                </tr>
              ) : (
                validSales.map((s) => {
                  const saleProfit = getSaleProfit(s);
                  const costBasis = Math.max(0, s.total - saleProfit);
                  return (
                    <tr key={s.id} className="hover:bg-[#F9FBF6]">
                      <td className="py-3 px-4 font-bold">
                        {s.saleNumber} ({s.customerName || "Walk-in"})
                      </td>
                      <td className="py-3 px-4">{s.paymentMethod}</td>
                      <td className="py-3 px-4 text-[#5D7351]">TZS {costBasis.toLocaleString()}</td>
                      <td className="py-3 px-4 font-black">TZS {s.total.toLocaleString()}</td>
                      <td className="py-3 px-4 text-right font-black text-emerald-800">
                        +TZS {saleProfit.toLocaleString()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
