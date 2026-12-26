"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  AppNotification,
  AuditLog,
  Branch,
  Business,
  CashRegister,
  Customer,
  DailyShiftReport,
  DeliveryItem,
  EmployeeAccount,
  Expense,
  OnlineOrder,
  Product,
  PurchaseOrder,
  Sale,
  StockMovement,
  StockTransfer,
  Supplier,
  SupportTicket,
  User,
  Warehouse,
} from "@/types";
import { en, sw } from "@/locales/translations";
import {
  generateIdempotencyKey,
  OfflineMutation,
  readOfflineQueue,
  writeOfflineQueue,
} from "@/lib/offlineQueue";
import { buildEatIsoTimestamp, getEatDateStr } from "@/lib/timezone";
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from "lucide-react";

export interface AdminPaymentRecord {
  id: string;
  tenantId: string;
  merchantReference: string;
  orderTrackingId: string | null;
  planId: string;
  months: number;
  amount: number;
  paymentMethod: string;
  manualReference: string | null;
  status: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface SystemHealthStats {
  databaseConnected: boolean;
  dbLatencyMs: number;
  totalTenants: number;
  totalUsers: number;
  openTickets: number;
}

export interface RegisterAccountInput {
  name: string;
  phone: string;
  email: string;
  pin?: string;
  password: string;
}

export interface RegisterBusinessInput {
  name: string;
  type: string;
  location: string;
}

interface AppContextType {
  language: "en" | "sw";
  setLanguage: (lang: "en" | "sw") => void;
  t: typeof en;
  user: User | null;
  business: Business | null;
  availableBusinesses: Business[];
  switchBusiness: (businessId: string) => void;
  updateBusinessProfile: (updates: Partial<Business>) => void;
  addBranch: (branchData: { name: string; location: string; phone?: string }) => void;
  addWarehouse: (whData: { name: string; location: string; manager: string }) => void;
  currentBranch: Branch | null;
  setCurrentBranch: (branch: Branch) => void;
  products: Product[];
  sales: Sale[];
  customers: Customer[];
  expenses: Expense[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  onlineOrders: OnlineOrder[];
  deliveries: DeliveryItem[];
  warehouses: Warehouse[];
  transfers: StockTransfer[];
  cashRegister: CashRegister;
  stockMovements: StockMovement[];
  employees: EmployeeAccount[];
  dailyReports: DailyShiftReport[];
  notifications: AppNotification[];
  unreadNotificationCount: number;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  auditLogs: AuditLog[];
  isOffline: boolean;
  setIsOffline: (offline: boolean) => void;
  offlineQueueCount: number;
  // Super Admin Methods & State
  supportTickets: SupportTicket[];
  adminPayments: AdminPaymentRecord[];
  systemHealth: SystemHealthStats | null;
  impersonatingTenantId: string | null;
  adminUpdateEmployee: (empId: string, updates: Partial<EmployeeAccount>) => void;
  adminResetCredentials: (
    empId: string,
    newPassword?: string,
    newPin?: string
  ) => Promise<{ success: boolean; message: string }>;
  adminExtendSubscription: (
    tenantId: string,
    daysToAdd: number,
    newStatus?: "ACTIVE" | "EXPIRED" | "SUSPENDED"
  ) => void;
  adminUpdateTicket: (ticketId: string, updates: Partial<SupportTicket>) => void;
  adminCreateTicket: (
    ticket: Omit<SupportTicket, "id" | "ticketNumber" | "createdAt">
  ) => Promise<void>;
  adminApproveManualPayment: (paymentId: string, approve: boolean) => Promise<boolean>;
  adminImpersonateStore: (tenantId: string) => void;
  adminExitImpersonation: () => void;
  updateUserProfile: (updates: Partial<User> & { newPassword?: string; newPin?: string }) => void;
  // Methods
  loginUser: (
    emailOrPhone: string,
    role?: string,
    password?: string,
    turnstileToken?: string
  ) => Promise<boolean>;
  logoutUser: () => void;
  registerBusiness: (
    accountData: RegisterAccountInput,
    businessData: RegisterBusinessInput,
    plan: "STARTER" | "PROFESSIONAL" | "BUSINESS" | "ENTERPRISE" | "CUSTOM",
    turnstileToken?: string
  ) => Promise<boolean>;
  addEmployee: (emp: Omit<EmployeeAccount, "id" | "tenantId" | "status" | "lastActive">) => void;
  switchEmployeeAccount: (employeeId: string, pin?: string) => Promise<boolean>;
  submitDailyReport: (notes?: string, actualCashCounted?: number) => DailyShiftReport | undefined;
  closeDayAndSendToBoss: (notes?: string) => DailyShiftReport | undefined;
  startNewDay: () => void;
  isDayClosed: boolean;
  activeDayLabel: string;
  approveDailyReport: (reportId: string) => void;
  addProduct: (product: Omit<Product, "id" | "tenantId">) => Product | undefined;
  updateProduct: (product: Product) => void;
  deleteProduct: (id: string) => void;
  processSale: (
    saleData: Omit<Sale, "id" | "tenantId" | "createdAt" | "saleNumber"> & { applyTax?: boolean }
  ) => Sale;
  refundSale: (saleId: string) => void;
  recordStockMovement: (movement: Omit<StockMovement, "id" | "tenantId" | "createdAt">) => void;
  createStockTransfer: (payload: {
    fromBranchId: string;
    toBranchId: string;
    items: { productId: string; quantity: number }[];
    notes?: string;
  }) => Promise<boolean>;
  receiveStockTransfer: (transferId: string) => Promise<boolean>;
  cancelStockTransfer: (transferId: string) => Promise<boolean>;
  addExpense: (expense: Omit<Expense, "id" | "tenantId">) => void;
  addCustomer: (
    customer: Omit<Customer, "id" | "tenantId" | "totalSpent" | "debtBalance" | "loyaltyPoints"> & {
      initialDebt?: number;
    }
  ) => void;
  payCustomerDebt: (customerId: string, amount: number, method?: string) => void;
  addCustomerDebt: (customerId: string, amount: number) => void;
  addSupplier: (supplier: Omit<Supplier, "id" | "tenantId" | "totalPurchased" | "amountOwed">) => void;
  createPurchaseOrder: (po: Omit<PurchaseOrder, "id" | "tenantId" | "createdAt" | "orderNumber">) => void;
  receivePurchaseOrder: (orderId: string) => Promise<boolean>;
  payPurchaseOrder: (orderId: string, amount: number) => Promise<boolean>;
  createOnlineOrder: (
    order: Omit<OnlineOrder, "id" | "tenantId" | "createdAt" | "orderNumber">
  ) => OnlineOrder;
  updateOrderStatus: (orderId: string, status: OnlineOrder["status"]) => void;
  updateDeliveryDetails: (orderId: string, updates: Partial<OnlineOrder>) => void;
  updateDeliveryStatus: (deliveryId: string, status: DeliveryItem["status"]) => void;
  updateCashRegister: (data: Partial<CashRegister>) => void;
  renewSubscription: (details?: {
    planName?: "STARTER" | "PROFESSIONAL" | "BUSINESS" | "ENTERPRISE" | "CUSTOM";
    durationMonths?: number;
    amount?: number;
    paymentMethod?: string;
    invoiceNumber?: string;
  }) => void;
  refreshStoreData: () => Promise<void>;
  isAiModalOpen: boolean;
  setIsAiModalOpen: (open: boolean) => void;
  isHydrated: boolean;
  isLoadingSession: boolean;
  viewState: "landing" | "app";
  setViewState: (v: "landing" | "app") => void;
  activeModule: string;
  setActiveModule: (m: string) => void;
  centerPopup: {
    id: string;
    title: string;
    message: string;
    type: "SUCCESS" | "ERROR" | "WARNING" | "INFO";
  } | null;
  notifyCenter: (
    title: string,
    message: string,
    type?: "SUCCESS" | "ERROR" | "WARNING" | "INFO"
  ) => void;
  dismissCenterPopup: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LANG_PREF_KEY = "tradepos_lang_pref_v1";

function makeInitialCashRegister(): CashRegister {
  return {
    openingBalance: 0,
    cashSales: 0,
    cashExpenses: 0,
    cashDeposits: 0,
    cashWithdrawals: 0,
    actualCash: 0,
    isOpen: true,
    openedAt: `${getEatDateStr(0)} 08:00`,
  };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<"en" | "sw">(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(LANG_PREF_KEY);
      if (saved === "en" || saved === "sw") return saved;
    }
    return "sw";
  });

