"use client";

import React, { useState } from "react";
import { useApp } from "@/context/AppContext";
import { UserCheck, Plus, ArrowRight, Key } from "lucide-react";

interface EmployeesRolesModuleProps {
  onNavigate?: (mod: string) => void;
}

type StaffRoleOption = "CASHIER" | "STOREKEEPER" | "ACCOUNTANT" | "MANAGER";

export const EmployeesRolesModule: React.FC<EmployeesRolesModuleProps> = ({ onNavigate }) => {
  const { currentBranch, business, employees, addEmployee, switchEmployeeAccount, user, language } = useApp();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [role, setRole] = useState<StaffRoleOption>("CASHIER");
  const [branch, setBranch] = useState(currentBranch?.name || business?.branches[0]?.name || "Main Branch");

  const [switchTarget, setSwitchTarget] = useState<{ id: string; role: string; name: string } | null>(null);
  const [switchPin, setSwitchPin] = useState("");
  const [switchBusy, setSwitchBusy] = useState(false);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email || !password) return;

    addEmployee({
      name,
      email,
      phone,
      password,
      pin: pin.trim() || undefined,
      role,
      branch,
    });

    setIsModalOpen(false);
    setName("");
    setEmail("");
    setPhone("");
    setPassword("");
    setPin("");
  };

  const handleVerifySwitch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!switchTarget || !switchPin) return;
    setSwitchBusy(true);
    const ok = await switchEmployeeAccount(switchTarget.id, switchPin);
    setSwitchBusy(false);
    if (ok) {
      const targetRole = switchTarget.role;
      setSwitchTarget(null);
      setSwitchPin("");
      if (onNavigate) {
        onNavigate(targetRole === "OWNER" ? "dashboard" : "sales");
      }
    }
  };

  const getRolePermissionsLabel = (r: string) => {
    if (r === "OWNER") {
      return language === "sw"
        ? "Mamlaka Yote (Dashibodi, Faida & Ripoti Zote)"
        : "Full Access (Dashboard, Profit & All Reports)";
    }
    if (r === "MANAGER" || r === "ACCOUNTANT") {
      return language === "sw"
        ? "Mauzo, Matumizi, Stoo, Droo & Ripoti"
        : "Sales, Expenses, Store, Register & Reports";
    }
    return language === "sw"
      ? "Mauzo, Matumizi, Stoo, Delivery & Madeni"
      : "Sales, Expenses, Store, Delivery & Debts";
  };

  return (
    <div className="flex-1 flex flex-col h-full p-4 lg:p-6 overflow-y-auto gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg sm:text-xl font-black text-[#162709] tracking-tight">
          {language === "sw" ? "Wafanyakazi & Ruhusa" : "Employees & Roles"}
        </h2>

        <button
          onClick={() => setIsModalOpen(true)}
          className="px-3.5 py-2 rounded-xl neu-btn text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{language === "sw" ? "+ Ongeza Mfanyakazi" : "+ Add Employee"}</span>
        </button>
      </div>

      <div className="flex-1 overflow-x-auto bg-white rounded-2xl border border-[#D8E6CC] shadow-xs">
        <table className="w-full text-left text-xs divide-y divide-[#EBF2E2]">
          <thead className="bg-[#F8FAF4] font-bold text-[#4D6340]">
            <tr>
              <th className="py-3 px-4">{language === "sw" ? "Jina" : "Employee"}</th>
              <th className="py-3 px-4">{language === "sw" ? "Cheo" : "Role"}</th>
              <th className="py-3 px-4">{language === "sw" ? "Ruhusa" : "Permissions"}</th>
              <th className="py-3 px-4">{language === "sw" ? "Simu & PIN" : "Phone & PIN"}</th>
              <th className="py-3 px-4">{language === "sw" ? "Hali" : "Status"}</th>
              <th className="py-3 px-4 text-right">{language === "sw" ? "Hatua" : "Action"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F6EB] text-[#1A2E0A]">
            {employees.map((emp) => {
              const isCurrent = user?.id === emp.id;
              return (
                <tr key={emp.id} className={`hover:bg-[#F9FBF6] transition ${isCurrent ? "bg-[#F6FAF0]" : ""}`}>
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-2">
                      <span className="font-black text-sm block">{emp.name}</span>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-600 text-white">
                          IPO HEWANI SASA
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#637C56]">{emp.email}</span>
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${
                        emp.role === "OWNER"
                          ? "bg-[#E1FFAC] text-[#172D08] border border-[#9EDE31]"
                          : "bg-[#EDF3E6] text-[#22390C]"
                      }`}
                    >
                      {emp.role === "OWNER" ? "MWENYE DUKA (BOSS)" : emp.role}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-[#3F5632] font-semibold max-w-xs">
                    {getRolePermissionsLabel(emp.role)}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-[11px]">
                    <div>{emp.phone}</div>
                    <div className="text-[#627B55] flex items-center gap-1">
                      <Key className="w-3 h-3" /> PIN:{" "}
                      <strong>
                        {emp.pin === "CONFIGURED"
                          ? "•••• (Imewekwa)"
                          : language === "sw"
                          ? "Haijawekwa"
                          : "Not set"}
                      </strong>
                    </div>
                  </td>
                  <td className="py-3.5 px-4">
                    <span className="inline-flex items-center font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200">
                      <span>{emp.status}</span>
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    {isCurrent ? (
                      <span className="text-xs font-black text-emerald-800">✓ Akaunti Inayotumika</span>
                    ) : (
                      <button
                        onClick={() => {
                          setSwitchPin("");
                          setSwitchTarget({ id: emp.id, role: emp.role, name: emp.name });
                        }}
                        className="px-3 py-1.5 rounded-xl bg-[#E1FFAC] hover:bg-[#d2f988] border border-[#9CE034] text-xs font-black text-[#172B08] inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>
                          {emp.role === "OWNER"
                            ? "Ingia Kama Mwenye Duka"
                            : "Badili Akaunti (PIN)"}
                        </span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* SWITCH EMPLOYEE PIN MODAL */}
      {switchTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm bg-white rounded-3xl p-6 shadow-2xl border-2 border-[#BFE973]">
            <h3 className="text-base font-black text-[#162709] mb-1">
              {language === "sw" ? "Thibitisha PIN ya Mtumiaji" : "Confirm Staff PIN"}
            </h3>
            <p className="text-xs text-[#586E4C] mb-4">
              {switchTarget.name} ({switchTarget.role})
            </p>
            <form onSubmit={handleVerifySwitch} className="space-y-3 text-xs">
              <input
                type="password"
                maxLength={4}
                required
                autoFocus
                value={switchPin}
                onChange={(e) => setSwitchPin(e.target.value.replace(/\D/g, ""))}
                placeholder="Weka PIN ya tarakimu 4"
                className="w-full py-2.5 px-3 rounded-xl neu-input font-mono font-black tracking-widest text-center text-base"
              />
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSwitchTarget(null)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold"
                >
                  Ghairi
                </button>
                <button
                  type="submit"
                  disabled={switchBusy || switchPin.length !== 4}
                  className="flex-1 py-2.5 rounded-xl neu-btn font-black disabled:opacity-50"
                >
                  {switchBusy ? "Inakagua..." : "Thibitisha"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD EMPLOYEE MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border-2 border-[#BFE973] animate-slide-up">
            <h3 className="text-base font-black text-[#162709] mb-1">
              {language === "sw" ? "Fungua Akaunti Mpya ya Mfanyakazi" : "Add New Employee Account"}
            </h3>
            <p className="text-xs text-[#586E4C] mb-4">
              {language === "sw"
                ? "Mfanyakazi huyu ataweza kuingiza mauzo, stock na kutuma mahesabu ya siku kwako."
                : "This employee will be able to record sales, stock, and submit daily shift reports to you."}
            </p>
            <form onSubmit={handleAdd} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-[#324925] mb-1">Jina Kamili la Mfanyakazi</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Mfano: Neema Massawe"
                  className="w-full py-2 px-3 rounded-xl neu-input"
                />
              </div>

              <div>
                <label className="block font-bold text-[#324925] mb-1">Barua Pepe (Email ya Kuingia)</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="neema@dukalako.co.tz"
                  className="w-full py-2 px-3 rounded-xl neu-input"
                />
              </div>

              <div>
                <label className="block font-bold text-[#324925] mb-1">Nenosiri (Angalau herufi 8)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full py-2 px-3 rounded-xl neu-input"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#324925] mb-1">Namba ya Simu</label>
                  <input
                    type="text"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+255 7..."
                    className="w-full py-2 px-3 rounded-xl neu-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#324925] mb-1">PIN ya Haraka (Tarakimu 4)</label>
                  <input
                    type="password"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                    placeholder="****"
                    className="w-full py-2 px-3 rounded-xl neu-input font-mono font-black"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#324925] mb-1">Kazi / Cheo Dukani</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as StaffRoleOption)}
                    className="w-full py-2 px-3 rounded-xl neu-input text-xs"
                  >
                    <option value="CASHIER">Keshia / Mauzo (Cashier)</option>
                    <option value="STOREKEEPER">Mtu wa Stoo (Storekeeper)</option>
                    <option value="ACCOUNTANT">Mhasibu (Accountant)</option>
                    <option value="MANAGER">Meneja wa Duka (Manager)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-[#324925] mb-1">Tawi la Duka</label>
                  <select
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="w-full py-2 px-3 rounded-xl neu-input text-xs"
                  >
                    {business?.branches.map((b) => (
                      <option key={b.id} value={b.name}>{b.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold"
                >
                  Ghairi
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl neu-btn font-black"
                >
                  Hifadhi Mfanyakazi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
