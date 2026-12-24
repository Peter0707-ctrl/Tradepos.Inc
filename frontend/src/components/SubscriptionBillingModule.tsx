"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useApp } from "@/context/AppContext";
import { getEatDateStr } from "@/lib/timezone";
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Receipt,
  Printer,
  X,
  Smartphone,
  Lock,
} from "lucide-react";

type PlanType = "STARTER" | "PROFESSIONAL" | "BUSINESS" | "ENTERPRISE" | "CUSTOM";
type BillingCycle = 1 | 6 | 12;
type MobileCarrier = "mpesa" | "tigopesa" | "airtel" | "halopesa";

interface CustomConfig {
  branches: number;
  traFiscalSync: boolean;
  dedicatedDb: boolean;
  staffTraining: boolean;
}

interface InvoiceRecord {
  invoice: string;
  date: string;
  plan: PlanType;
  durationMonths: number;
  amount: number;
  paymentMethod: string;
  status: "PAID" | "PENDING";
  taxVat: number;
  payerPhone?: string;
  payerEmail?: string;
}

const detectCarrier = (phoneStr: string): MobileCarrier => {
  const clean = phoneStr.replace(/\D/g, "");
  let p = clean;
  if (p.startsWith("255")) {
    p = "0" + p.slice(3);
  }
  const prefix = p.substring(0, 3);
  if (["074", "075", "076"].includes(prefix)) return "mpesa";
  if (["071", "065", "067", "077"].includes(prefix)) return "tigopesa";
  if (["078", "068", "069"].includes(prefix)) return "airtel";
  if (["062", "061"].includes(prefix)) return "halopesa";
  return "mpesa";
};