  const [user, setUser] = useState<User | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [availableBusinesses, setAvailableBusinesses] = useState<Business[]>([]);
  const [currentBranch, setCurrentBranchState] = useState<Branch | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [onlineOrders, setOnlineOrders] = useState<OnlineOrder[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [cashRegister, setCashRegister] = useState<CashRegister>(() => makeInitialCashRegister());
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [globalUsers, setGlobalUsers] = useState<EmployeeAccount[]>([]);
  const [dailyReports, setDailyReports] = useState<DailyShiftReport[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [adminPayments, setAdminPayments] = useState<AdminPaymentRecord[]>([]);
  const [systemHealth, setSystemHealth] = useState<SystemHealthStats | null>(null);
  const [impersonatingTenantId, setImpersonatingTenantId] = useState<string | null>(null);

  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(() => readOfflineQueue().length);
  const [isDayClosed, setIsDayClosed] = useState<boolean>(false);
  const [activeDayLabel, setActiveDayLabel] = useState<string>(() => getEatDateStr(0));
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [viewState, setViewState] = useState<"landing" | "app">("landing");
  const [activeModule, setActiveModule] = useState("dashboard");

  const [centerPopup, setCenterPopup] = useState<AppContextType["centerPopup"]>(null);

  const dismissCenterPopup = useCallback(() => {
    setCenterPopup(null);
  }, []);

  const notifyCenter = useCallback(
    (
      title: string,
      message: string,
      type: "SUCCESS" | "ERROR" | "WARNING" | "INFO" = "INFO"
    ) => {
      setCenterPopup({
        id: `msg-${Date.now()}`,
        title,
        message,
        type,
      });
    },
    []
  );

  useEffect(() => {
    if (!centerPopup) return;
    const tmr = setTimeout(() => setCenterPopup(null), 6500);
    return () => clearTimeout(tmr);
  }, [centerPopup]);

  const setLanguage = useCallback((lang: "en" | "sw") => {
    setLanguageState(lang);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LANG_PREF_KEY, lang);
    }
  }, []);

  const clearStoreState = useCallback(() => {
    setUser(null);
    setBusiness(null);
    setAvailableBusinesses([]);
    setCurrentBranchState(null);
    setProducts([]);
    setSales([]);
    setCustomers([]);
    setExpenses([]);
    setSuppliers([]);
    setPurchaseOrders([]);
    setOnlineOrders([]);
    setDeliveries([]);
    setWarehouses([]);
    setTransfers([]);
    setCashRegister(makeInitialCashRegister());
    setStockMovements([]);
    setEmployees([]);
    setGlobalUsers([]);
    setDailyReports([]);
    setNotifications([]);
    setAuditLogs([]);
    setSupportTickets([]);
    setAdminPayments([]);
    setSystemHealth(null);
    setImpersonatingTenantId(null);
  }, []);

