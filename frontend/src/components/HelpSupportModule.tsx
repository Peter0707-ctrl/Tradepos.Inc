"use client";

import React, { useState } from "react";
import { useApp } from "@/context/AppContext";
import { BookOpen, FileQuestion, Phone, Mail, Send } from "lucide-react";

export const HelpSupportModule: React.FC = () => {
  const { adminCreateTicket, business, user, language } = useApp();
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketCategory, setTicketCategory] = useState<
    "POS_HARDWARE" | "SUBSCRIPTION" | "STOCK_INVENTORY" | "LOGIN_PASSWORD" | "GENERAL"
  >("POS_HARDWARE");
  const [ticketMessage, setTicketMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isSent, setIsSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim() || isSending) return;
    setIsSending(true);
    try {
      await adminCreateTicket({
        tenantId: business?.id || "",
        tenantName: business?.name || "Merchant",
        reportedBy: user?.name || "Staff",
        contactPhone: user?.phone || business?.phone || "",
        title: ticketSubject.trim(),
        description: ticketMessage.trim(),
        category: ticketCategory,
        priority: "NORMAL",
        status: "OPEN",
      });
      setIsSent(true);
      setTicketSubject("");
      setTicketMessage("");
      setTimeout(() => setIsSent(false), 3500);
    } finally {
      setIsSending(false);
    }
  };

  const handleDownloadGuide = () => {
    const guideText = [
      "TradePOS / CrestPOS Official Quick-Start Operational Guide",
      "========================================================",
      "1. Daily Sales & POS: Select items from your stock grid, choose payment method (Cash, M-Pesa, Airtel Money, HaloPesa, Card, or Credit), and finalize the receipt.",
      "2. Shift Reconciliation: Open Daily Reports / Cash Register, verify actual cash in drawer against expected sales & cash expenses, and submit the shift report.",
      "3. Inventory & Suppliers: Create Purchase Orders in Purchases & Suppliers, then click 'Receive Stock' upon delivery to automatically increase inventory counts.",
      "4. Multi-Branch Isolation: Switch branches from the top header to isolate branch stock, sales, and registers cleanly.",
      "5. Support Contact: Email support@crestpos.business | WhatsApp 0673 190 311 | Phone 0779 304 500",
    ].join("\n\n");

    const blob = new Blob([guideText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "CrestPOS-User-Manual.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const faqs = [
    {
      q: "How does offline mode sync when internet disconnects?",
      a: "When internet disconnects, TradePOS queues cash sales and expenses locally and synchronizes them automatically as soon as your connection returns.",
    },
    {
      q: "How do I print to my Bluetooth or USB thermal receipt printer?",
      a: "TradePOS works with standard 58mm and 80mm thermal printers. Click 'Print Receipt' after checkout to route straight to your connected printer.",
    },
    {
      q: "Can I manage multiple branch stores from one login?",
      a: "Yes. From the top bar branch switcher and sidebar, you can switch between branches anytime with isolated stock, sales, and staff permissions.",
    },
    {
      q: "How are customer credit debts recorded and tracked?",
      a: "Select 'Credit' or enter partial paid amounts during POS checkout. Repayments can be logged anytime under Customers & Debts.",
    },
  ];

  return (
    <div className="flex-1 flex flex-col h-full p-4 lg:p-6 overflow-y-auto space-y-6">
      <div>
        <h2 className="text-xl font-black text-[#162709] tracking-tight">
          {language === "sw"
            ? "Kituo cha Msaada & Tiketi"
            : "Help Center & Priority Customer Support"}
        </h2>
        <p className="text-xs text-[#526848]">
          {language === "sw"
            ? "Pata majibu ya haraka, mwongozo wa matumizi, au fungua tiketi kwenda dawati la msaada."
            : "Find quick operational answers, download the user manual, or submit a support ticket."}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <h3 className="font-black text-sm text-[#162709]">Frequently Asked Questions</h3>

          <div className="space-y-3">
            {faqs.map((f, idx) => (
              <div key={idx} className="p-4 rounded-2xl bg-white border border-[#D8E6CC] shadow-xs">
                <h4 className="font-black text-xs text-[#17290A] mb-1.5 flex items-center gap-2">
                  <FileQuestion className="w-4 h-4 text-[#3C6415] shrink-0" />
                  <span>{f.q}</span>
                </h4>
                <p className="text-xs text-[#4E6741] leading-relaxed pl-6">{f.a}</p>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-2xl bg-[#F7FCF0] border border-[#D2E7BD] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <BookOpen className="w-6 h-6 text-[#355B0F] shrink-0" />
              <div>
                <h4 className="font-black text-xs text-[#162709]">Official CrestPOS User Manual</h4>
                <p className="text-[11px] text-[#556F48]">
                  Complete operational guide for cashiers and inventory staff.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadGuide}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-[#C5D8B8] text-xs font-bold text-[#1C320A] shadow-xs hover:bg-[#EAF3DE] cursor-pointer shrink-0"
            >
              Download Guide
            </button>
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-[#D8E6CC] shadow-xs flex flex-col justify-between gap-4">
          <div>
            <h3 className="font-black text-sm text-[#162709] mb-1">Open Support Ticket</h3>
            <p className="text-xs text-[#5D7350] mb-4">
              Your ticket is saved directly to our support team queue.
            </p>

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-[#324925] mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="e.g. Barcode scanner device setup"
                  className="w-full py-2 px-3 rounded-xl neu-input"
                />
              </div>

              <div>
                <label className="block font-bold text-[#324925] mb-1">Issue Category</label>
                <select
                  value={ticketCategory}
                  onChange={(e) =>
                    setTicketCategory(
                      e.target.value as
                        | "POS_HARDWARE"
                        | "SUBSCRIPTION"
                        | "STOCK_INVENTORY"
                        | "LOGIN_PASSWORD"
                        | "GENERAL"
                    )
                  }
                  className="w-full py-2 px-3 rounded-xl neu-input"
                >
                  <option value="POS_HARDWARE">Hardware / POS Terminal</option>
                  <option value="SUBSCRIPTION">Subscription & Billing</option>
                  <option value="STOCK_INVENTORY">Inventory / Stock Count</option>
                  <option value="LOGIN_PASSWORD">Account & Password</option>
                  <option value="GENERAL">Other Inquiries</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-[#324925] mb-1">Message Description</label>
                <textarea
                  required
                  rows={4}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Describe the issue you are experiencing..."
                  className="w-full py-2 px-3 rounded-xl neu-input"
                />
              </div>

              <button
                type="submit"
                disabled={isSending}
                className="w-full py-2.5 rounded-xl neu-btn font-black flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{isSending ? "Submitting..." : "Submit Ticket"}</span>
              </button>

              {isSent && (
                <div className="p-2 rounded-xl bg-emerald-100 text-emerald-900 font-bold text-center">
                  Ticket saved and dispatched to support!
                </div>
              )}
            </form>
          </div>

          <div className="pt-4 border-t border-[#EDF4E4] text-xs text-[#556F48] space-y-1">
            <div className="flex items-center gap-2">
              <Phone className="w-3.5 h-3.5 text-[#375E0F]" />
              <span>WhatsApp: 0673 190 311 • Call: 0779 304 500</span>
            </div>
            <div className="flex items-center gap-2">
              <Mail className="w-3.5 h-3.5 text-[#375E0F]" />
              <a href="mailto:support@crestpos.business" className="font-semibold hover:underline">
                Email (Preferred): support@crestpos.business
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