export const SubscriptionBillingModule: React.FC = () => {
  const { business, renewSubscription, auditLogs, language } = useApp();

  const isSw = language === "sw";

  // Modal & Selection States
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<PlanType>(
    (business?.subscriptionPlan as PlanType) || "PROFESSIONAL"
  );
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(1);
  const [paymentMethodMode, setPaymentMethodMode] = useState<"mobile" | "lipa_namba">("mobile");

  // Custom Plan Configurator state
  const [customConfig, setCustomConfig] = useState<CustomConfig>({
    branches: 10,
    traFiscalSync: true,
    dedicatedDb: true,
    staffTraining: false,
  });

  // Payer details & Mobile Carrier auto-detection
  const [payerPhone, setPayerPhone] = useState(business?.phone || "0754123456");
  const [selectedCarrier, setSelectedCarrier] = useState<MobileCarrier>(() =>
    detectCarrier(business?.phone || "0754123456")
  );
  const [payerEmail] = useState(business?.email || "support@crestpos.business");
  const [lipaReferenceCode, setLipaReferenceCode] = useState("");

  const handlePhoneChange = (val: string) => {
    setPayerPhone(val);
    const detected = detectCarrier(val);
    setSelectedCarrier(detected);
  };

  // Processing & Receipt
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<InvoiceRecord | null>(null);
  const [gatewayStep, setGatewayStep] = useState<"idle" | "awaiting_pin" | "unverified" | "pending_manual">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [currentTrackingId, setCurrentTrackingId] = useState("");
  const [gatewayNotice, setGatewayNotice] = useState("");
  const [pollCountdown, setPollCountdown] = useState(25);
  const [dbInvoices, setDbInvoices] = useState<InvoiceRecord[]>([]);

  useEffect(() => {
    let active = true;
    fetch("/api/pesapal/status?list=1", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { payments?: InvoiceRecord[] } | null) => {
        if (active && data && Array.isArray(data.payments)) {
          setDbInvoices(
            data.payments.map((p) => ({
              ...p,
              taxVat: Math.round((Number(p.amount) || 0) * (18 / 118)),
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [business?.subscriptionStatus, business?.subscriptionPlan]);

  // Price calculations
  const calculatePlanMonthlyBase = (plan: PlanType): number => {
    switch (plan) {
      case "STARTER":
        return 20000;
      case "PROFESSIONAL":
        return 50000;
      case "BUSINESS":
        return 75000;
      case "ENTERPRISE":
      case "CUSTOM": {
        const baseBranches = 5;
        const extraBranches = Math.max(0, customConfig.branches - baseBranches);
        let monthly = 75000 + extraBranches * 15000;
        if (customConfig.traFiscalSync) monthly += 25000;
        if (customConfig.dedicatedDb) monthly += 25000;
        return monthly;
      }
      default:
        return 50000;
    }
  };

  const getDiscountPercent = (cycle: BillingCycle): number => {
    if (cycle === 6) return 10;
    if (cycle === 12) return 20;
    return 0;
  };

  const calculateTotal = (plan: PlanType, cycle: BillingCycle): number => {
    const base = calculatePlanMonthlyBase(plan);
    const subtotal = base * cycle;
    const discount = Math.round(subtotal * (getDiscountPercent(cycle) / 100));
    const oneTime = (plan === "CUSTOM" || plan === "ENTERPRISE") && customConfig.staffTraining ? 100000 : 0;
    return subtotal - discount + oneTime;
  };

  const finalTotal = calculateTotal(selectedPlan, billingCycle);
  const vatAmount = Math.round(finalTotal * (18 / 118));

  // Payment History (PostgreSQL records + verified audit logs)
  const paymentHistory: InvoiceRecord[] =
    dbInvoices.length > 0
      ? dbInvoices
      : auditLogs
          .filter((log) => log.action === "SUBSCRIPTION_RENEWED" || log.action === "BUSINESS_REGISTERED")
          .map((log, idx) => {
            const matchInvoice = log.details.match(/INV-[\w-]+/);
            const matchAmt = log.details.match(/TZS\s*([\d,]+)/);
            const invoiceNumber = matchInvoice
              ? matchInvoice[0]
              : `INV-${getEatDateStr(0).slice(0, 4)}-${100000 + idx}`;
            const parsedAmount = matchAmt ? parseInt(matchAmt[1].replace(/,/g, ""), 10) : 50000;
            const isCustom = log.details.includes("CUSTOM");
            const isBusiness = log.details.includes("BUSINESS");
            const isStarter = log.details.includes("STARTER");
            const planName: PlanType = isCustom
              ? "CUSTOM"
              : isBusiness
              ? "BUSINESS"
              : isStarter
              ? "STARTER"
              : "PROFESSIONAL";

            return {
              invoice: invoiceNumber,
              date: log.timestamp.split("T")[0]?.split(" ")[0] || getEatDateStr(0),
              plan: planName,
              durationMonths: 1,
              amount: isNaN(parsedAmount) ? 50000 : parsedAmount,
              paymentMethod: log.details.includes("LIPA") ? "Lipa Namba" : "Approved Payment Channel",
              status: "PAID" as const,
              taxVat: Math.round((isNaN(parsedAmount) ? 50000 : parsedAmount) * (18 / 118)),
            };
          });

  const handleOpenCheckout = (planToSelect: PlanType) => {
    setSelectedPlan(planToSelect);
    setErrorMessage("");
    setGatewayNotice("");
    setCurrentTrackingId("");
    setPollCountdown(25);
    setGatewayStep("idle");
    setSelectedCarrier(detectCarrier(payerPhone));
    setIsCheckoutOpen(true);
  };

  const handleInitiateGatewayPayment = async () => {
    setIsProcessing(true);
    setErrorMessage("");
    setGatewayNotice("");

    try {
      const res = await fetch("/api/pesapal/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: selectedPlan,
          durationMonths: billingCycle,
          currency: "TZS",
          customerName: business?.name || "TradePOS Merchant",
          customerPhone: payerPhone,
          customerEmail: payerEmail,
          customDetails:
            selectedPlan === "CUSTOM" || selectedPlan === "ENTERPRISE"
              ? customConfig
              : undefined,
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        orderTrackingId?: string;
        redirectUrl?: string;
      };

      if (!res.ok) {
        throw new Error(
          data.error ||
            (isSw ? "Hitilafu kwenye njia ya malipo" : "Payment channel unavailable")
        );
      }

      if (data.orderTrackingId) {
        setCurrentTrackingId(data.orderTrackingId);
      }

      setPollCountdown(25);
      setGatewayStep("awaiting_pin");
      setIsProcessing(false);

      if (data.redirectUrl) {
        window.open(data.redirectUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      setErrorMessage(
        msg ||
          (isSw ? "Hitilafu wakati wa kuanzisha malipo" : "Error starting payment")
      );
      setIsProcessing(false);
    }
  };

  const handleConfirmSuccessfulPayment = useCallback(
    (methodName: string, refCode?: string) => {
      setIsProcessing(true);
      const invoiceNum = refCode || `INV-${getEatDateStr(0).replace(/-/g, "")}`;

      renewSubscription({
        planName: selectedPlan,
        durationMonths: billingCycle,
        amount: finalTotal,
        paymentMethod: methodName,
        invoiceNumber: invoiceNum,
      });

      const receiptRecord: InvoiceRecord = {
        invoice: invoiceNum,
        date: getEatDateStr(0),
        plan: selectedPlan,
        durationMonths: billingCycle,
        amount: finalTotal,
        paymentMethod: methodName,
        status: "PAID",
        taxVat: vatAmount,
        payerPhone,
        payerEmail,
      };

      setActiveReceipt(receiptRecord);
      setIsProcessing(false);
      setIsCheckoutOpen(false);
      setGatewayStep("idle");
    },
    [billingCycle, finalTotal, payerEmail, payerPhone, renewSubscription, selectedPlan, vatAmount]
  );

  const handleRecheckStatus = async () => {
    if (!currentTrackingId) return;
    setIsProcessing(true);
    setErrorMessage("");

    try {
      const res = await fetch(
        `/api/pesapal/status?orderTrackingId=${encodeURIComponent(currentTrackingId)}`
      );
      const statusData = (await res.json()) as {
        completed?: boolean;
        paymentMethod?: string;
        confirmationCode?: string;
        error?: string;
      };

      if (statusData.completed) {
        handleConfirmSuccessfulPayment(
          statusData.paymentMethod || `Approved Channel (${selectedCarrier.toUpperCase()})`,
          statusData.confirmationCode || currentTrackingId
        );
      } else {
        setErrorMessage(
          isSw
            ? "Njia ya malipo bado haijathibitisha makato kutoka kwenye mtandao wako. Subiri kidogo au tuma kumbukumbu ya SMS kwa uhakiki."
            : "Payment has not been verified yet. Please wait a moment or submit SMS reference for verification."
        );
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "";
      setErrorMessage(
        msg ||
          (isSw ? "Hitilafu wakati wa kukagua hali ya malipo" : "Error verifying payment")
      );
    } finally {
      setIsProcessing(false);
    }
  };

  useEffect(() => {
    if (gatewayStep !== "awaiting_pin") return;

    let isActive = true;

    const timer = setInterval(async () => {
      if (currentTrackingId) {
        try {
          const res = await fetch(
            `/api/pesapal/status?orderTrackingId=${encodeURIComponent(currentTrackingId)}`
          );
          const statusData = (await res.json()) as {
            completed?: boolean;
            paymentMethod?: string;
            confirmationCode?: string;
          };

          if (statusData.completed) {
            clearInterval(timer);
            if (isActive) {
              handleConfirmSuccessfulPayment(
                statusData.paymentMethod || `Approved Channel (${selectedCarrier.toUpperCase()})`,
                statusData.confirmationCode || currentTrackingId
              );
            }
            return;
          }
        } catch {
          // Wait for next poll tick
        }
      }

      setPollCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          if (isActive) {
            setGatewayStep("unverified");
          }
          return 0;
        }
        return prev - 1;
      });
    }, 2000);

    return () => {
      isActive = false;
      clearInterval(timer);
    };
  }, [gatewayStep, currentTrackingId, selectedCarrier, handleConfirmSuccessfulPayment]);

  const handleVerifyLipaCode = async () => {
    const cleanCode = lipaReferenceCode.trim().toUpperCase();
    if (cleanCode.length < 6) {
      setErrorMessage(
        isSw
          ? "Tafadhali weka nambari sahihi ya uthibitisho wa SMS (herufi au tarakimu 6+)."
          : "Please enter a valid SMS transaction reference code (6+ characters)."
      );
      return;
    }
    setIsProcessing(true);
    setErrorMessage("");
    try {
      const res = await fetch("/api/pesapal/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "lipa_namba_manual",
          manualReference: cleanCode,
          plan: selectedPlan,
          durationMonths: billingCycle,
          customerName: business?.name || "Merchant",
          customerPhone: payerPhone,
          customerEmail: payerEmail,
          customDetails:
            selectedPlan === "CUSTOM" || selectedPlan === "ENTERPRISE"
              ? customConfig
              : undefined,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.success) {
        setErrorMessage(data.error || "Imeshindikana kutuma kumbukumbu kwa uhakiki.");
        return;
      }
      setGatewayNotice(
        data.message ||
          (isSw
            ? "Ombi la uhakiki limepokelewa. Leseni itawashwa mara tu muamala utakapothibitishwa."
            : "Verification request submitted. License activates once confirmed.")
      );
      setGatewayStep("pending_manual");
      setLipaReferenceCode("");
    } catch {
      setErrorMessage("Hitilafu ya mtandao wakati wa kutuma kumbukumbu.");
    } finally {
      setIsProcessing(false);
    }
  };

  const currentPlan = (business?.subscriptionPlan as PlanType) || "PROFESSIONAL";

  const formatCycleText = (cycle: BillingCycle) => {
    if (cycle === 1) return isSw ? "Mwezi 1 (Siku 30)" : "Monthly (30 Days)";
    if (cycle === 6) return isSw ? "Miezi 6 (10% Punguzo)" : "6 Months (10% Off)";
    return isSw ? "Mwaka 1 (20% Punguzo)" : "1 Year (20% Off)";
  };

  return (
    <div className="flex-1 flex flex-col h-full p-4 lg:p-6 overflow-y-auto space-y-6">
      {/* Header (AjiraMarket Style Image 3) */}
      <div>
        <h2 className="text-2xl font-black text-[#0F172A] tracking-tight">
          {isSw ? "Vifurushi, Malipo & Hali ya Leseni" : "Subscription & Billing License"}
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          {isSw
            ? "Lipa mara moja na upate huduma zote za TradePOS, usimamizi wa matawi na risiti za kodi moja kwa moja."
            : "Review your business tier, billing cycles, automated mobile money receipts, and multi-branch feature quotas."}
        </p>
      </div>

      {/* Billing Cycle Switcher Pills on the Page (Image 3 Reference) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-3xl bg-slate-50 border border-slate-200/80">
        <div className="flex items-center gap-2">
          <span className="text-xs font-black text-slate-700 uppercase tracking-wider">
            {isSw ? "Muda wa Malipo:" : "Billing Period:"}
          </span>
          <span className="text-xs text-slate-500">
            {isSw ? "(Pata punguzo kwa kulipia miezi mingi)" : "(Save more on long-term subscriptions)"}
          </span>
        </div>

        <div className="inline-flex bg-white p-1 rounded-2xl border border-slate-200 shadow-xs">
          {[
            { cycle: 1 as BillingCycle, label: isSw ? "Mwezi 1" : "1 Month", discount: "" },
            { cycle: 6 as BillingCycle, label: isSw ? "Miezi 6" : "6 Months", discount: "10% OFF" },
            { cycle: 12 as BillingCycle, label: isSw ? "Mwaka 1" : "1 Year", discount: "20% OFF" },
          ].map((item) => {
            const isSelected = billingCycle === item.cycle;
            return (
              <button
                key={item.cycle}
                type="button"
                onClick={() => setBillingCycle(item.cycle)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                  isSelected
                    ? "bg-[#233C0D] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                }`}
              >
                <span>{item.label}</span>
                {item.discount && (
                  <span
                    className={`text-[9px] font-black px-1.5 py-0.2 rounded-md ${
                      isSelected ? "bg-white/20 text-white" : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {item.discount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Plan Cards Grid (TradePOS Brand Palette) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch pt-2">
        {/* CARD 1: STARTER */}
        <div className="bg-white rounded-3xl p-6 border-2 border-slate-200 shadow-xs flex flex-col justify-between transition hover:shadow-md">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-wider">
                {isSw ? "KIFURUSHI CHA AWALI" : "STARTER TIER"}
              </span>
              <span className="text-[10px] text-slate-500 font-bold">
                {formatCycleText(billingCycle)}
              </span>
            </div>

            <h3 className="text-xl font-black text-[#152709]">
              {isSw ? "Starter POS" : "Starter POS"}
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-5">
              {isSw ? "Inafaa kwa maduka madogo, vijiwe vya mauzo na wajasiriamali wapya." : "Ideal for single retail shops, kiosks and upcoming traders."}
            </p>

            <div className="mb-6">
              <span className="text-3xl font-black text-[#152709]">
                TZS {calculateTotal("STARTER", billingCycle).toLocaleString()}
              </span>
              <span className="text-xs text-slate-500 font-medium">
                {" "}
                / {billingCycle === 1 ? (isSw ? "mwezi" : "month") : `${billingCycle} ${isSw ? "miezi" : "months"}`}
              </span>
            </div>

            <ul className="space-y-3 text-xs text-slate-600">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Tawi 1 la Biashara (Single Branch)" : "1 Business Branch"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Wafanyakazi hadi 2 (Wauzaji)" : "Up to 2 Staff Accounts"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Stoo, Bidhaa & Mauzo ya Kila Siku" : "Basic Inventory & Daily Sales"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Ripoti za Z-Report ya Kufunga Siku" : "Daily Z-Report & Receipt Print"}</span>
              </li>
            </ul>
          </div>

          <button
            onClick={() => handleOpenCheckout("STARTER")}
            className="mt-8 w-full py-3.5 rounded-2xl bg-[#233C0D] hover:bg-[#182C08] text-white text-xs font-black tracking-wider uppercase transition shadow-xs"
          >
            {currentPlan === "STARTER"
              ? isSw
                ? "Huisha Kifurushi Hiki"
                : "Renew Starter"
              : isSw
              ? "Chagua Starter"
              : "Select Starter"}
          </button>
        </div>

        {/* CARD 2: PROFESSIONAL (TRADE POS RECOMMENDED) */}
        <div className="bg-white rounded-3xl p-6 border-2 border-[#8ECE28] shadow-lg flex flex-col justify-between relative transition hover:shadow-xl">
          <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 bg-[#233C0D] text-white text-[11px] font-black px-4 py-0.5 rounded-full uppercase tracking-wider shadow-xs">
            {isSw ? "INAYOPENDEKEZWA" : "RECOMMENDED"}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-3 pt-1">
              <span className="px-3 py-1 rounded-full bg-[#E1FFAC] text-[#192E08] text-[10px] font-black uppercase tracking-wider">
                {isSw ? "MPANGO WA KAWAIDA" : "STANDARD PLAN"}
              </span>
              <span className="text-[10px] text-slate-500 font-bold">
                {formatCycleText(billingCycle)}
              </span>
            </div>

            <h3 className="text-xl font-black text-[#152709]">
              {isSw ? "Professional Retail" : "Professional Retail"}
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-5">
              {isSw ? "Maduka ya kati, jumla na mnyororo unaokua kwa kasi." : "Medium retail stores, wholesale & fast-growing chains."}
            </p>

            <div className="mb-6">
              <span className="text-3xl font-black text-[#152709]">
                TZS {calculateTotal("PROFESSIONAL", billingCycle).toLocaleString()}
              </span>
              <span className="text-xs text-slate-500 font-medium">
                {" "}
                / {billingCycle === 1 ? (isSw ? "mwezi" : "month") : `${billingCycle} ${isSw ? "miezi" : "months"}`}
              </span>
            </div>

            <ul className="space-y-3 text-xs text-slate-600">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Matawi hadi 5 & Maghala ya Bidhaa" : "Up to 5 Branches & Warehouses"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Wafanyakazi Bila Kikomo" : "Unlimited Staff Accounts & Roles"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Msaidizi wa AI (Copetra AI Coach)" : "AI Business Assistant (Copetra)"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Duka la Mtandaoni & Utoaji Oda" : "Online Store & Dispatch Tracker"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Uhasibu wa Faida & Hasara (P&L)" : "Full P&L Accounting & Audit"}</span>
              </li>
            </ul>
          </div>

          <button
            onClick={() => handleOpenCheckout("PROFESSIONAL")}
            className="mt-8 w-full py-3.5 rounded-2xl bg-[#233C0D] hover:bg-[#182C08] text-white text-xs font-black tracking-wider uppercase transition shadow-md"
          >
            {currentPlan === "PROFESSIONAL"
              ? isSw
                ? "Huisha Professional"
                : "Renew Professional"
              : isSw
              ? "Chagua Professional"
              : "Select Professional"}
          </button>
        </div>

        {/* CARD 3: BUSINESS CHAIN (ALL-IN-ONE BADGE LIKE AJIRAMARKET IMAGE 3) */}
        <div className="bg-white rounded-3xl p-6 border-2 border-slate-900 shadow-lg flex flex-col justify-between relative transition hover:shadow-xl">
          <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 bg-slate-900 text-white text-[11px] font-black px-4 py-0.5 rounded-full uppercase tracking-wider shadow-xs">
            {isSw ? "MFUMO MZIMA WA MATAWI" : "ALL-IN-ONE CHAIN SUITE"}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-3 pt-1">
              <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-800 text-[10px] font-black uppercase tracking-wider">
                {isSw ? "MATAWI MENGI" : "CHAIN ENTERPRISE"}
              </span>
              <span className="text-[10px] text-slate-500 font-bold">
                {formatCycleText(billingCycle)}
              </span>
            </div>

            <h3 className="text-xl font-black text-slate-900">
              {isSw ? "Business Chain" : "Business Chain"}
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-5">
              {isSw ? "Matawi mengi, usambazaji wa jumla na ripoti za WhatsApp kwa bosi." : "Large retail chains, multi-warehouse & distribution."}
            </p>

            <div className="mb-6">
              <span className="text-3xl font-black text-slate-900">
                TZS {calculateTotal("BUSINESS", billingCycle).toLocaleString()}
              </span>
              <span className="text-xs text-slate-500 font-medium">
                {" "}
                / {billingCycle === 1 ? (isSw ? "mwezi" : "month") : `${billingCycle} ${isSw ? "miezi" : "months"}`}
              </span>
            </div>

            <ul className="space-y-3 text-xs text-slate-600">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Matawi & Maghala Bila Kikomo" : "Unlimited Branches & Warehouses"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Uhamishaji wa Bidhaa Baina ya Matawi" : "Inter-Branch Stock Transfers"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Bei za Jumla & Rejareja (Multi-Tier)" : "Multi-Tier Wholesale Pricing"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Ripoti za WhatsApp kwa Bosi Kiotomatiki" : "Automated WhatsApp Boss Alerts"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Usaidizi Maalum wa Kiufundi (24/7)" : "24/7 Priority Support Specialist"}</span>
              </li>
            </ul>
          </div>

          <button
            onClick={() => handleOpenCheckout("BUSINESS")}
            className="mt-8 w-full py-3.5 rounded-2xl bg-[#233C0D] hover:bg-[#182C08] text-white text-xs font-black tracking-wider uppercase transition shadow-md"
          >
            {currentPlan === "BUSINESS"
              ? isSw
                ? "Huisha Business Chain"
                : "Renew Business Chain"
              : isSw
              ? "Chagua Business Chain"
              : "Select Business Chain"}
          </button>
        </div>

        {/* CARD 4: CUSTOM PLAN (ENTERPRISE / TRA INTEGRATION) */}
        <div className="bg-white rounded-3xl p-6 border-2 border-slate-200 shadow-xs flex flex-col justify-between transition hover:shadow-md">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-wider">
                {isSw ? "KIFURUSHI MAALUM" : "CUSTOM ENTERPRISE"}
              </span>
              <span className="text-[10px] text-slate-500 font-bold">
                {formatCycleText(billingCycle)}
              </span>
            </div>

            <h3 className="text-xl font-black text-[#152709]">
              {isSw ? "Custom Plan" : "Custom Plan"}
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-5">
              {isSw ? "Sanidi matawi, muunganisho wa TRA EFD na seva binafsi." : "Tailored to your exact branch size, TRA integration & server SLA."}
            </p>

            <div className="mb-4">
              <span className="text-3xl font-black text-[#152709]">
                TZS {calculateTotal("CUSTOM", billingCycle).toLocaleString()}
              </span>
              <span className="text-xs text-slate-500 font-medium">
                {" "}
                / {billingCycle === 1 ? (isSw ? "mwezi" : "month") : `${billingCycle} ${isSw ? "miezi" : "months"}`}
              </span>
            </div>

            {/* Quick in-card branch configurator toggle */}
            <div className="mb-4 p-3 rounded-2xl bg-slate-50 text-xs space-y-2">
              <div className="flex justify-between font-bold text-slate-700">
                <span>{isSw ? "Matawi ya Biashara:" : "Configured Branches:"}</span>
                <span className="text-[#233C0D] font-black">{customConfig.branches}</span>
              </div>
              <input
                type="range"
                min={5}
                max={50}
                step={1}
                value={customConfig.branches}
                onChange={(e) =>
                  setCustomConfig((prev) => ({ ...prev, branches: parseInt(e.target.value, 10) }))
                }
                className="w-full accent-[#48791B] cursor-pointer"
              />
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-600 font-bold">
                  <input
                    type="checkbox"
                    checked={customConfig.traFiscalSync}
                    onChange={(e) =>
                      setCustomConfig((prev) => ({ ...prev, traFiscalSync: e.target.checked }))
                    }
                    className="w-3.5 h-3.5 accent-[#48791B] rounded"
                  />
                  <span>TRA EFD/VFD</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-600 font-bold">
                  <input
                    type="checkbox"
                    checked={customConfig.dedicatedDb}
                    onChange={(e) =>
                      setCustomConfig((prev) => ({ ...prev, dedicatedDb: e.target.checked }))
                    }
                    className="w-3.5 h-3.5 accent-[#48791B] rounded"
                  />
                  <span>Private DB</span>
                </label>
              </div>
            </div>

            <ul className="space-y-2 text-xs text-slate-600">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Matawi 5 hadi 50+ kulingana na mahitaji" : "Configurable 5 to 50+ Branches"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Muunganisho Rasmi wa TRA EFD / VFD" : "TRA EFD / VFD Fiscal Integration"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Seva Binafsi & Backup Maalum (99.99%)" : "Dedicated Database & Backup Partition"}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#3E6517] shrink-0 mt-0.5" />
                <span>{isSw ? "Mafunzo ya Wafanyakazi Dukani" : "On-Site Staff Setup & Training"}</span>
              </li>
            </ul>
          </div>

          <button
            onClick={() => handleOpenCheckout("CUSTOM")}
            className="mt-8 w-full py-3.5 rounded-2xl bg-[#233C0D] hover:bg-[#182C08] text-white text-xs font-black tracking-wider uppercase transition shadow-xs"
          >
            {isSw ? "Lipa Custom Plan" : "Checkout Custom Plan"}
          </button>
        </div>
      </div>

      {/* Payment History & Invoices Ledger */}
      <div className="bg-white rounded-3xl p-5 lg:p-6 border border-slate-200 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h4 className="font-extrabold text-sm text-[#152709]">
              {isSw ? "Kumbukumbu za Malipo & Risiti za Leseni" : "Billing & Payment Transaction Records"}
            </h4>
            <p className="text-xs text-slate-500">
              {isSw
                ? "Orodha kamili ya malipo yaliyohakikiwa kupitia njia rasmi za malipo au Lipa Namba."
                : "Official ledger of verified payments via approved payment channels or Lipa Namba."}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs divide-y divide-slate-100">
            <thead className="bg-slate-50 font-bold text-slate-600">
              <tr>
                <th className="py-3 px-3.5">{isSw ? "Nambari ya Ankara / Risiti" : "Invoice / Receipt #"}</th>
                <th className="py-3 px-3.5">{isSw ? "Tarehe" : "Billing Date"}</th>
                <th className="py-3 px-3.5">{isSw ? "Kifurushi" : "Plan"}</th>
                <th className="py-3 px-3.5">{isSw ? "Njia ya Malipo" : "Payment Method"}</th>
                <th className="py-3 px-3.5">{isSw ? "Kiasi (TZS)" : "Amount (TZS)"}</th>
                <th className="py-3 px-3.5">{isSw ? "Hali" : "Status"}</th>
                <th className="py-3 px-3.5 text-right">{isSw ? "Kitendo" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {paymentHistory.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    {isSw ? "Bado hakuna kumbukumbu za malipo." : "No billing history recorded yet."}
                  </td>
                </tr>
              ) : (
                paymentHistory.map((p, idx) => (
                  <tr key={idx} className="hover:bg-slate-50 transition">
                    <td className="py-3 px-3.5 font-bold font-mono text-slate-900">{p.invoice}</td>
                    <td className="py-3 px-3.5 text-slate-500">{p.date}</td>
                    <td className="py-3 px-3.5 font-bold">{p.plan}</td>
                    <td className="py-3 px-3.5 text-slate-600">{p.paymentMethod}</td>
                    <td className="py-3 px-3.5 font-black text-slate-900">TZS {p.amount.toLocaleString()}</td>
                    <td className="py-3 px-3.5">
                      <span className="font-black text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 text-[11px]">
                        {isSw ? "IMELIPWA" : "PAID"}
                      </span>
                    </td>
                    <td className="py-3 px-3.5 text-right">
                      <button
                        onClick={() => setActiveReceipt(p)}
                        className="px-2.5 py-1 text-[11px] font-bold text-[#233C0D] hover:bg-[#EAF3DE] rounded-lg transition inline-flex items-center gap-1"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>{isSw ? "Tazama Risiti" : "View Receipt"}</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CHECKOUT MODAL (TRADEPOS BRAND BACKGROUND & FRAMELESS INPUT) */}
      {isCheckoutOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 lg:p-6 overflow-y-auto">
          {/* Modal Container with TradePOS background color - completely frameless (no border) */}
          <div className="bg-[#F4FAF0] rounded-3xl max-w-lg w-full shadow-2xl overflow-hidden flex flex-col my-auto border-0">
            {/* Modal Header Bar */}
            <div className="p-6 pb-2 flex items-start justify-between">
              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E1FFAC] text-[#192E08] text-[10px] font-black uppercase tracking-wider mb-2">
                  <span>TRADEPOS DIRECT CHECKOUT</span>
                </div>
                <h3 className="text-xl font-black text-[#152709] tracking-tight">
                  TradePOS {selectedPlan} License
                </h3>
                <p className="text-xs text-[#526848] mt-0.5 font-medium">
                  {formatCycleText(billingCycle)}
                </p>
              </div>

              <button
                onClick={() => {
                  setIsCheckoutOpen(false);
                  setGatewayStep("idle");
                }}
                className="p-2 rounded-full hover:bg-black/5 text-[#4A643B] hover:text-[#182C08] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 pt-2 space-y-4">
              {errorMessage && (
                <div className="p-3 rounded-2xl bg-red-50 text-red-800 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* PAYMENT AMOUNT (FRAMELESS) */}
              <div className="py-2 px-1 flex items-end justify-between border-b border-[#E2ECD5]">
                <div>
                  <span className="text-[11px] font-black text-[#5B754E] uppercase tracking-wider block">
                    {isSw ? "KIASI CHA MALIPO" : "PAYMENT AMOUNT"}
                  </span>
                  <span className="text-3xl font-black text-[#152709] tracking-tight mt-0.5 block">
                    TZS {finalTotal.toLocaleString()}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-xs font-black text-[#152709] block">
                    {selectedPlan}
                  </span>
                  <span className="flex items-center justify-end gap-1 text-[11px] text-[#3E6517] font-bold mt-0.5">
                    <Lock className="w-3 h-3" />
                    <span>{isSw ? "Muamala Salama" : "Secure Payment"}</span>
                  </span>
                </div>
              </div>

              {/* SELECT NETWORK (FRAMELESS WITH REALISTIC LOGOS) */}
              <div>
                <div className="flex items-center justify-between mb-2 px-1">
                  <span className="text-xs font-bold text-[#1F3609]">
                    {isSw ? "Chagua Mtandao:" : "Select Network:"}
                  </span>
                  <span className="text-[11px] text-[#3E6517] font-semibold">
                    {isSw ? "Inajichagua kwa namba ya simu" : "Auto-selects from phone"}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {/* M-PESA */}
                  <button
                    type="button"
                    onClick={() => setSelectedCarrier("mpesa")}
                    className={`py-3 px-2 rounded-2xl text-center transition border-0 ${
                      selectedCarrier === "mpesa"
                        ? "bg-[#E1FFAC] ring-2 ring-[#70B419]"
                        : "bg-[#E8F3DD]/80 hover:bg-[#E8F3DD]"
                    }`}
                  >
                    <div className="text-sm font-black tracking-tight leading-none mb-1">
                      <span className="text-[#00853F]">M-</span>
                      <span className="text-[#E60000]">Pesa</span>
                    </div>
                    <div className="text-[10px] text-[#4F6742] font-semibold">Vodacom</div>
                  </button>

                  {/* TIGO PESA */}
                  <button
                    type="button"
                    onClick={() => setSelectedCarrier("tigopesa")}
                    className={`py-3 px-2 rounded-2xl text-center transition border-0 ${
                      selectedCarrier === "tigopesa"
                        ? "bg-[#E1FFAC] ring-2 ring-[#70B419]"
                        : "bg-[#E8F3DD]/80 hover:bg-[#E8F3DD]"
                    }`}
                  >
                    <div className="text-sm font-black text-[#00377B] tracking-tight leading-none mb-1">
                      Tigo Pesa
                    </div>
                    <div className="text-[10px] text-[#4F6742] font-semibold">Mixx / Tigo</div>
                  </button>

                  {/* AIRTEL */}
                  <button
                    type="button"
                    onClick={() => setSelectedCarrier("airtel")}
                    className={`py-3 px-2 rounded-2xl text-center transition border-0 ${
                      selectedCarrier === "airtel"
                        ? "bg-[#E1FFAC] ring-2 ring-[#70B419]"
                        : "bg-[#E8F3DD]/80 hover:bg-[#E8F3DD]"
                    }`}
                  >
                    <div className="text-sm font-black text-[#E60000] tracking-tight leading-none mb-1">
                      Airtel
                    </div>
                    <div className="text-[10px] text-[#4F6742] font-semibold">Money</div>
                  </button>

                  {/* HALOPESA */}
                  <button
                    type="button"
                    onClick={() => setSelectedCarrier("halopesa")}
                    className={`py-3 px-2 rounded-2xl text-center transition border-0 ${
                      selectedCarrier === "halopesa"
                        ? "bg-[#E1FFAC] ring-2 ring-[#70B419]"
                        : "bg-[#E8F3DD]/80 hover:bg-[#E8F3DD]"
                    }`}
                  >
                    <div className="text-sm font-black text-[#FF6600] tracking-tight leading-none mb-1">
                      HaloPesa
                    </div>
                    <div className="text-[10px] text-[#4F6742] font-semibold">Halotel</div>
                  </button>
                </div>
              </div>

              {/* PAYMENT PHONE NUMBER (COMPLETELY FRAMELESS) */}
              <div>
                <label className="block text-xs font-semibold text-[#1F3609] mb-1.5 px-1">
                  {isSw
                    ? "Namba ya Simu ya Malipo (M-Pesa, Tigo Pesa, Airtel, HaloPesa)"
                    : "Payment Phone Number (M-Pesa, Tigo Pesa, Airtel, HaloPesa)"}
                </label>
                <div className="relative">
                  <input
                    type="tel"
                    value={payerPhone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    placeholder="0754123456 / 0654123456"
                    className="w-full bg-[#E8F3DD] hover:bg-[#E2EED4] focus:bg-[#DCEAD0] rounded-2xl px-5 py-4 text-base font-bold text-[#152709] placeholder:text-[#7A956C] border-0 focus:outline-hidden transition"
                  />
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black text-[#233C0D] uppercase tracking-wider">
                    {selectedCarrier === "mpesa" && "Vodacom"}
                    {selectedCarrier === "tigopesa" && "Tigo"}
                    {selectedCarrier === "airtel" && "Airtel"}
                    {selectedCarrier === "halopesa" && "Halotel"}
                  </div>
                </div>
                <p className="text-[11px] text-[#556D48] mt-1.5 px-1 font-medium">
                  {isSw
                    ? "Simu yako itapokea ujumbe wa kuweka namba yako ya siri (PIN) kukamilisha malipo."
                    : "Your phone will receive a prompt to enter your PIN to complete payment."}
                </p>
              </div>

              {/* SUBMIT BUTTON */}
              {gatewayStep === "idle" ? (
                <div>
                  <button
                    type="button"
                    onClick={handleInitiateGatewayPayment}
                    disabled={isProcessing}
                    className="w-full py-4 rounded-2xl bg-[#233C0D] hover:bg-[#182C08] text-white text-xs font-black tracking-wider uppercase shadow-md transition flex items-center justify-center gap-2 border-0"
                  >
                    {isProcessing ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Smartphone className="w-4 h-4" />
                    )}
                    <span>
                      {isProcessing
                        ? isSw
                          ? "Inaunganisha na njia ya malipo..."
                          : "Connecting to payment channel..."
                        : isSw
                        ? "LIPA SASA KWA SIMU (TUMA MAOMBI YA PIN)"
                        : "PAY NOW VIA MOBILE (SEND PIN REQUEST)"}
                    </span>
                  </button>

                  {/* Secondary Till toggle */}
                  <div className="mt-3 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        setPaymentMethodMode(paymentMethodMode === "lipa_namba" ? "mobile" : "lipa_namba")
                      }
                      className="text-[11px] font-bold text-[#556D48] hover:text-[#233C0D] transition"
                    >
                      {paymentMethodMode === "lipa_namba"
                        ? isSw
                          ? "Rudi kwenye Malipo ya Simu (STK Push)"
                          : "Back to Mobile Push"
                        : isSw
                        ? "Au Lipa kwa Namba ya Till (5542109)"
                        : "Or Pay via Till Number (5542109)"}
                    </button>
                  </div>

                  {paymentMethodMode === "lipa_namba" && (
                    <div className="p-4 rounded-2xl bg-[#E8F3DD] space-y-3 mt-2 border-0">
                      <div className="text-xs text-[#4F6742] font-medium">
                        {isSw
                          ? `Tuma TZS ${finalTotal.toLocaleString()} kwenda Till 5542109 (TradePOS Technologies), kisha weka SMS code ya muamala hapa:`
                          : `Send TZS ${finalTotal.toLocaleString()} to Till 5542109 (TradePOS Technologies), then enter your SMS reference code:`}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={lipaReferenceCode}
                          onChange={(e) => setLipaReferenceCode(e.target.value)}
                          placeholder="Mfano: 9KT564819P"
                          className="flex-1 bg-[#F4FAF0] rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#152709] uppercase border-0 focus:outline-hidden"
                        />
                        <button
                          type="button"
                          onClick={handleVerifyLipaCode}
                          disabled={isProcessing}
                          className="px-4 py-2.5 rounded-xl bg-[#233C0D] text-white text-xs font-black hover:bg-[#182C08] transition border-0"
                        >
                          {isSw ? "Thibitisha" : "Verify"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : gatewayStep === "pending_manual" ? (
                <div className="py-5 text-center space-y-4">
                  <div className="inline-flex p-3.5 rounded-full bg-[#E1FFAC] text-[#1E370A]">
                    <CheckCircle2 className="w-6 h-6 text-[#233C0D]" />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-[#152709]">
                      {isSw ? "Ombi la Uhakiki Limepokelewa" : "Submitted for Verification"}
                    </h4>
                    <p className="text-xs text-[#4F6742] mt-1.5 leading-relaxed font-medium">
                      {gatewayNotice}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCheckoutOpen(false);
                      setGatewayStep("idle");
                    }}
                    className="w-full py-3 rounded-2xl bg-[#233C0D] text-white text-xs font-black uppercase"
                  >
                    {isSw ? "Sawa, Funga" : "Close"}
                  </button>
                </div>
              ) : gatewayStep === "awaiting_pin" ? (
                /* AUTOMATED VERIFICATION (FRAMELESS) */
                <div className="py-4 text-center space-y-4">
                  <div className="inline-flex p-3.5 rounded-full bg-[#E1FFAC] text-[#1E370A] ring-4 ring-[#E1FFAC]/40">
                    <RefreshCw className="w-6 h-6 animate-spin text-[#233C0D]" />
                  </div>

                  <div>
                    <h4 className="text-base font-black text-[#152709]">
                      {isSw ? "Inathibitisha Malipo na Mtandao..." : "Verifying Payment with Gateway..."}
                    </h4>
                    <p className="text-xs text-[#4F6742] mt-1.5 leading-relaxed font-medium">
                      {isSw
                        ? `Ombi la malipo la TZS ${finalTotal.toLocaleString()} limetumwa kwa ${payerPhone} (${selectedCarrier.toUpperCase()}). Mfumo unauliza lango la malipo kuthibitisha kama umeweka PIN yako.`
                        : `Payment request of TZS ${finalTotal.toLocaleString()} sent to ${payerPhone} (${selectedCarrier.toUpperCase()}). Querying gateway for PIN authorization.`}
                    </p>
                  </div>

                  {/* Progress Indicator */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#3E6517] px-1">
                      <span>{isSw ? "Inasubiri uthibitisho rasmi wa malipo..." : "Awaiting official payment confirmation..."}</span>
                      <span>{pollCountdown}s</span>
                    </div>
                    <div className="w-full h-2.5 bg-[#E8F3DD] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#70B419] transition-all duration-1000 rounded-full"
                        style={{ width: `${((25 - pollCountdown) / 25) * 100}%` }}
                      />
                    </div>
                  </div>

                  <div className="text-[11px] text-[#69825C] font-semibold flex items-center justify-center gap-1.5 pt-1">
                    <Lock className="w-3.5 h-3.5 text-[#3E6517]" />
                    <span>{isSw ? "Muamala unalindwa na kukaguliwa moja kwa moja" : "Transaction secured and verified"}</span>
                  </div>
                </div>
              ) : (
                /* UNVERIFIED STATE (PAYMENT NOT YET CONFIRMED) */
                <div className="py-4 text-center space-y-4">
                  <div className="inline-flex p-3.5 rounded-full bg-amber-100 text-amber-800">
                    <AlertTriangle className="w-6 h-6 text-amber-700" />
                  </div>

                  <div>
                    <h4 className="text-base font-black text-[#152709]">
                      {isSw ? "Malipo Bado Hayajathibitishwa na Mtandao" : "Payment Not Yet Confirmed"}
                    </h4>
                    <p className="text-xs text-[#4F6742] mt-1.5 leading-relaxed font-medium">
                      {isSw
                        ? "Lango la malipo bado halijapokea uthibitisho wa makato kutoka kwenye namba yako ya simu. Hakuna leseni inayofunguliwa bila uthibitisho wa malipo halisi."
                        : "The gateway has not confirmed payment deduction from your phone. Subscription cannot activate without verified payment."}
                    </p>
                  </div>

                  {/* Actions */}
                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleRecheckStatus}
                      disabled={isProcessing}
                      className="w-full py-3.5 rounded-2xl bg-[#233C0D] hover:bg-[#182C08] text-white text-xs font-black tracking-wider uppercase transition flex items-center justify-center gap-2 border-0 shadow-md"
                    >
                      {isProcessing ? (
                        <RefreshCw className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      <span>{isSw ? "Kagua Tena Hali ya Malipo Sasa" : "Re-Check Payment Status Now"}</span>
                    </button>

                    <div className="p-4 rounded-2xl bg-[#E8F3DD] text-left space-y-2 border-0 mt-2">
                      <span className="text-xs font-bold text-[#1F3609] block">
                        {isSw ? "Umeshalipa tayari kwenye simu?" : "Already paid on your phone?"}
                      </span>
                      <p className="text-[11px] text-[#556D48]">
                        {isSw
                          ? "Weka namba ya kumbukumbu ya SMS (Mfano: 9KT564819P) ili mfumo uthibitishe:"
                          : "Enter SMS transaction reference code to verify:"}
                      </p>
                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={lipaReferenceCode}
                          onChange={(e) => setLipaReferenceCode(e.target.value)}
                          placeholder="Mfano: 9KT564819P"
                          className="flex-1 bg-[#F4FAF0] rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#152709] uppercase border-0 focus:outline-hidden"
                        />
                        <button
                          type="button"
                          onClick={handleVerifyLipaCode}
                          disabled={isProcessing}
                          className="px-4 py-2.5 rounded-xl bg-[#233C0D] text-white text-xs font-black hover:bg-[#182C08] transition border-0"
                        >
                          {isSw ? "Thibitisha" : "Verify"}
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setGatewayStep("idle");
                        setErrorMessage("");
                      }}
                      className="text-xs font-bold text-[#556D48] hover:text-[#233C0D] pt-1"
                    >
                      {isSw ? "Rudi Nyuma kwenye Fomu ya Malipo" : "Back to Payment Form"}
                    </button>
                  </div>
                </div>
              )}

              {/* FOOTER NOTE */}
              <div className="text-[11px] text-[#69825C] text-center pt-1 font-medium">
                {isSw ? "Malipo Salama ya Moja kwa Moja ya TradePOS" : "TradePOS Direct Secure Checkout"}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* OFFICIAL PRINTABLE TAX INVOICE & RECEIPT MODAL */}
      {activeReceipt && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 lg:p-6 overflow-y-auto print:p-0 print:bg-white">
          <div className="bg-white rounded-3xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col my-auto print:border-none print:shadow-none">
            {/* Header / Actions */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 print:hidden">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-slate-700" />
                <span className="text-xs font-black text-slate-900">
                  {isSw ? "Risiti Rasmi ya Kodi (TradePOS EFD)" : "Official Tax Invoice & Receipt"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{isSw ? "Chapisha (Print)" : "Print"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveReceipt(null)}
                  className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Receipt Printable Sheet */}
            <div className="p-6 lg:p-8 space-y-6 text-slate-900 bg-white" id="tradepos-receipt-print">
              <div className="text-center space-y-1 border-b border-dashed border-slate-200 pb-5">
                <div className="text-xs font-black tracking-widest text-[#0284C7] uppercase">
                  TradePOS Technologies Tanzania
                </div>
                <h3 className="text-lg font-black tracking-tight text-slate-900">
                  {isSw ? "RISITI YA MALIPO YA LESENI" : "OFFICIAL SUBSCRIPTION INVOICE"}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Dar es Salaam, Tanzania • Email: {business?.email || "support@crestpos.business"}
                </p>
                <p className="text-[11px] text-slate-500">Support: +255 779 304 500 | support@crestpos.business</p>
              </div>

              {/* Invoice Meta */}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block">{isSw ? "Mteja / Biashara:" : "Client Business:"}</span>
                  <strong className="text-slate-900 font-bold text-sm">{business?.name || "TradePOS Tenant"}</strong>
                  <div className="text-[11px] text-slate-500">
                    {business?.location || "Tanzania"} • {activeReceipt.payerPhone || business?.phone}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block">{isSw ? "Nambari ya Risiti:" : "Receipt / Invoice #:"}</span>
                  <strong className="text-slate-900 font-mono font-bold text-sm">{activeReceipt.invoice}</strong>
                  <div className="text-[11px] text-slate-500">
                    {isSw ? "Tarehe:" : "Date:"} {activeReceipt.date}
                  </div>
                </div>
              </div>

              {/* Line Items */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 font-bold text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 text-left">{isSw ? "Maelezo ya Kifurushi" : "Plan Description"}</th>
                      <th className="py-2.5 px-3 text-center">{isSw ? "Muda" : "Duration"}</th>
                      <th className="py-2.5 px-3 text-right">{isSw ? "Kiasi (TZS)" : "Amount (TZS)"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900">TradePOS {activeReceipt.plan} License</div>
                        <div className="text-[10px] text-slate-500">
                          {isSw
                            ? "Mfumo kamili wa usimamizi wa biashara, mauzo, stoo na ripoti."
                            : "Full cloud POS, multi-branch inventory, analytics and reports."}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center font-bold">
                        {activeReceipt.durationMonths} {isSw ? "Mwezi" : "Month(s)"}
                      </td>
                      <td className="py-3 px-3 text-right font-black">
                        TZS {activeReceipt.amount.toLocaleString()}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Breakdown */}
              <div className="space-y-1.5 text-xs text-right">
                <div className="flex justify-between text-slate-500">
                  <span>{isSw ? "Kiasi Halisi (Net Subtotal):" : "Net Subtotal:"}</span>
                  <span className="font-bold text-slate-900">
                    TZS {(activeReceipt.amount - activeReceipt.taxVat).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>{isSw ? "Kodi ya Ongezeko la Thamani (VAT 18%):" : "Tax (VAT 18%):"}</span>
                  <span className="font-bold text-slate-900">TZS {activeReceipt.taxVat.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-base font-black text-slate-900 pt-2 border-t border-slate-200">
                  <span>{isSw ? "Jumla Yote Iliyolipwa:" : "Total Paid:"}</span>
                  <span className="text-[#0284C7]">TZS {activeReceipt.amount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500 pt-1">
                  <span>{isSw ? "Njia ya Malipo:" : "Payment Method:"}</span>
                  <span className="font-semibold text-slate-900">{activeReceipt.paymentMethod}</span>
                </div>
              </div>

              {/* Verification Stamp */}
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-black text-emerald-900 uppercase">
                    {isSw ? "HALI YA MALIPO: YAMETHIBITISHWA" : "PAYMENT STATUS: CONFIRMED"}
                  </div>
                  <div className="text-[10px] text-emerald-700 mt-0.5">
                    {isSw
                      ? "Leseni imewashwa rasmi katika mfumo wa TradePOS."
                      : "License officially activated in TradePOS cloud cluster."}
                  </div>
                </div>
                <div className="px-3 py-1 rounded-lg bg-emerald-200 text-emerald-900 font-black text-xs font-mono">
                  PAID-TZ
                </div>
              </div>

              <div className="text-center text-[10px] text-slate-400 pt-2 border-t border-dashed border-slate-200">
                {isSw
                  ? "Asante kwa kuchagua TradePOS kuwa mshirika wa biashara yako!"
                  : "Thank you for partnering with TradePOS for your retail operations!"}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