  const loadAdminOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/admin", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        businesses?: Business[];
        users?: EmployeeAccount[];
        supportTickets?: SupportTicket[];
        payments?: AdminPaymentRecord[];
        auditLogs?: AuditLog[];
        systemHealth?: SystemHealthStats;
      };
      setAvailableBusinesses(json.businesses || []);
      setGlobalUsers(json.users || []);
      setSupportTickets(json.supportTickets || []);
      setAdminPayments(json.payments || []);
      if (json.auditLogs) setAuditLogs(json.auditLogs);
      if (json.systemHealth) setSystemHealth(json.systemHealth);
    } catch {
      // Ignore silent fetch error cleanly
    }
  }, []);

  const refreshStoreData = useCallback(
    async (branchOverrideId?: string) => {
      try {
        const params = new URLSearchParams();
        if (branchOverrideId) params.set("branchId", branchOverrideId);
        params.set("date", activeDayLabel);

        const res = await fetch(`/api/store/bootstrap?${params.toString()}`, {
          cache: "no-store",
        });

        if (res.status === 401) {
          clearStoreState();
          setViewState("landing");
          return;
        }

        if (!res.ok) return;

        const payload = (await res.json()) as {
          authenticated: boolean;
          isSuperAdmin: boolean;
          isImpersonating: boolean;
          user?: User;
          data?: {
            business: Business;
            branches: Branch[];
            products: Product[];
            sales: Sale[];
            customers: Customer[];
            expenses: Expense[];
            suppliers: Supplier[];
            purchaseOrders: PurchaseOrder[];
            onlineOrders: OnlineOrder[];
            deliveries: DeliveryItem[];
            warehouses: Warehouse[];
            transfers?: StockTransfer[];
            cashRegister: CashRegister;
            notifications: AppNotification[];
            auditLogs: AuditLog[];
            stockMovements: StockMovement[];
            employees: EmployeeAccount[];
            supportTickets: SupportTicket[];
            dailyReports: DailyShiftReport[];
            activeDayLabel: string;
          } | null;
        };

        if (payload.isSuperAdmin && !payload.isImpersonating) {
          setUser({
            id: payload.user?.id || "super_admin",
            name: payload.user?.name || "Platform Administrator",
            email: payload.user?.email || "",
            phone: "",
            role: "SUPER_ADMIN",
            businessId: "",
            branchId: "",
          });
          setBusiness(null);
          setImpersonatingTenantId(null);
          setViewState("app");
          await loadAdminOverview();
          return;
        }

        if (payload.user) {
          setUser(payload.user);
        }

        if (payload.data) {
          const d = payload.data;
          setBusiness(d.business);
          setAvailableBusinesses((prev) =>
            payload.isSuperAdmin ? prev : [d.business]
          );
          const matchedBranch =
            d.branches.find((b) => b.id === (branchOverrideId || payload.user?.branchId)) ||
            d.branches[0] ||
            null;
          setCurrentBranchState(matchedBranch);
          setProducts(d.products);
          setSales(d.sales);
          setCustomers(d.customers);
          setExpenses(d.expenses);
          setSuppliers(d.suppliers);
          setPurchaseOrders(d.purchaseOrders);
          setOnlineOrders(d.onlineOrders);
          setDeliveries(d.deliveries);
          setWarehouses(d.warehouses);
          setTransfers(d.transfers || []);
          setCashRegister(d.cashRegister);
          setNotifications(d.notifications);
          setAuditLogs(d.auditLogs);
          setStockMovements(d.stockMovements);
          setEmployees(d.employees);
          setSupportTickets(d.supportTickets);
          setDailyReports(d.dailyReports);
          setImpersonatingTenantId(payload.isImpersonating ? d.business.id : null);
          setViewState("app");
          if (payload.isSuperAdmin) {
            await loadAdminOverview();
          }
        }
      } catch {
        // Network offline - retain current state
      }
    },
    [activeDayLabel, clearStoreState, loadAdminOverview]
  );

  // Sync queued offline mutations when browser regains connectivity
  const flushOfflineQueue = useCallback(async () => {
    const queue = readOfflineQueue();
    if (queue.length === 0) return;

    const remaining: OfflineMutation[] = [];
    for (const item of queue) {
      try {
        const res = await fetch(item.url, {
          method: item.method,
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": item.idempotencyKey || item.id,
          },
          body: JSON.stringify(item.body),
        });
        if (!res.ok && res.status >= 500) {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }

    writeOfflineQueue(remaining);
    setOfflineQueueCount(remaining.length);
    if (remaining.length < queue.length) {
      await refreshStoreData();
      notifyCenter(
        language === "sw" ? "Usawazishaji Umekamilika" : "Sync Complete",
        language === "sw"
          ? "Miamala iliyohifadhiwa ukiwa nje ya mtandao imesawazishwa."
          : "Queued offline records have been synchronized.",
        "SUCCESS"
      );
    }
  }, [language, notifyCenter, refreshStoreData]);

  // Initial session hydration on mount (never restores fake user from localStorage)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refreshStoreData();
      } finally {
        if (!cancelled) {
          setIsHydrated(true);
          setIsLoadingSession(false);
        }
      }
    })();

    const onOnline = () => {
      setIsOffline(false);
      void flushOfflineQueue();
    };
    const onOffline = () => {
      setIsOffline(true);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [flushOfflineQueue, refreshStoreData]);

  const enqueueOrSend = useCallback(
    async (
      url: string,
      method: "POST" | "PATCH",
      body: Record<string, unknown>,
      allowOfflineQueue = true
    ): Promise<Response | null> => {
      const idempotencyKey = generateIdempotencyKey("req");
      if (isOffline) {
        if (allowOfflineQueue) {
          const next = [
            ...readOfflineQueue(),
            {
              id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              idempotencyKey,
              url,
              method,
              body,
              createdAt: new Date().toISOString(),
            },
          ];
          writeOfflineQueue(next);
          setOfflineQueueCount(next.length);
        }
        return null;
      }
      try {
        const res = await fetch(url, {
          method,
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify(body),
        });
        return res;
      } catch {
        if (allowOfflineQueue) {
          const next = [
            ...readOfflineQueue(),
            {
              id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              idempotencyKey,
              url,
              method,
              body,
              createdAt: new Date().toISOString(),
            },
          ];
          writeOfflineQueue(next);
          setOfflineQueueCount(next.length);
        }
        return null;
      }
    },
    [isOffline]
  );

  const loginUser = useCallback(
    async (
      emailOrPhone: string,
      roleParam = "OWNER",
      password = "",
      turnstileToken = ""
    ): Promise<boolean> => {
      void roleParam;
      const cleanId = emailOrPhone.trim();
      if (!cleanId || !password) {
        notifyCenter(
          language === "sw" ? "Taarifa Zinakosekana" : "Credentials Required",
          language === "sw"
            ? "Tafadhali weka barua pepe/namba ya simu na nenosiri."
            : "Please enter your email or phone and password.",
          "WARNING"
        );
        return false;
      }

      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanId, password, turnstileToken }),
      });

      const data = (await res.json()) as {
        success?: boolean;
        isSuperAdmin?: boolean;
        user?: User;
        error?: string;
      };

      if (!res.ok || !data.success) {
        notifyCenter(
          language === "sw" ? "Kuingia Kumekataliwa" : "Sign-In Rejected",
          data.error ||
            (language === "sw"
              ? "Barua pepe au nenosiri si sahihi."
              : "Invalid credentials."),
          "ERROR"
        );
        return false;
      }

      if (data.isSuperAdmin) {
        setActiveModule("admin_dashboard");
        await refreshStoreData();
      } else {
        setActiveModule("dashboard");
        await refreshStoreData();
      }
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const logoutUser = useCallback(() => {
    void fetch("/api/auth/logout", { method: "POST" }).finally(() => {
      clearStoreState();
      setActiveModule("dashboard");
      setViewState("landing");
    });
  }, [clearStoreState]);

  const registerBusiness = useCallback(
    async (
      accountData: RegisterAccountInput,
      businessData: RegisterBusinessInput,
      plan: "STARTER" | "PROFESSIONAL" | "BUSINESS" | "ENTERPRISE" | "CUSTOM",
      turnstileToken = ""
    ): Promise<boolean> => {
      try {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            owner: accountData,
            business: businessData,
            plan,
            turnstileToken,
          }),
        });
        const data = (await res.json()) as { success?: boolean; error?: string };
        if (!res.ok || !data.success) {
          notifyCenter(
            language === "sw" ? "Usajili Umeshindikana" : "Registration Failed",
            data.error || "Tafadhali hakikisha taarifa zako ni sahihi.",
            "ERROR"
          );
          return false;
        }
        await refreshStoreData();
        setActiveModule("subscription");
        notifyCenter(
          language === "sw" ? "Biashara Imesajiliwa!" : "Business Created!",
          language === "sw"
            ? "Akaunti yako imeundwa. Kamilisha malipo ya leseni ili kuwasha huduma kamili."
            : "Your business account is ready. Complete license activation to unlock all features.",
          "SUCCESS"
        );
        return true;
      } catch {
        notifyCenter(
          language === "sw" ? "Hitilafu ya Mtandao" : "Network Error",
          language === "sw"
            ? "Imeshindikana kuwasiliana na seva."
            : "Could not reach server.",
          "ERROR"
        );
        return false;
      }
    },
    [language, notifyCenter, refreshStoreData]
  );

  const setCurrentBranch = useCallback(
    (branch: Branch) => {
      setCurrentBranchState(branch);
      void refreshStoreData(branch.id);
    },
    [refreshStoreData]
  );

  const switchBusiness = useCallback(
    (businessId: string) => {
      if (user?.role === "SUPER_ADMIN") {
        void (async () => {
          const res = await fetch("/api/admin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "impersonate", tenantId: businessId }),
          });
          if (res.ok) {
            setImpersonatingTenantId(businessId);
            await refreshStoreData();
          }
        })();
      }
    },
    [refreshStoreData, user?.role]
  );

  const updateBusinessProfile = useCallback(
    (updates: Partial<Business>) => {
      setBusiness((prev) => (prev ? { ...prev, ...updates } : prev));
      void enqueueOrSend("/api/business", "PATCH", updates as Record<string, unknown>, false).then(
        (res) => {
          if (res?.ok) {
            void refreshStoreData();
          }
        }
      );
    },
    [enqueueOrSend, refreshStoreData]
  );

  const addBranch = useCallback(
    (branchData: { name: string; location: string; phone?: string }) => {
      void fetch("/api/branches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(branchData),
      }).then(async (res) => {
        if (res.ok) {
          await refreshStoreData();
        }
      });
    },
    [refreshStoreData]
  );

  const addWarehouse = useCallback(
    (whData: { name: string; location: string; manager: string }) => {
      void fetch("/api/warehouses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(whData),
      }).then(async (res) => {
        if (res.ok) {
          await refreshStoreData();
        }
      });
    },
    [refreshStoreData]
  );

  const addEmployee = useCallback(
    (emp: Omit<EmployeeAccount, "id" | "tenantId" | "status" | "lastActive">) => {
      void fetch("/api/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(emp),
      }).then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          notifyCenter(
            language === "sw" ? "Imeshindikana" : "Failed",
            data.error || "Imeshindikana kuongeza mfanyakazi.",
            "ERROR"
          );
          return;
        }
        await refreshStoreData();
        notifyCenter(
          language === "sw" ? "Mfanyakazi Ameongezwa" : "Staff Added",
          `${emp.name} ameongezwa kikamilifu.`,
          "SUCCESS"
        );
      });
    },
    [language, notifyCenter, refreshStoreData]
  );

  const switchEmployeeAccount = useCallback(
    async (employeeId: string, pin?: string): Promise<boolean> => {
      if (!pin) return false;
      const res = await fetch("/api/auth/switch-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: employeeId === "owner" ? "" : employeeId,
          targetRole: employeeId === "owner" ? "OWNER" : "",
          pin,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!res.ok || !data.success) {
        notifyCenter(
          language === "sw" ? "PIN Si Sahihi" : "Invalid PIN",
          data.error || "Tafadhali weka PIN sahihi ya mtumiaji huyu.",
          "ERROR"
        );
        return false;
      }
      setActiveModule("dashboard");
      await refreshStoreData();
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const addProduct = useCallback(
    (productData: Omit<Product, "id" | "tenantId">) => {
      const tempId = `prod-${Date.now()}`;
      const newProd: Product = {
        ...productData,
        id: tempId,
        tenantId: business?.id || "",
        branchId: productData.branchId || currentBranch?.id || business?.branches[0]?.id || "",
      };
      setProducts((prev) => [newProd, ...prev]);

      void enqueueOrSend(
        "/api/products",
        "POST",
        newProd as unknown as Record<string, unknown>,
        true
      ).then((res) => {
        if (res?.ok) void refreshStoreData();
      });

      return newProd;
    },
    [business?.branches, business?.id, currentBranch?.id, enqueueOrSend, refreshStoreData]
  );

  const updateProduct = useCallback(
    (updated: Product) => {
      setProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      void enqueueOrSend(
        "/api/products",
        "PATCH",
        updated as unknown as Record<string, unknown>,
        true
      ).then((res) => {
        if (res?.ok) void refreshStoreData();
      });
    },
    [enqueueOrSend, refreshStoreData]
  );

  const deleteProduct = useCallback(
    (id: string) => {
      setProducts((prev) => prev.filter((p) => p.id !== id));
      void enqueueOrSend("/api/products", "PATCH", { id, action: "delete" }, true).then((res) => {
        if (res?.ok) void refreshStoreData();
      });
    },
    [enqueueOrSend, refreshStoreData]
  );

  const recordStockMovement = useCallback(
    (movementData: Omit<StockMovement, "id" | "tenantId" | "createdAt">) => {
      void fetch("/api/stock-movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(movementData),
      }).then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          notifyCenter("Stoo", data.error || "Imeshindikana kusasisha stoo.", "ERROR");
          return;
        }
        await refreshStoreData();
      });
    },
    [notifyCenter, refreshStoreData]
  );

  const processSale = useCallback(
    (saleData: Omit<Sale, "id" | "tenantId" | "createdAt" | "saleNumber"> & { applyTax?: boolean }) => {
      const tenantId = business?.id || "";
      const activeBrId = saleData.branchId || currentBranch?.id || business?.branches[0]?.id || "";
      const saleNum = `INV-${activeDayLabel.replace(/-/g, "").slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
      const createdAtStr = buildEatIsoTimestamp(activeDayLabel);

      const newSale: Sale = {
        ...saleData,
        id: `sale-${Date.now()}`,
        tenantId,
        branchId: activeBrId,
        saleNumber: saleNum,
        cashierName: saleData.cashierName || user?.name || "Cashier",
        createdAt: createdAtStr,
      };

      // Optimistic local state update for responsive POS UX
      setSales((prev) => [newSale, ...prev]);
      setProducts((prev) =>
        prev.map((prod) => {
          const soldItem = saleData.items.find((i) => i.productId === prod.id);
          return soldItem
            ? { ...prod, stockQuantity: Math.max(0, prod.stockQuantity - soldItem.quantity) }
            : prod;
        })
      );

      if (saleData.paymentMethod === "CASH") {
        setCashRegister((prev) => ({
          ...prev,
          cashSales: prev.cashSales + saleData.paidAmount,
        }));
      }

      void enqueueOrSend(
        "/api/sales",
        "POST",
        {
          items: saleData.items,
          discount: saleData.discount,
          paidAmount: saleData.paidAmount,
          paymentMethod: saleData.paymentMethod,
          customerName: saleData.customerName,
          customerPhone: saleData.customerPhone,
          branchId: activeBrId,
          businessDate: activeDayLabel,
          applyTax: saleData.applyTax,
        },
        true
      ).then(async (res) => {
        if (res && !res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          notifyCenter(
            language === "sw" ? "Hitilafu ya Mauzo" : "Sale Error",
            errData.error || "Imeshindikana kuhifadhi mauzo kwenye seva.",
            "ERROR"
          );
          await refreshStoreData();
        } else if (res?.ok) {
          await refreshStoreData();
        }
      });

      return newSale;
    },
    [
      activeDayLabel,
      business?.branches,
      business?.id,
      currentBranch?.id,
      enqueueOrSend,
      language,
      notifyCenter,
      refreshStoreData,
      user?.name,
    ]
  );

  const refundSale = useCallback(
    (saleId: string) => {
      void fetch("/api/sales/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saleId }),
      }).then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          notifyCenter("Refund", data.error || "Imeshindikana kurejesha mauzo.", "ERROR");
          return;
        }
        await refreshStoreData();
        notifyCenter(
          language === "sw" ? "Marejesho Yamekamilika" : "Refund Completed",
          language === "sw"
            ? "Bidhaa zimerudishwa stoo na mahesabu kusawazishwa."
            : "Stock and ledger balances updated cleanly.",
          "SUCCESS"
        );
      });
    },
    [language, notifyCenter, refreshStoreData]
  );

  const createStockTransfer = useCallback(
    async (payload: {
      fromBranchId: string;
      toBranchId: string;
      items: { productId: string; quantity: number }[];
      notes?: string;
    }): Promise<boolean> => {
      const res = await fetch("/api/transfers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": generateIdempotencyKey("tr"),
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notifyCenter(
          language === "sw" ? "Hitilafu ya Uhamisho" : "Transfer Error",
          data.error || "Imeshindikana kutuma mzigo kwenda tawi jingine.",
          "ERROR"
        );
        return false;
      }
      await refreshStoreData();
      notifyCenter(
        language === "sw" ? "Mzigo Umetumwa" : "Transfer Dispatched",
        language === "sw"
          ? "Stoo imepunguzwa kwenye tawi la mwanzo na uhamisho uko njiani."
          : "Source inventory deducted and transfer is now in transit.",
        "SUCCESS"
      );
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const receiveStockTransfer = useCallback(
    async (transferId: string): Promise<boolean> => {
      const res = await fetch("/api/transfers", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": generateIdempotencyKey("tr-recv"),
        },
        body: JSON.stringify({ transferId, action: "receive" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notifyCenter("Transfer", data.error || "Imeshindikana kupokea uhamisho.", "ERROR");
        return false;
      }
      await refreshStoreData();
      notifyCenter(
        language === "sw" ? "Mzigo Umepokelewa" : "Transfer Received",
        language === "sw"
          ? "Bidhaa zimeongezwa rasmi kwenye stoo ya tawi husika."
          : "Inventory has been credited to the destination branch.",
        "SUCCESS"
      );
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const cancelStockTransfer = useCallback(
    async (transferId: string): Promise<boolean> => {
      const res = await fetch("/api/transfers", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": generateIdempotencyKey("tr-cancel"),
        },
        body: JSON.stringify({ transferId, action: "cancel" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notifyCenter("Transfer", data.error || "Imeshindikana kusitisha uhamisho.", "ERROR");
        return false;
      }
      await refreshStoreData();
      notifyCenter(
        language === "sw" ? "Uhamisho Umesitishwa" : "Transfer Cancelled",
        language === "sw"
          ? "Bidhaa zimerejeshwa kwenye stoo ya tawi la awali."
          : "Stock has been returned to the origin branch.",
        "WARNING"
      );
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const addExpense = useCallback(
    (expenseData: Omit<Expense, "id" | "tenantId">) => {
      const targetDate = expenseData.date || activeDayLabel;
      void enqueueOrSend(
        "/api/expenses",
        "POST",
        { ...expenseData, date: targetDate, branchId: expenseData.branchId || currentBranch?.id },
        true
      ).then((res) => {
        if (res?.ok) void refreshStoreData();
      });
    },
    [activeDayLabel, currentBranch?.id, enqueueOrSend, refreshStoreData]
  );

  const addCustomer = useCallback(
    (
      custData: Omit<Customer, "id" | "tenantId" | "totalSpent" | "debtBalance" | "loyaltyPoints"> & {
        initialDebt?: number;
      }
    ) => {
      void fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...custData,
          debtBalance: custData.initialDebt || 0,
        }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const payCustomerDebt = useCallback(
    (customerId: string, amount: number, method = "CASH") => {
      void fetch("/api/customers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId,
          action: "pay_debt",
          amount,
          paymentMethod: method,
        }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const addCustomerDebt = useCallback(
    (customerId: string, amount: number) => {
      void fetch("/api/customers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, action: "add_debt", amount }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const addSupplier = useCallback(
    (supplierData: Omit<Supplier, "id" | "tenantId" | "totalPurchased" | "amountOwed">) => {
      void fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(supplierData),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const createPurchaseOrder = useCallback(
    (poData: Omit<PurchaseOrder, "id" | "tenantId" | "createdAt" | "orderNumber">) => {
      void fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(poData),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const receivePurchaseOrder = useCallback(
    async (orderId: string): Promise<boolean> => {
      const res = await fetch("/api/purchase-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: orderId, action: "receive" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notifyCenter("Manunuzi", data.error || "Imeshindikana kupokea mzigo.", "ERROR");
        return false;
      }
      await refreshStoreData();
      notifyCenter(
        language === "sw" ? "Mzigo Umepokelewa!" : "Stock Received!",
        language === "sw"
          ? "Bidhaa zimeongezwa kwenye stoo na akaunti ya msambazaji kusasishwa."
          : "Stock quantities updated cleanly.",
        "SUCCESS"
      );
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const payPurchaseOrder = useCallback(
    async (orderId: string, amount: number): Promise<boolean> => {
      const res = await fetch("/api/purchase-orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: orderId, action: "pay", amount }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notifyCenter("Malipo ya Msambazaji", data.error || "Imeshindikana kulipa oda.", "ERROR");
        return false;
      }
      await refreshStoreData();
      notifyCenter(
        language === "sw" ? "Malipo Yamefanikiwa" : "Supplier Paid",
        language === "sw"
          ? "Malipo ya msambazaji yamerekodiwa kikamilifu."
          : "Supplier balance updated.",
        "SUCCESS"
      );
      return true;
    },
    [language, notifyCenter, refreshStoreData]
  );

  const createOnlineOrder = useCallback(
    (orderData: Omit<OnlineOrder, "id" | "tenantId" | "createdAt" | "orderNumber">) => {
      const tempOrder: OnlineOrder = {
        ...orderData,
        id: `ord-${Date.now()}`,
        tenantId: business?.id || "",
        orderNumber: `ORD-${Math.floor(100000 + Math.random() * 900000)}`,
        createdAt: buildEatIsoTimestamp(activeDayLabel),
      };

      void fetch("/api/deliveries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(orderData),
      }).then(async (res) => {
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          notifyCenter("Delivery", data.error || "Imeshindikana kuhifadhi oda.", "ERROR");
          return;
        }
        await refreshStoreData();
      });

      return tempOrder;
    },
    [activeDayLabel, business?.id, notifyCenter, refreshStoreData]
  );

  const updateOrderStatus = useCallback(
    (orderId: string, status: OnlineOrder["status"]) => {
      void fetch("/api/deliveries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: orderId, kind: "online_order", status }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const updateDeliveryDetails = useCallback(
    (orderId: string, updates: Partial<OnlineOrder>) => {
      void fetch("/api/deliveries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: orderId, kind: "online_order", ...updates }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const updateDeliveryStatus = useCallback(
    (deliveryId: string, status: DeliveryItem["status"]) => {
      void fetch("/api/deliveries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deliveryId, kind: "delivery", status }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const updateCashRegister = useCallback(
    (data: Partial<CashRegister>) => {
      setCashRegister((prev) => ({ ...prev, ...data }));
      void enqueueOrSend(
        "/api/cash-register",
        "PATCH",
        {
          ...data,
          branchId: currentBranch?.id,
          businessDate: activeDayLabel,
        },
        true
      ).then((res) => {
        if (res?.ok) void refreshStoreData();
      });
    },
    [activeDayLabel, currentBranch?.id, enqueueOrSend, refreshStoreData]
  );

  const buildDailyReportPayload = useCallback(
    (notes?: string, actualCashCounted?: number): Omit<DailyShiftReport, "id" | "tenantId"> => {
      const todaySales = sales.filter((s) => {
        const sDay = s.createdAt.split("T")[0]?.split(" ")[0] || "";
        return sDay === activeDayLabel && s.status === "COMPLETED";
      });
      const todayExps = expenses.filter((e) => e.date === activeDayLabel);

      const totalSales = todaySales.reduce((sum, s) => sum + s.total, 0);
      const cashSalesTotal = todaySales
        .filter((s) => s.paymentMethod === "CASH")
        .reduce((sum, s) => sum + s.paidAmount, 0);
      const mobileSales = todaySales
        .filter((s) => ["MPESA", "AIRTEL_MONEY", "MIXX", "HALOPESA"].includes(s.paymentMethod))
        .reduce((sum, s) => sum + s.paidAmount, 0);
      const creditSales = todaySales.reduce((sum, s) => sum + (s.balance || 0), 0);
      const totalExpenses = todayExps.reduce((sum, e) => sum + e.amount, 0);

      const expectedCash =
        cashRegister.openingBalance +
        cashSalesTotal +
        cashRegister.cashDeposits -
        cashRegister.cashExpenses -
        cashRegister.cashWithdrawals;
      const counted = actualCashCounted !== undefined ? actualCashCounted : cashRegister.actualCash;

      const itemAgg = new Map<string, { name: string; quantity: number; revenue: number }>();
      let totalUnitsSold = 0;
      for (const s of todaySales) {
        for (const it of s.items) {
          totalUnitsSold += it.quantity;
          const prev = itemAgg.get(it.productId) || {
            name: it.productName,
            quantity: 0,
            revenue: 0,
          };
          prev.quantity += it.quantity;
          prev.revenue += it.total;
          itemAgg.set(it.productId, prev);
        }
      }

      return {
        branchName: currentBranch?.name || business?.branches[0]?.name || "Main Branch",
        submittedBy: user?.name || "Staff",
        staffRole: user?.role || "CASHIER",
        submittedAt: buildEatIsoTimestamp(activeDayLabel),
        date: activeDayLabel,
        totalSales,
        cashSales: cashSalesTotal,
        mobileSales,
        creditSales,
        totalExpenses,
        expectedCash,
        actualCashCounted: counted,
        variance: counted - expectedCash,
        totalUnitsSold,
        soldItems: Array.from(itemAgg.values()),
        dailyExpenses: todayExps.map((e) => ({
          category: e.category,
          description: e.description || e.title,
          amount: e.amount,
          paymentMethod: e.paymentMethod || "CASH",
        })),
        remainingStockSummary: {
          totalProductsCount: products.length,
          totalUnitsInStore: products.reduce((sum, p) => sum + p.stockQuantity, 0),
          lowStockCount: products.filter((p) => p.stockQuantity <= p.minStock).length,
          stockSnapshot: products.slice(0, 50).map((p) => ({
            id: p.id,
            name: p.name,
            remainingQty: p.stockQuantity,
            minStock: p.minStock,
            unit: p.unit,
          })),
        },
        notes,
        status: "PENDING_REVIEW",
      };
    },
    [activeDayLabel, business?.branches, cashRegister, currentBranch?.name, expenses, products, sales, user?.name, user?.role]
  );

  const submitDailyReport = useCallback(
    (notes?: string, actualCashCounted?: number) => {
      const payload = buildDailyReportPayload(notes, actualCashCounted);
      const localReport: DailyShiftReport = {
        ...payload,
        id: `rep-${Date.now()}`,
        tenantId: business?.id || "",
      };
      void fetch("/api/daily-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
      return localReport;
    },
    [buildDailyReportPayload, business?.id, refreshStoreData]
  );

  const closeDayAndSendToBoss = useCallback(
    (notes?: string) => {
      const report = submitDailyReport(notes);
      setIsDayClosed(true);
      updateCashRegister({ isOpen: false });
      return report;
    },
    [submitDailyReport, updateCashRegister]
  );

  // Clean non-destructive day rollover (NEVER overwrites historical sale/expense timestamps!)
  const startNewDay = useCallback(() => {
    const todayEat = getEatDateStr(0);
    setActiveDayLabel(todayEat);
    setIsDayClosed(false);
    const freshDrawer: CashRegister = {
      openingBalance: cashRegister.actualCash > 0 ? cashRegister.actualCash : 0,
      cashSales: 0,
      cashExpenses: 0,
      cashDeposits: 0,
      cashWithdrawals: 0,
      actualCash: 0,
      isOpen: true,
      openedAt: `${todayEat} 08:00`,
    };
    setCashRegister(freshDrawer);
    void fetch("/api/cash-register", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...freshDrawer,
        branchId: currentBranch?.id,
        businessDate: todayEat,
      }),
    }).then(() => void refreshStoreData());
  }, [cashRegister.actualCash, currentBranch?.id, refreshStoreData]);

  const approveDailyReport = useCallback(
    (reportId: string) => {
      void fetch("/api/daily-reports", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId }),
      }).then(async (res) => {
        if (res.ok) await refreshStoreData();
      });
    },
    [refreshStoreData]
  );

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    void fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    void fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
  }, []);

  const renewSubscription = useCallback(() => {
    void refreshStoreData();
  }, [refreshStoreData]);

  const updateUserProfile = useCallback(
    (updates: Partial<User> & { newPassword?: string; newPin?: string }) => {
      void fetch("/api/employees", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: user?.id,
          name: updates.name,
          phone: updates.phone,
          avatar: updates.avatar,
          password: updates.newPassword,
          pin: updates.newPin,
        }),
      }).then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          notifyCenter("Wasifu", data.error || "Imeshindikana kusasisha wasifu.", "ERROR");
          return;
        }
        await refreshStoreData();
        notifyCenter(
          language === "sw" ? "Wasifu Umesasishwa" : "Profile Updated",
          language === "sw" ? "Mabadiliko yamehifadhiwa salama." : "Changes saved.",
          "SUCCESS"
        );
      });
    },
    [language, notifyCenter, refreshStoreData, user?.id]
  );

  // Admin methods (enforced on server with SUPER_ADMIN session)
  const adminUpdateEmployee = useCallback(
    (empId: string, updates: Partial<EmployeeAccount>) => {
      void fetch("/api/employees", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: empId, ...updates }),
      }).then(async () => {
        await refreshStoreData();
        if (user?.role === "SUPER_ADMIN") await loadAdminOverview();
      });
    },
    [loadAdminOverview, refreshStoreData, user?.role]
  );

  const adminResetCredentials = useCallback(
    async (
      empId: string,
      newPassword?: string,
      newPin?: string
    ): Promise<{ success: boolean; message: string }> => {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset_credentials",
          userId: empId,
          password: newPassword,
          pin: newPin,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || "Imeshindikana." };
      }
      await loadAdminOverview();
      return {
        success: true,
        message: "Nywila/PIN imesasishwa na kusimbwa kwa usalama (scrypt).",
      };
    },
    [loadAdminOverview]
  );

  const adminExtendSubscription = useCallback(
    (tenantId: string, daysToAdd: number, newStatus?: "ACTIVE" | "EXPIRED" | "SUSPENDED") => {
      const payload = newStatus
        ? { action: "toggle_status", tenantId, status: newStatus }
        : { action: "extend_subscription", tenantId, months: Math.max(1, Math.round(daysToAdd / 30)) };
      void fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then(() => void loadAdminOverview());
    },
    [loadAdminOverview]
  );

  const adminApproveManualPayment = useCallback(
    async (paymentId: string, approve: boolean): Promise<boolean> => {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve_manual_payment", paymentId, approve }),
      });
      if (res.ok) {
        await loadAdminOverview();
        return true;
      }
      return false;
    },
    [loadAdminOverview]
  );

  const adminUpdateTicket = useCallback(
    (ticketId: string, updates: Partial<SupportTicket>) => {
      void fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_ticket",
          ticketId,
          status: updates.status || "RESOLVED",
          resolutionNotes: updates.resolutionNotes,
        }),
      }).then(() => {
        if (user?.role === "SUPER_ADMIN") {
          void loadAdminOverview();
        } else {
          void refreshStoreData();
        }
      });
    },
    [loadAdminOverview, refreshStoreData, user?.role]
  );

  const adminCreateTicket = useCallback(
    async (ticket: Omit<SupportTicket, "id" | "ticketNumber" | "createdAt">) => {
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ticket),
      });
      if (res.ok) {
        await refreshStoreData();
        notifyCenter(
          language === "sw" ? "Tiketi Imetumwa" : "Support Ticket Submitted",
          language === "sw"
            ? "Ombi lako limehifadhiwa. Timu ya msaada itakuhudumia hivi punde."
            : "Your support request has been recorded.",
          "SUCCESS"
        );
      } else {
        notifyCenter("Msaada", "Imeshindikana kutuma tiketi.", "ERROR");
      }
    },
    [language, notifyCenter, refreshStoreData]
  );

  const adminImpersonateStore = useCallback(
    (tenantId: string) => {
      void fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "impersonate", tenantId }),
      }).then(async (res) => {
        if (res.ok) {
          setActiveModule("dashboard");
          await refreshStoreData();
        }
      });
    },
    [refreshStoreData]
  );

  const adminExitImpersonation = useCallback(() => {
    void fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "impersonate", tenantId: null }),
    }).then(async (res) => {
      if (res.ok) {
        setActiveModule("admin_dashboard");
        await refreshStoreData();
      }
    });
  }, [refreshStoreData]);

  const effectiveEmployees =
    user?.role === "SUPER_ADMIN" && !impersonatingTenantId ? globalUsers : employees;

  const t = language === "sw" ? sw : en;
  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        t,
        user,
        business,
        availableBusinesses,
        switchBusiness,
        updateBusinessProfile,
        addBranch,
        addWarehouse,
        currentBranch,
        setCurrentBranch,
        products,
        sales,
        customers,
        expenses,
        suppliers,
        purchaseOrders,
        onlineOrders,
        deliveries,
        warehouses,
        transfers,
        cashRegister,
        stockMovements,
        employees: effectiveEmployees,
        dailyReports,
        notifications,
        unreadNotificationCount,
        markNotificationRead,
        markAllNotificationsRead,
        auditLogs,
        isOffline,
        setIsOffline,
        offlineQueueCount,
        supportTickets,
        adminPayments,
        systemHealth,
        impersonatingTenantId,
        adminUpdateEmployee,
        adminResetCredentials,
        adminExtendSubscription,
        adminUpdateTicket,
        adminCreateTicket,
        adminApproveManualPayment,
        adminImpersonateStore,
        adminExitImpersonation,
        updateUserProfile,
        loginUser,
        logoutUser,
        registerBusiness,
        addEmployee,
        switchEmployeeAccount,
        submitDailyReport,
        closeDayAndSendToBoss,
        startNewDay,
        isDayClosed,
        activeDayLabel,
        approveDailyReport,
        addProduct,
        updateProduct,
        deleteProduct,
        processSale,
        refundSale,
        recordStockMovement,
        createStockTransfer,
        receiveStockTransfer,
        cancelStockTransfer,
        addExpense,
        addCustomer,
        payCustomerDebt,
        addCustomerDebt,
        addSupplier,
        createPurchaseOrder,
        receivePurchaseOrder,
        payPurchaseOrder,
        createOnlineOrder,
        updateOrderStatus,
        updateDeliveryDetails,
        updateDeliveryStatus,
        updateCashRegister,
        renewSubscription,
        refreshStoreData,
        isAiModalOpen,
        setIsAiModalOpen,
        isHydrated,
        isLoadingSession,
        viewState,
        setViewState,
        activeModule,
        setActiveModule,
        centerPopup,
        notifyCenter,
        dismissCenterPopup,
      }}
    >
      {children}

      {centerPopup && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-5 right-5 z-[999999] max-w-sm w-full px-4 sm:px-0 pointer-events-none transition-all duration-300"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`pointer-events-auto bg-white rounded-2xl p-4 shadow-2xl border-2 flex items-start gap-3 transition-all duration-200 ${
              centerPopup.type === "ERROR"
                ? "border-rose-400 bg-rose-50/50"
                : centerPopup.type === "WARNING"
                ? "border-amber-400 bg-amber-50/50"
                : centerPopup.type === "SUCCESS"
                ? "border-emerald-400 bg-emerald-50/50"
                : "border-[#8ECE28] bg-[#F7FCED]"
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                centerPopup.type === "ERROR"
                  ? "bg-rose-100 text-rose-800 border-rose-200"
                  : centerPopup.type === "WARNING"
                  ? "bg-amber-100 text-amber-800 border-amber-200"
                  : centerPopup.type === "SUCCESS"
                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                  : "bg-[#E1FFAC] text-[#1b2f09] border-[#9EDE31]"
              }`}
            >
              {centerPopup.type === "ERROR" ? (
                <AlertCircle className="w-5 h-5" />
              ) : centerPopup.type === "WARNING" ? (
                <AlertTriangle className="w-5 h-5" />
              ) : centerPopup.type === "SUCCESS" ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Info className="w-5 h-5" />
              )}
            </div>

            <div className="flex-1 min-w-0 pr-1">
              <h4
                className={`text-xs font-black tracking-tight ${
                  centerPopup.type === "ERROR"
                    ? "text-rose-900"
                    : centerPopup.type === "WARNING"
                    ? "text-amber-900"
                    : centerPopup.type === "SUCCESS"
                    ? "text-emerald-900"
                    : "text-[#162709]"
                }`}
              >
                {centerPopup.title}
              </h4>
              <p className="text-xs text-[#3b4e33] font-medium mt-0.5 leading-snug break-words">
                {centerPopup.message}
              </p>
            </div>

            <button
              type="button"
              onClick={dismissCenterPopup}
              title="Funga"
              className="p-1 rounded-lg text-[#617758] hover:bg-black/5 hover:text-[#182a0b] transition cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useApp must be used within an AppProvider");
  }
  return context;
}
