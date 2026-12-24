"use client";

import React from "react";
import { useApp } from "@/context/AppContext";
import {
  AlertTriangle,
  CreditCard,
  ShoppingBag,
} from "lucide-react";

interface NotificationCenterModuleProps {
  onNavigate: (module: string) => void;
}

export const NotificationCenterModule: React.FC<NotificationCenterModuleProps> = ({ onNavigate }) => {
  const { notifications, markNotificationRead, markAllNotificationsRead, user, language } = useApp();

  return (
    <div className="flex-1 flex flex-col h-full p-4 lg:p-6 overflow-hidden">
      {/* Super Admin Quick Navigation Banner */}
      {user?.role === "SUPER_ADMIN" && (
        <div className="p-4 mb-4 rounded-2xl bg-[#1b2f09] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md shrink-0">
          <div>
            <span className="text-xs font-black text-[#E1FFAC] tracking-wider uppercase block">
              Platform Super Admin Console
            </span>
            <p className="text-xs text-[#d2e7c5] mt-0.5">
              {language === "sw"
                ? "Kusimamia maduka yote, watumiaji wote, na kutatua matatizo ya wateja (Support Desk):"
                : "Manage all stores, staff accounts, and resolve customer issues (Support Desk):"}
            </p>
          </div>
          <button
            onClick={() => onNavigate("super-admin")}
            className="px-4 py-2 rounded-xl bg-[#E1FFAC] hover:bg-[#d6f798] text-[#172709] font-black text-xs transition cursor-pointer self-start sm:self-auto shrink-0 shadow"
          >
            {language === "sw" ? "Fungua Maduka & Watumiaji \u2192" : "Open Stores & Users Console \u2192"}
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <div>
          <h2 className="text-xl font-black text-[#162709] tracking-tight">
            System Alerts & Business Notification Center
          </h2>
          <p className="text-xs text-[#526848]">
            Stay informed on low stock thresholds, incoming online store deliveries, invoice payments, and subscription renewals.
          </p>
        </div>

        <button
          onClick={markAllNotificationsRead}
          className="px-3.5 py-2 rounded-xl bg-white border border-[#D5E5C4] hover:bg-[#F2F7EB] text-xs font-bold text-[#2A3E1D] shadow-xs"
        >
          Mark All as Read
        </button>
      </div>

      {/* Notifications List */}
      <div className="flex-1 overflow-y-auto space-y-3">
        {notifications.map((n) => (
          <div
            key={n.id}
            onClick={() => {
              markNotificationRead(n.id);
              if (n.actionUrl) {
                onNavigate(n.actionUrl);
              } else if (user?.role === "SUPER_ADMIN") {
                onNavigate("super-admin");
              }
            }}
            className={`p-4 rounded-2xl border cursor-pointer transition flex items-start justify-between gap-4 ${
              !n.read
                ? "bg-white border-[#BFE973] shadow-xs"
                : "bg-white/70 border-[#D8E6CC] hover:bg-white"
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#E1FFAC] border border-[#A6DF52] flex items-center justify-center text-[#1C3308] shrink-0 mt-0.5">
                {n.type === "STOCK" ? (
                  <AlertTriangle className="w-5 h-5 text-amber-800" />
                ) : n.type === "PAYMENT" ? (
                  <CreditCard className="w-5 h-5 text-[#2A470C]" />
                ) : (
                  <ShoppingBag className="w-5 h-5 text-[#2A470C]" />
                )}
              </div>

              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-black text-xs text-[#162709]">{n.title}</h4>
                  {!n.read && (
                    <span className="px-1.5 py-0.5 rounded-md bg-[#E1FFAC] text-[#172709] text-[10px] font-black uppercase">
                      {language === "sw" ? "Mpya" : "New"}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#4F6542] mt-1 leading-relaxed">{n.message}</p>
                <span className="text-[10px] text-[#788E6B] font-semibold mt-2 block">{n.timestamp}</span>
              </div>
            </div>

            <button className="px-3 py-1.5 rounded-xl bg-[#EDF3E6] hover:bg-[#E1FFAC] text-xs font-bold text-[#1F3309] shrink-0">
              Open Module
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
