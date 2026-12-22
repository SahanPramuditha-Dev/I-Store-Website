import Drawer from "@mui/material/Drawer";
import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  MessageSquare,
  Bot,
  QrCode,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Send,
  Save,
  RotateCcw,
  Search,
  Clock,
  Layers,
  Sparkles,
  Smartphone,
  PhoneCall,
  CheckCheck,
  XCircle,
  Loader2,
  ShieldCheck,
  Activity,
  AlertTriangle,
  Play,
  FileText,
  User,
  Wrench,
  Shield,
  CreditCard,
  Bell,
  ArrowRight,
  Cpu,
  Eye,
  Check,
  CornerDownLeft,
  Bold,
  Italic,
  Strikethrough,
  Code,
  List,
  Smile,
  Copy,
  Plus,
  SlidersHorizontal,
  Zap,
  Tag,
  HelpCircle,
  SendHorizontal,
  Paperclip,
  Trash2,
  Pencil,
  Edit3,
  Image as ImageIcon,
  File,
  Calendar,
  Moon,
  Sun,
  ToggleLeft,
  ToggleRight,
  X,
  Filter,
  BookOpen,
  UserCheck,
  Megaphone,
  Users,
  Target,
  ShieldAlert
} from "lucide-react";
import { Button, Input, Select, CustomerSelect, KpiCard } from "../components/UI";
import { useFeedback } from "../components/FeedbackProvider";
import { useFetch } from "../hooks/useFetch";
import usePageTab from "../hooks/usePageTab";
import api from "../lib/api";
import "./WhatsAppManager.css";

function formatDateTime(isoStr) {
  if (!isoStr) return "—";
  const s = String(isoStr);
  const normalized = s.endsWith("Z") || s.includes("+") ? s : s + "Z";
  try {
    return new Date(normalized).toLocaleString();
  } catch {
    return s;
  }
}

// ─── Status Badge ────────────────────────────────────────────────────────────

function StatusBadge({ status, loading }) {
  if (loading) {
    return (
      <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 px-3.5 py-1.5 rounded-xl text-xs font-bold shadow-sm">
        <Loader2 size={13} className="animate-spin text-cyan-600 dark:text-cyan-400" /> Checking...
      </div>
    );
  }

  const variants = {
    CONNECTED:    { bg: "bg-emerald-50 dark:bg-emerald-500/15", border: "border-emerald-300 dark:border-emerald-500/30", text: "text-emerald-800 dark:text-emerald-300", icon: <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />, label: "CONNECTED" },
    UNPAIRED:     { bg: "bg-amber-50 dark:bg-amber-500/15",   border: "border-amber-300 dark:border-amber-500/30",   text: "text-amber-800 dark:text-amber-300",   icon: <AlertCircle size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />,  label: "Waiting for QR scan" },
    DISCONNECTED: { bg: "bg-rose-50 dark:bg-rose-500/15",    border: "border-rose-300 dark:border-rose-500/30",    text: "text-rose-800 dark:text-rose-300",    icon: <XCircle size={13} className="text-rose-600 dark:text-rose-400 shrink-0" />,       label: "DISCONNECTED" },
    OFFLINE:      { bg: "bg-rose-50 dark:bg-rose-500/15",    border: "border-rose-300 dark:border-rose-500/30",    text: "text-rose-800 dark:text-rose-300",    icon: <XCircle size={13} className="text-rose-600 dark:text-rose-400 shrink-0" />,       label: "MICROSERVICE OFFLINE" },
  };
  const v = variants[status] || { bg: "bg-slate-100 dark:bg-slate-800", border: "border-slate-200 dark:border-white/10", text: "text-slate-700 dark:text-slate-300", icon: <Loader2 size={13} className="animate-spin" />, label: status === "INITIALIZING" || !status ? "Connecting" : status };
  return (
    <div className={`flex items-center gap-2 ${v.bg} border ${v.border} ${v.text} px-3.5 py-1.5 rounded-xl text-xs font-bold shadow-sm`}>
      {v.icon}
      <span>{v.label}</span>
    </div>
  );
}

// ─── WhatsApp Text Formatter Component ───────────────────────────────────────

function FormattedWhatsAppText({ text, isDark = true }) {
  if (!text) return null;
  const lines = String(text).split("\n");

  return (
    <div className="space-y-1 text-xs font-sans leading-relaxed select-text">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="h-2" />;
        if (line.includes("━━━━") || line.includes("────") || line.includes("════")) {
          return <div key={idx} className={`border-b ${isDark ? "border-white/15" : "border-slate-300"} my-2`} />;
        }

        const parts = [];
        const regex = /(\*[^*]+\*|_[^_]+_|~[^~]+~|`[^`]+`|https?:\/\/[^\s]+)/g;
        let lastIndex = 0;
        let match;

        while ((match = regex.exec(line)) !== null) {
          if (match.index > lastIndex) {
            parts.push(line.substring(lastIndex, match.index));
          }
          const token = match[0];
          if (token.startsWith("*") && token.endsWith("*")) {
            parts.push(<strong key={match.index} className={`font-extrabold ${isDark ? "text-slate-900 dark:text-white" : "text-slate-950"}`}>{token.slice(1, -1)}</strong>);
          } else if (token.startsWith("_") && token.endsWith("_")) {
            parts.push(<em key={match.index} className={`italic ${isDark ? "text-emerald-100/90" : "text-emerald-800"}`}>{token.slice(1, -1)}</em>);
          } else if (token.startsWith("~") && token.endsWith("~")) {
            parts.push(<del key={match.index} className={`line-through ${isDark ? "text-slate-500 dark:text-slate-400" : "text-slate-500"}`}>{token.slice(1, -1)}</del>);
          } else if (token.startsWith("`") && token.endsWith("`")) {
            parts.push(<code key={match.index} className={`${isDark ? "bg-slate-950/80 text-cyan-200" : "bg-slate-200 text-cyan-800"} px-1.5 py-0.5 rounded font-mono text-[11px]`}>{token.slice(1, -1)}</code>);
          } else if (token.startsWith("http")) {
            parts.push(
              <a
                key={match.index}
                href={token}
                target="_blank"
                rel="noreferrer"
                className={`${isDark ? "text-cyan-700 dark:text-cyan-300 hover:text-cyan-100" : "text-cyan-700 hover:text-cyan-900"} underline underline-offset-2 break-all font-medium`}
              >
                {token}
              </a>
            );
          }
          lastIndex = regex.lastIndex;
        }
        if (lastIndex < line.length) {
          parts.push(line.substring(lastIndex));
        }

        return <div key={idx} className="leading-relaxed">{parts}</div>;
      })}
    </div>
  );
}

// ─── Message Status Badge ────────────────────────────────────────────────────

function MsgStatusBadge({ status }) {
  const m = {
    READ:      { cls: "bg-cyan-50 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/30", label: "READ", Icon: CheckCheck },
    DELIVERED: { cls: "bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-500/30", label: "DELIVERED", Icon: CheckCheck },
    SENT:      { cls: "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30", label: "SENT", Icon: Check },
    QUEUED:    { cls: "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30", label: "QUEUED", Icon: Clock },
    FAILED:    { cls: "bg-rose-50 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-500/30", label: "FAILED", Icon: XCircle },
    CANCELLED: { cls: "bg-slate-100 dark:bg-slate-700/50 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/10", label: "CANCELLED" },
  }[status] || { cls: "bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/10", label: status };

  return (
    <span className={`border px-2 py-0.5 rounded-md font-extrabold text-[10px] tracking-wide inline-flex items-center gap-1 ${m.cls}`}>
      {m.Icon ? <m.Icon size={11} aria-hidden="true" /> : null}
      {m.label}
    </span>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

const WHATSAPP_TABS = [
  "overview", "inbox", "messenger", "logs", "campaigns", "follow_ups",
  "automation", "templates", "bot_builder", "knowledge_base", "diagnostics",
];

export function WhatsAppManager() {
  const { toast } = useFeedback();
  const [activeTab, setActiveTab] = usePageTab(WHATSAPP_TABS);

  // Overview & Telemetry
  const [overview, setOverview] = useState(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Connection
  const [lastHealthCheck, setLastHealthCheck] = useState(null);
  const [recoveringService, setRecoveringService] = useState(false);
  const [status, setStatus] = useState("INITIALIZING");
  const [portalBridge, setPortalBridge] = useState(null);
  const [dismissedPortalBridgeState, setDismissedPortalBridgeState] = useState(null);
  const [dismissedWhatsAppStatus, setDismissedWhatsAppStatus] = useState(null);
  const [qrCodeUrl, setQrCodeUrl] = useState(null);
  const [connectedUser, setConnectedUser] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  // Templates
  const [templates, setTemplates] = useState([]);
  const [templateCategory, setTemplateCategory] = useState("all");
  const [expandedTemplatePreview, setExpandedTemplatePreview] = useState(null);
  const [showDefaultTemplate, setShowDefaultTemplate] = useState(false);
  const [templateMode, setTemplateMode] = useState("edit");
  const [mobileTemplateOpen, setMobileTemplateOpen] = useState(false);
  const templateInitialized = useRef(false);
  const [templateSearch, setTemplateSearch] = useState("");
  const [selectedEventType, setSelectedEventType] = useState("pos_receipt");
  const [editedBody, setEditedBody] = useState("");
  const [editedActive, setEditedActive] = useState(true);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [activeVariableGroup, setActiveVariableGroup] = useState("all");
  const [testPhoneInput, setTestPhoneInput] = useState("");
  const [sendingTestPreview, setSendingTestPreview] = useState(false);
  const templateListRef = useRef(null);
  const selectedTemplateRowRef = useRef(null);
  const templateTextareaRef = useRef(null);

  // Logs
  const [logs, setLogs] = useState([]);
  const [logRuleEvent, setLogRuleEvent] = useState("");
  const [ruleDetails, setRuleDetails] = useState(null);
  const ruleActivityRequest = useRef(null);
  const [logToday, setLogToday] = useState(false);
  const [mobileConversation, setMobileConversation] = useState(false);
  const [logStatusFilter, setLogStatusFilter] = useState("ALL");
  const [logCategoryFilter, setLogCategoryFilter] = useState("all");
  const [logSearch, setLogSearch] = useState("");
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [totalLogs, setTotalLogs] = useState(0);

  // Pipeline Trace Modal
  const [inspectingTrace, setInspectingTrace] = useState(null);
  const [traceLoading, setTraceLoading] = useState(false);

  // Direct Message Composer
  const [directPhone, setDirectPhone] = useState("");
  const [directMessage, setDirectMessage] = useState("");
  const [directInvoice, setDirectInvoice] = useState("");
  const [directRepair, setDirectRepair] = useState("");
  const [sendingDirect, setSendingDirect] = useState(false);
  const [checkingNumber, setCheckingNumber] = useState(false);
  const [numberStatus, setNumberStatus] = useState(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const customersFetch = useFetch("/customers?limit=200");
  const customers = useMemo(() => {
    if (Array.isArray(customersFetch.data)) return customersFetch.data;
    if (customersFetch.data && Array.isArray(customersFetch.data.items)) return customersFetch.data.items;
    return [];
  }, [customersFetch.data]);

  // Diagnostics Suite
  const [diagnosticError, setDiagnosticError] = useState("");
  const [diagnosticResults, setDiagnosticResults] = useState(null);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);

  // Automation Rules State
  const [automationRules, setAutomationRules] = useState([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [ruleSearch, setRuleSearch] = useState("");
  const [ruleStatus, setRuleStatus] = useState("all");
  const [ruleView, setRuleView] = useState("list");
  const [rulesCategoryFilter, setRulesCategoryFilter] = useState("all");
  const [togglingRuleKey, setTogglingRuleKey] = useState(null);

  // Canned Quick Replies State
  const [quickReplies, setQuickReplies] = useState([]);
  const [shop, setShop] = useState({});
  const [loadingQuickReplies, setLoadingQuickReplies] = useState(false);
  const [showQuickReplyModal, setShowQuickReplyModal] = useState(false);
  const [editingQuickReply, setEditingQuickReply] = useState(null);
  const [quickReplyForm, setQuickReplyForm] = useState({ shortcut: "", title: "", content: "", category: "general" });
  const [savingQuickReply, setSavingQuickReply] = useState(false);
  const [quickReplySearch, setQuickReplySearch] = useState("");
  const [showQuickReplyPicker, setShowQuickReplyPicker] = useState(false);

  // Custom Bot Rules & Away Message State
  const [botRules, setBotRules] = useState([]);
  const [loadingBotRules, setLoadingBotRules] = useState(false);
  const [showBotRuleModal, setShowBotRuleModal] = useState(false);
  const [editingBotRule, setEditingBotRule] = useState(null);
  const [botRuleForm, setBotRuleForm] = useState({
    name: "",
    keywords: "",
    match_type: "contains",
    response_body: "",
    category: "custom",
    priority: 10,
    is_active: true
  });
  const [savingBotRule, setSavingBotRule] = useState(false);
  const [awaySettings, setAwaySettings] = useState({
    enabled: false,
    text: "",
    start_time: "09:00",
    end_time: "20:00",
    active_days: "0,1,2,3,4,5,6"
  });
  const [loadingAwaySettings, setLoadingAwaySettings] = useState(false);
  const [savingAwaySettings, setSavingAwaySettings] = useState(false);
  const [simulatedBotInput, setSimulatedBotInput] = useState("");
  const [simulatedBotReply, setSimulatedBotReply] = useState(null);
  const [simulatingBot, setSimulatingBot] = useState(false);

  // Live Chat State
  const [attachedFile, setAttachedFile] = useState(null);
  const chatFileInputRef = useRef(null);
  const [chats, setChats] = useState([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [chatSearch, setChatSearch] = useState("");
  const [selectedChatPhone, setSelectedChatPhone] = useState(null);
  const [chatData, setChatData] = useState({ phone: "", customer: null, messages: [] });
  const [loadingChatMessages, setLoadingChatMessages] = useState(false);
  const [chatInputText, setChatInputText] = useState("");
  const [sendingChatMsg, setSendingChatMsg] = useState(false);
  const [profilePics, setProfilePics] = useState({});
  const chatContainerRef = useRef(null);
  const chatMessagesEndRef = useRef(null);
  const userScrolledUpRef = useRef(false);
  const prevPhoneRef = useRef(null);
  const prevMsgCountRef = useRef(0);

  // AI Knowledge Base State
  const [kbArticles, setKbArticles] = useState([]);
  const [loadingKb, setLoadingKb] = useState(false);
  const [kbCategoryFilter, setKbCategoryFilter] = useState("All");
  const [kbSearch, setKbSearch] = useState("");
  const [kbCategories, setKbCategories] = useState([]);
  const [showKbModal, setShowKbModal] = useState(false);
  const [editingKbArticle, setEditingKbArticle] = useState(null);
  const [kbForm, setKbForm] = useState({
    title: "",
    category: "Warranty Policy",
    content: "",
    keywords: "",
    priority: 10,
    is_active: true
  });
  const [savingKb, setSavingKb] = useState(false);
  const [kbPreviewQuestion, setKbPreviewQuestion] = useState("");
  const [kbPreviewResult, setKbPreviewResult] = useState(null);
  const [loadingKbPreview, setLoadingKbPreview] = useState(false);

  // Automated Follow-Up Engine State
  const [followUpRules, setFollowUpRules] = useState([]);
  const [followUpMetrics, setFollowUpMetrics] = useState({ scheduled_count: 0, sent_count: 0, cancelled_count: 0, opt_outs_count: 0 });
  const [followUpLogs, setFollowUpLogs] = useState([]);
  const [loadingFollowUps, setLoadingFollowUps] = useState(false);
  const [editingFollowUpRule, setEditingFollowUpRule] = useState(null);
  const [showFollowUpRuleModal, setShowFollowUpRuleModal] = useState(false);
  const [followUpForm, setFollowUpForm] = useState({
    delay_hours: 2,
    max_follow_ups: 2,
    quiet_hours_start: "21:00",
    quiet_hours_end: "08:00",
    template_body: "",
    is_enabled: true
  });
  const [savingFollowUpRule, setSavingFollowUpRule] = useState(false);
  const [triggeringWorker, setTriggeringWorker] = useState(false);

  // Marketing & Bulk Broadcast Campaigns State
  const [reviewCampaign, setReviewCampaign] = useState(false);
  const [campaignName, setCampaignName] = useState("");
  const [campaignSegment, setCampaignSegment] = useState("all");
  const [campaignMessage, setCampaignMessage] = useState("Hello {customer_name}, we value your business at {store_name}! Enjoy an exclusive discount on your next visit with code VIP2026.");
  const [campaignDelaySec, setCampaignDelaySec] = useState(4);
  const [campaignRunning, setCampaignRunning] = useState(false);
  const [campaignProgress, setCampaignProgress] = useState({ sent: 0, total: 0, failed: 0 });
  const [campaignLogs, setCampaignLogs] = useState([]);

  // Audience Segmentation Computation
  const targetAudience = useMemo(() => {
    if (!customers || customers.length === 0) return [];
    if (campaignSegment === "all") return customers;
    if (campaignSegment === "with_balance") return customers.filter(c => Number(c.outstanding_balance || 0) > 0);
    if (campaignSegment === "vip") return customers.filter(c => Number(c.total_spent || 0) > 50000 || Number(c.points || 0) > 100);
    if (campaignSegment === "recent") return customers.slice(0, 20);
    return customers;
  }, [customers, campaignSegment]);

  const campaignAudience = useMemo(() => {
    const eligible = [];
    const excluded = { consent: 0, invalid: 0, duplicate: 0 };
    const seen = new Set();
    for (const customer of targetAudience) {
      const local = String(customer.whatsapp_number || customer.phone || customer.mobile || "").replace(/[\s()+-]/g, "");
      const phone = local.startsWith("0") ? `94${local.slice(1)}` : local;
      if (customer.whatsapp_opt_in !== true) excluded.consent++;
      else if (!/^[1-9]\d{7,14}$/.test(phone)) excluded.invalid++;
      else if (seen.has(phone)) excluded.duplicate++;
      else {
        seen.add(phone);
        eligible.push({ ...customer, campaignPhone: phone });
      }
    }
    return { eligible, excluded };
  }, [targetAudience]);

  const renderCampaignMessage = (customer) => campaignMessage
    .replace(/{customer_name}/g, () => customer?.name || "Valued Customer")
    .replace(/{store_name}/g, "E Store");
  const campaignPreview = renderCampaignMessage(campaignAudience.eligible[0]);
  const unresolvedCampaignVariables = /{[^{}]+}/.test(campaignPreview);
  const canReviewCampaign = Boolean(campaignName.trim() && campaignMessage.trim() &&
    !unresolvedCampaignVariables && campaignAudience.eligible.length && !campaignRunning);

  const handleStartCampaign = async () => {
    if (!reviewCampaign || !canReviewCampaign || status !== "CONNECTED") return;
    const recipients = campaignAudience.eligible;
    setReviewCampaign(false);
    setCampaignRunning(true);
    setCampaignProgress({ sent: 0, total: recipients.length, failed: 0 });
    setCampaignLogs([]);

    let sentCount = 0;
    let failCount = 0;

    for (let i = 0; i < recipients.length; i++) {
      const recipient = recipients[i];
      const phone = recipient.campaignPhone;
      const personalized = renderCampaignMessage(recipient);

      try {
        await api.post("/api/whatsapp/send", {
          phone: phone,
          message: personalized,
          customer_id: recipient.id
        });
        sentCount++;
        setCampaignLogs(prev => [
          { time: new Date().toLocaleTimeString(), phone, name: recipient.name, status: "SENT" },
          ...prev.slice(0, 49)
        ]);
      } catch (err) {
        failCount++;
        setCampaignLogs(prev => [
          { time: new Date().toLocaleTimeString(), phone, name: recipient.name, status: "FAILED" },
          ...prev.slice(0, 49)
        ]);
      }

      setCampaignProgress({ sent: sentCount, total: recipients.length, failed: failCount });
      if (i < recipients.length - 1) {
        await new Promise(r => setTimeout(r, campaignDelaySec * 1000));
      }
    }

    setCampaignRunning(false);
    toast(`Campaign "${campaignName}" Completed! ${sentCount} sent, ${failCount} failed.`, { type: "success" });
  };

  const fetchProfilePic = useCallback(async (phone) => {
    if (!phone) return;
    try {
      const res = await api.get(`/api/whatsapp/chats/${encodeURIComponent(phone)}/profile-pic`);
      if (res.data?.profilePicUrl) {
        setProfilePics(prev => ({ ...prev, [phone]: res.data.profilePicUrl }));
      }
    } catch {
      // Ignored
    }
  }, []);

  const handleChatContainerScroll = () => {
    const el = chatContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distanceFromBottom > 100;
  };

  const fetchChats = useCallback(async () => {
    try {
      setLoadingChats(true);
      const res = await api.get("/api/whatsapp/chats", {
        params: { search: chatSearch.trim() || undefined }
      });
      const chatList = res.data || [];
      setChats(chatList);
      if (!selectedChatPhone && chatList.length > 0) {
        setSelectedChatPhone(chatList[0].phone);
      }
      chatList.slice(0, 15).forEach(c => {
        if (c.phone) fetchProfilePic(c.phone);
      });
    } catch (err) {
      console.error("Failed to fetch WhatsApp chats:", err);
    } finally {
      setLoadingChats(false);
    }
  }, [chatSearch, selectedChatPhone, fetchProfilePic]);

  const fetchChatMessages = useCallback(async (phone) => {
    if (!phone) return;
    try {
      setLoadingChatMessages(true);
      const res = await api.get(`/api/whatsapp/chats/${encodeURIComponent(phone)}/messages`);
      setChatData(res.data || { phone, customer: null, messages: [] });
    } catch (err) {
      console.error("Failed to fetch chat messages:", err);
    } finally {
      setLoadingChatMessages(false);
    }
  }, []);

  useEffect(() => {
    fetchChats();
  }, [chatSearch]);

  useEffect(() => {
    if (activeTab === "inbox") {
      fetchChats();
      const interval = setInterval(() => {
        api.get("/api/whatsapp/chats", { params: { search: chatSearch.trim() || undefined } })
          .then(res => setChats(res.data || []))
          .catch(() => {});
        if (selectedChatPhone) {
          api.get(`/api/whatsapp/chats/${encodeURIComponent(selectedChatPhone)}/messages`)
            .then(res => {
              setChatData(prev => {
                const newMessages = res.data?.messages || [];
                const prevMessages = prev?.messages || [];
                if (newMessages.length === prevMessages.length &&
                    newMessages[newMessages.length - 1]?.id === prevMessages[prevMessages.length - 1]?.id) {
                  return prev;
                }
                return res.data || { phone: selectedChatPhone, customer: null, messages: [] };
              });
            })
            .catch(() => {});
        }
      }, 3500);
      return () => clearInterval(interval);
    }
  }, [activeTab, chatSearch, selectedChatPhone]);

  useEffect(() => {
    if (selectedChatPhone) {
      fetchChatMessages(selectedChatPhone);
    }
  }, [selectedChatPhone, fetchChatMessages]);

  useEffect(() => {
    const isNewChat = prevPhoneRef.current !== selectedChatPhone;
    const msgCount = chatData?.messages?.length || 0;
    const hasNewMsg = msgCount > prevMsgCountRef.current;

    prevPhoneRef.current = selectedChatPhone;
    prevMsgCountRef.current = msgCount;

    if (isNewChat) {
      userScrolledUpRef.current = false;
      setTimeout(() => {
        chatMessagesEndRef.current?.scrollIntoView({ behavior: "auto" });
      }, 60);
    } else if (hasNewMsg && !userScrolledUpRef.current) {
      chatMessagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [chatData?.messages, selectedChatPhone]);

  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      toast({ title: "File Too Large", description: "Attachments must be under 15 MB.", tone: "warning" });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const base64Content = reader.result.split(",")[1];
      const isImg = file.type.startsWith("image/");
      setAttachedFile({
        name: file.name,
        size: file.size,
        type: file.type || "application/octet-stream",
        base64: base64Content,
        previewUrl: isImg ? reader.result : null,
        isImage: isImg
      });
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveAttachedFile = () => {
    setAttachedFile(null);
    if (chatFileInputRef.current) {
      chatFileInputRef.current.value = "";
    }
  };

  const handleSendChatMessage = async (e) => {
    if (e) e.preventDefault();
    if (!selectedChatPhone || (!chatInputText.trim() && !attachedFile) || sendingChatMsg) return;

    const textToSend = chatInputText.trim();
    const currentAttachment = attachedFile;
    setSendingChatMsg(true);

    try {
      const payload = {
        message: textToSend,
        caption: textToSend
      };

      if (currentAttachment) {
        payload.media_base64 = currentAttachment.base64;
        payload.mimetype = currentAttachment.type;
        payload.filename = currentAttachment.name;
      }

      const res = await api.post(`/api/whatsapp/chats/${encodeURIComponent(selectedChatPhone)}/send`, payload);
      setChatInputText("");
      handleRemoveAttachedFile();

      if (res.data?.message) {
        setChatData(prev => ({
          ...prev,
          messages: [...(prev?.messages || []), res.data.message]
        }));
      }
      userScrolledUpRef.current = false;
      setTimeout(() => {
        chatMessagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 60);
      toast({
        title: currentAttachment ? "Attachment & Message Sent" : "Message Sent",
        description: `Delivered to +${selectedChatPhone}`,
        tone: "success",
        iconType: "whatsapp",
        timeoutMs: 2500
      });
      fetchChats();
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || "Failed to send chat reply.";
      toast({
        title: "Message Delivery Failed",
        description: detail,
        tone: "error",
        timeoutMs: 4000
      });
    } finally {
      setSendingChatMsg(false);
    }
  };

  const fetchAutomationRules = useCallback(async () => {
    try {
      setLoadingRules(true);
      const res = await api.get("/api/whatsapp/automation-rules");
      setAutomationRules(res.data?.rules || []);
    } catch (err) {
      console.error("Failed to fetch automation rules:", err);
    } finally {
      setLoadingRules(false);
    }
  }, []);

  const handleToggleRule = async (eventType, isEnabled) => {
    setTogglingRuleKey(eventType);
    try {
      await api.put(`/api/whatsapp/automation-rules/${eventType}`, {
        is_enabled: isEnabled
      });
      setAutomationRules(prev =>
        prev.map(r => (r.event_type === eventType ? { ...r, is_enabled: isEnabled } : r))
      );
      toast({
        title: isEnabled ? "Automation Enabled" : "Automation Disabled",
        description: `Trigger for '${eventType}' is now ${isEnabled ? "active" : "muted"}.`,
        tone: isEnabled ? "success" : "info",
        timeoutMs: 2500
      });
    } catch (err) {
      toast({ title: "Failed to Update Rule", description: err.response?.data?.detail || err.message, tone: "error" });
    } finally {
      setTogglingRuleKey(null);
    }
  };

  const handleBulkToggleRules = async (category, isEnabled) => {
    try {
      setLoadingRules(true);
      await api.post("/api/whatsapp/automation-rules/bulk-toggle", {
        category: category,
        is_enabled: isEnabled
      });
      toast({
        title: isEnabled ? "All Triggers Activated" : "All Triggers Muted",
        description: `${category === "all" ? "All rules" : category + " rules"} updated.`,
        tone: isEnabled ? "success" : "info",
        timeoutMs: 3000
      });
      fetchAutomationRules();
    } catch (err) {
      toast({ title: "Bulk Toggle Failed", description: err.message, tone: "error" });
    } finally {
      setLoadingRules(false);
    }
  };

  const fetchQuickReplies = useCallback(async () => {
    try {
      setLoadingQuickReplies(true);
      const res = await api.get("/api/whatsapp/quick-replies");
      setQuickReplies(res.data?.quick_replies || []);
      setShop(res.data?.shop || {});
    } catch (err) {
      console.error("Failed to fetch quick replies:", err);
    } finally {
      setLoadingQuickReplies(false);
    }
  }, []);

  const handleSaveQuickReply = async (e) => {
    if (e) e.preventDefault();
    if (!quickReplyForm.shortcut.trim() || !quickReplyForm.content.trim()) {
      toast({ title: "Validation Error", description: "Shortcut and content are required.", tone: "warning" });
      return;
    }

    try {
      setSavingQuickReply(true);
      if (editingQuickReply) {
        await api.put(`/api/whatsapp/quick-replies/${editingQuickReply.id}`, quickReplyForm);
        toast({ title: "Quick Reply Updated", description: `Saved ${quickReplyForm.shortcut}`, tone: "success" });
      } else {
        await api.post("/api/whatsapp/quick-replies", quickReplyForm);
        toast({ title: "Quick Reply Created", description: `Added ${quickReplyForm.shortcut}`, tone: "success" });
      }
      setShowQuickReplyModal(false);
      setEditingQuickReply(null);
      setQuickReplyForm({ shortcut: "", title: "", content: "", category: "general" });
      fetchQuickReplies();
    } catch (err) {
      toast({ title: "Save Failed", description: err.response?.data?.detail || err.message, tone: "error" });
    } finally {
      setSavingQuickReply(false);
    }
  };

  const handleDeleteQuickReply = async (id) => {
    if (!window.confirm("Are you sure you want to delete this canned response shortcut?")) return;
    try {
      await api.delete(`/api/whatsapp/quick-replies/${id}`);
      toast({ title: "Quick Reply Deleted", tone: "info" });
      fetchQuickReplies();
    } catch (err) {
      toast({ title: "Delete Failed", description: err.message, tone: "error" });
    }
  };

  const handleInsertQuickReply = (content) => {
    setChatInputText(prev => (prev ? prev + "\n" + content : content));
    setShowQuickReplyPicker(false);
  };

  const fetchBotRules = useCallback(async () => {
    try {
      setLoadingBotRules(true);
      const res = await api.get("/api/whatsapp/bot-rules");
      setBotRules(res.data?.bot_rules || []);
    } catch (err) {
      console.error("Failed to fetch bot rules:", err);
    } finally {
      setLoadingBotRules(false);
    }
  }, []);

  const fetchAwaySettings = useCallback(async () => {
    try {
      setLoadingAwaySettings(true);
      const res = await api.get("/api/whatsapp/away-settings");
      setAwaySettings(res.data || {});
    } catch (err) {
      console.error("Failed to fetch away settings:", err);
    } finally {
      setLoadingAwaySettings(false);
    }
  }, []);

  const handleSaveAwaySettings = async (e) => {
    if (e) e.preventDefault();
    try {
      setSavingAwaySettings(true);
      await api.put("/api/whatsapp/away-settings", awaySettings);
      toast({
        title: "Away Responder Saved",
        description: awaySettings.enabled ? "After-hours responder is ACTIVE." : "Away message is disabled.",
        tone: "success",
        timeoutMs: 3000
      });
    } catch (err) {
      toast({ title: "Save Failed", description: err.message, tone: "error" });
    } finally {
      setSavingAwaySettings(false);
    }
  };

  const handleSaveBotRule = async (e) => {
    if (e) e.preventDefault();
    if (!botRuleForm.name.trim() || !botRuleForm.keywords.trim() || !botRuleForm.response_body.trim()) {
      toast({ title: "Missing Fields", description: "Rule name, keywords, and reply body are required.", tone: "warning" });
      return;
    }

    try {
      setSavingBotRule(true);
      if (editingBotRule) {
        await api.put(`/api/whatsapp/bot-rules/${editingBotRule.id}`, botRuleForm);
        toast({ title: "Bot Rule Updated", description: `Rule '${botRuleForm.name}' saved.`, tone: "success" });
      } else {
        await api.post("/api/whatsapp/bot-rules", botRuleForm);
        toast({ title: "Bot Rule Created", description: `Rule '${botRuleForm.name}' active.`, tone: "success" });
      }
      setShowBotRuleModal(false);
      setEditingBotRule(null);
      setBotRuleForm({
        name: "",
        keywords: "",
        match_type: "contains",
        response_body: "",
        category: "custom",
        priority: 10,
        is_active: true
      });
      fetchBotRules();
    } catch (err) {
      toast({ title: "Failed to Save Bot Rule", description: err.response?.data?.detail || err.message, tone: "error" });
    } finally {
      setSavingBotRule(false);
    }
  };

  const handleDeleteBotRule = async (id) => {
    if (!window.confirm("Are you sure you want to delete this custom bot rule?")) return;
    try {
      await api.delete(`/api/whatsapp/bot-rules/${id}`);
      toast({ title: "Bot Rule Deleted", tone: "info" });
      fetchBotRules();
    } catch (err) {
      toast({ title: "Delete Failed", description: err.message, tone: "error" });
    }
  };

  const handleToggleBotRule = async (rule) => {
    try {
      const nextActive = !rule.is_active;
      await api.put(`/api/whatsapp/bot-rules/${rule.id}`, { is_active: nextActive });
      setBotRules(prev => prev.map(r => (r.id === rule.id ? { ...r, is_active: nextActive } : r)));
      toast({
        title: nextActive ? "Rule Activated" : "Rule Paused",
        description: `'${rule.name}' is now ${nextActive ? "live" : "paused"}.`,
        tone: nextActive ? "success" : "info",
        timeoutMs: 2000
      });
    } catch (err) {
      toast({ title: "Toggle Failed", description: err.message, tone: "error" });
    }
  };

  const handleSimulateBot = () => {
    if (!simulatedBotInput.trim()) return;
    setSimulatingBot(true);
    const query = simulatedBotInput.trim().toLowerCase();

    let matchedRule = null;
    const sorted = [...botRules].filter(r => r.is_active).sort((a, b) => (b.priority || 10) - (a.priority || 10));
    for (const r of sorted) {
      const kws = (r.keywords || "").split(",").map(k => k.trim().toLowerCase()).filter(Boolean);
      if (r.match_type === "exact" && kws.includes(query)) {
        matchedRule = r;
        break;
      }
      if (r.match_type === "startswith" && kws.some(k => query.startsWith(k))) {
        matchedRule = r;
        break;
      }
      if (kws.some(k => query.includes(k))) {
        matchedRule = r;
        break;
      }
    }

    setTimeout(() => {
      if (matchedRule) {
        setSimulatedBotReply({
          rule: matchedRule.name,
          matchType: matchedRule.match_type,
          text: formatWhatsappPreview(matchedRule.response_body)
        });
      } else if (["1", "bill", "invoice"].includes(query)) {
        setSimulatedBotReply({
          rule: "Option 1: Digital Bill Lookup",
          matchType: "system",
          text: formatWhatsappPreview(templates.find(t => t.event_type === "bot_bill_lookup")?.template_body || "🧾 *YOUR LATEST DIGITAL INVOICE*\nInvoice: #INV-2026-000007\nTotal: LKR 1,500.00\nLink: https://i-store-customer-portal-one.vercel.app/invoice/INV-2026-000007")
        });
      } else if (["2", "repair", "job", "status"].includes(query)) {
        setSimulatedBotReply({
          rule: "Option 2: Live Repair Tracker",
          matchType: "system",
          text: formatWhatsappPreview(templates.find(t => t.event_type === "bot_repair_status")?.template_body || "🛠️ *LIVE REPAIR STATUS*\nTicket: #REP-2026-889\nDevice: iPhone 15 Pro Max\nStatus: Ready for Pickup")
        });
      } else if (["3", "warranty"].includes(query)) {
        setSimulatedBotReply({
          rule: "Option 3: Active Warranty Check",
          matchType: "system",
          text: formatWhatsappPreview(templates.find(t => t.event_type === "bot_warranty_check")?.template_body || "🛡️ *ACTIVE WARRANTIES*\nProduct: AirPods Pro Gen 2\nValid Until: August 16, 2027")
        });
      } else if (["4", "hours", "location", "address"].includes(query)) {
        setSimulatedBotReply({
          rule: "Option 4: Store Info & Hours",
          matchType: "system",
          text: formatWhatsappPreview(templates.find(t => t.event_type === "bot_store_info")?.template_body || "📍 *STORE INFO*\nHours: {{store_hours}}\nHotline: {{store_phone}}")
        });
      } else {
        setSimulatedBotReply({
          rule: "Default Greeting & Interactive Menu",
          matchType: "fallback",
          text: formatWhatsappPreview(templates.find(t => t.event_type === "bot_greeting")?.template_body || "👋 *Hello Customer! Welcome to E Store ERP.*\nReply with:\n1 ➔ View latest Bill\n2 ➔ Check Repair Status\n3 ➔ Check Warranty\n4 ➔ Store Hours")
        });
      }
      setSimulatingBot(false);
    }, 250);
  };

  const fetchOverview = useCallback(async () => {
    try {
      setLoadingOverview(true);
      const res = await api.get("/api/whatsapp/overview");
      setOverview(res.data);
      if (res.data?.service) {
        setStatus(res.data.service.status || "OFFLINE");
        setPortalBridge(res.data.service.portalBridge || null);
        setQrCodeUrl(res.data.service.qrCodeUrl || null);
        setConnectedUser(res.data.service.user || null);
      }
    } catch {
      setStatus("OFFLINE");
    } finally {
      setLastHealthCheck(new Date());
      setLoadingOverview(false);
      setLoadingStatus(false);
    }
  }, []);

  const fetchTemplates = useCallback(async () => {
    try {
      const res = await api.get("/api/whatsapp/templates");
      setTemplates(res.data || []);
      const initial = (res.data || []).find(t => t.event_type === selectedEventType) || (res.data || [])[0];
      if (initial && !templateInitialized.current) {
        templateInitialized.current = true;
        setSelectedEventType(initial.event_type);
        setEditedBody(initial.template_body);
        setEditedActive(initial.is_active);
      }
    } catch (err) {
      console.error("Failed to fetch templates:", err);
    }
  }, [selectedEventType]);

  const fetchLogs = useCallback(async () => {
    try {
      setLoadingLogs(true);
      const res = await api.get("/api/whatsapp/logs", {
        params: {
          event_type: logRuleEvent || undefined,
          today: logToday || undefined,
          status: logStatusFilter !== "ALL" ? logStatusFilter : undefined,
          category: logCategoryFilter !== "all" ? logCategoryFilter : undefined,
          search: logSearch.trim() || undefined,
          limit: 50
        }
      });
      setLogs(res.data.logs || []);
      setTotalLogs(res.data.total || 0);
    } catch (err) {
      console.error("Failed to fetch logs:", err);
    } finally {
      setLoadingLogs(false);
    }
  }, [logRuleEvent, logToday, logStatusFilter, logCategoryFilter, logSearch]);

  const fetchKnowledgeBase = useCallback(async () => {
    try {
      setLoadingKb(true);
      const res = await api.get("/api/whatsapp/kb/articles", {
        params: {
          category: kbCategoryFilter !== "All" ? kbCategoryFilter : undefined,
          search: kbSearch.trim() || undefined
        }
      });
      setKbArticles(res.data.articles || []);
      setKbCategories(res.data.categories || []);
    } catch (err) {
      console.error("Failed to fetch knowledge base:", err);
    } finally {
      setLoadingKb(false);
    }
  }, [kbCategoryFilter, kbSearch]);

  const handleSaveKbArticle = async (e) => {
    e.preventDefault();
    try {
      setSavingKb(true);
      if (editingKbArticle) {
        await api.put(`/api/whatsapp/kb/articles/${editingKbArticle.id}`, kbForm);
        toast({ title: "Policy Updated", message: "Knowledge base policy saved successfully.", type: "success" });
      } else {
        await api.post("/api/whatsapp/kb/articles", kbForm);
        toast({ title: "Policy Created", message: "New knowledge base policy added.", type: "success" });
      }
      setShowKbModal(false);
      setEditingKbArticle(null);
      fetchKnowledgeBase();
    } catch (err) {
      toast({ title: "Error", message: err?.response?.data?.detail || "Could not save policy.", type: "error" });
    } finally {
      setSavingKb(false);
    }
  };

  const handleDeleteKbArticle = async (articleId) => {
    if (!window.confirm("Are you sure you want to delete this knowledge base policy?")) return;
    try {
      await api.delete(`/api/whatsapp/kb/articles/${articleId}`);
      toast({ title: "Deleted", message: "Policy removed from knowledge base.", type: "success" });
      fetchKnowledgeBase();
    } catch (err) {
      toast({ title: "Error", message: "Could not delete policy.", type: "error" });
    }
  };

  const handlePreviewKbAnswer = async () => {
    if (!kbPreviewQuestion.trim()) return;
    try {
      setLoadingKbPreview(true);
      const res = await api.post("/api/whatsapp/kb/preview-ai", {
        question: kbPreviewQuestion.trim()
      });
      setKbPreviewResult(res.data.preview);
    } catch (err) {
      toast({ title: "Preview Error", message: "Failed to generate AI test answer.", type: "error" });
    } finally {
      setLoadingKbPreview(false);
    }
  };

  const fetchFollowUps = useCallback(async () => {
    try {
      setLoadingFollowUps(true);
      const res = await api.get("/api/whatsapp/followups/overview");
      setFollowUpRules(res.data.rules || []);
      setFollowUpMetrics(res.data.metrics || { scheduled_count: 0, sent_count: 0, cancelled_count: 0, opt_outs_count: 0 });
      setFollowUpLogs(res.data.recent_logs || []);
    } catch (err) {
      console.error("Failed to fetch follow-ups:", err);
    } finally {
      setLoadingFollowUps(false);
    }
  }, []);

  const handleSaveFollowUpRule = async (e) => {
    e.preventDefault();
    if (!editingFollowUpRule) return;
    try {
      setSavingFollowUpRule(true);
      await api.put(`/api/whatsapp/followups/rules/${editingFollowUpRule.id}`, followUpForm);
      toast({ title: "Rule Updated", message: "Follow-up automation rule saved.", type: "success" });
      setShowFollowUpRuleModal(false);
      setEditingFollowUpRule(null);
      fetchFollowUps();
    } catch (err) {
      toast({ title: "Error", message: "Could not update follow-up rule.", type: "error" });
    } finally {
      setSavingFollowUpRule(false);
    }
  };

  const handleCancelFollowUp = async (logId) => {
    try {
      await api.post(`/api/whatsapp/followups/logs/${logId}/cancel`);
      toast({ title: "Follow-Up Cancelled", message: "Scheduled follow-up has been cancelled.", type: "info" });
      fetchFollowUps();
    } catch (err) {
      toast({ title: "Error", message: "Could not cancel follow-up.", type: "error" });
    }
  };

  const handleTriggerFollowUpWorker = async () => {
    try {
      setTriggeringWorker(true);
      const res = await api.post("/api/whatsapp/followups/process-now");
      toast({
        title: "Follow-Up Worker Run",
        message: `Processed: ${res.data.result.processed_total} | Sent: ${res.data.result.sent} | Cancelled: ${res.data.result.cancelled}`,
        type: "success"
      });
      fetchFollowUps();
    } catch (err) {
      toast({ title: "Worker Error", message: "Failed to run follow-up worker.", type: "error" });
    } finally {
      setTriggeringWorker(false);
    }
  };

  useEffect(() => {
    fetchOverview();
    fetchTemplates();
    fetchQuickReplies();
    fetchAutomationRules();
    const interval = setInterval(fetchOverview, 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (activeTab === "logs") fetchLogs();
    if (activeTab === "automation") fetchAutomationRules();
    if (activeTab === "bot_builder") {
      fetchBotRules();
      fetchAwaySettings();
    }
    if (activeTab === "inbox") fetchQuickReplies();
    if (activeTab === "knowledge_base") fetchKnowledgeBase();
    if (activeTab === "follow_ups") fetchFollowUps();
  }, [activeTab, logRuleEvent, logToday, logStatusFilter, logCategoryFilter, logSearch, kbCategoryFilter, kbSearch]);

  useEffect(() => {
    if (activeTab !== "templates" || !templateListRef.current || !selectedTemplateRowRef.current) return;
    const list = templateListRef.current;
    const row = selectedTemplateRowRef.current;
    const listBounds = list.getBoundingClientRect();
    const rowBounds = row.getBoundingClientRect();
    if (rowBounds.top < listBounds.top) list.scrollTop += rowBounds.top - listBounds.top;
    else if (rowBounds.bottom > listBounds.bottom) list.scrollTop += rowBounds.bottom - listBounds.bottom;
  }, [activeTab, selectedEventType, templates, templateSearch, templateCategory, mobileTemplateOpen]);

  const handleSelectTemplate = (tmpl) => {
    if (savingTemplate) return false;
    if (tmpl.event_type !== selectedEventType && templateDirty &&
      !window.confirm("Discard unsaved changes and open this template?")) return false;
    if (tmpl.event_type === selectedEventType && templateDirty) {
      setMobileTemplateOpen(true);
      return true;
    }
    templateInitialized.current = true;
    setMobileTemplateOpen(true);
    setTemplateMode("edit");
    setSelectedEventType(tmpl.event_type);
    setEditedBody(tmpl.template_body);
    setEditedActive(tmpl.is_active);
    setFeedback("");
    return true;
  };

  const handleInsertVariable = (varName) => {
    const placeholder = `{{${varName}}}`;
    const textarea = templateTextareaRef.current;
    if (!textarea) {
      setEditedBody(prev => prev + placeholder);
      return;
    }
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const text = textarea.value;
    const newText = text.substring(0, start) + placeholder + text.substring(end);
    setEditedBody(newText);
    setTimeout(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = start + placeholder.length;
    }, 0);
  };

  const handleFormatWrap = (prefix, suffix = prefix) => {
    const textarea = templateTextareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? 0;
    const text = textarea.value;
    const selectedText = text.substring(start, end);
    const replacement = `${prefix}${selectedText || "text"}${suffix}`;
    const newText = text.substring(0, start) + replacement + text.substring(end);
    setEditedBody(newText);
    setTimeout(() => {
      textarea.focus();
      if (selectedText) {
        textarea.selectionStart = start;
        textarea.selectionEnd = start + replacement.length;
      } else {
        textarea.selectionStart = start + prefix.length;
        textarea.selectionEnd = start + prefix.length + 4;
      }
    }, 0);
  };

  const handleInsertEmoji = (emoji) => {
    const textarea = templateTextareaRef.current;
    if (!textarea) {
      setEditedBody(prev => prev + emoji);
      return;
    }
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const text = textarea.value;
    const newText = text.substring(0, start) + emoji + text.substring(end);
    setEditedBody(newText);
    setTimeout(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = start + emoji.length;
    }, 0);
  };

  const handleSendTestPreview = async () => {
    const targetPhone = testPhoneInput.trim() || overview?.service?.user?.wid || "94785571342";
    if (!targetPhone) {
      toast({ title: "Recipient Needed", description: "Please enter a phone number to test-send.", tone: "warning" });
      return;
    }
    setSendingTestPreview(true);
    try {
      const resolvedMsg = formatWhatsappPreview(editedBody);
      const res = await api.post("/api/whatsapp/send-direct", {
        phone: targetPhone,
        message: resolvedMsg
      });
      if (res.data?.success) {
        toast({
          title: "Test Message Dispatched",
          description: `Delivered sample template to +${targetPhone}`,
          tone: "success",
          iconType: "whatsapp",
          timeoutMs: 3000
        });
      } else {
        toast({ title: "Delivery Error", description: res.data?.error || "Send failed.", tone: "error" });
      }
    } catch (err) {
      toast({
        title: "Test Send Failed",
        description: err.response?.data?.detail || err.message,
        tone: "error"
      });
    } finally {
      setSendingTestPreview(false);
    }
  };

  const handleSaveTemplate = async () => {
    try {
      setSavingTemplate(true);
      setFeedback("");
      await api.put(`/api/whatsapp/templates/${selectedEventType}`, {
        template_body: editedBody,
        is_active: editedActive
      });
      setTemplates((items) => items.map((item) => item.event_type === selectedEventType
        ? { ...item, template_body: editedBody, is_active: editedActive }
        : item));
      setFeedback("Saved");
      toast({
        title: "Template Saved",
        description: `Changes to ${currentTemplate?.name || selectedEventType} are now live!`,
        tone: "success",
        timeoutMs: 2500
      });
      fetchTemplates();
    } catch {
      setFeedback("Failed to save template.");
      toast({ title: "Save Failed", description: "Could not save template changes.", tone: "error" });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleResetTemplate = async () => {
    if (savingTemplate) return;
    try {
      setSavingTemplate(true);
      const res = await api.post(`/api/whatsapp/templates/${selectedEventType}/reset`);
      setEditedBody(res.data.template_body);
      setEditedActive(res.data.is_active ?? editedActive);
      setTemplates((items) => items.map((item) => item.event_type === selectedEventType
        ? { ...item, template_body: res.data.template_body } : item));
      setShowDefaultTemplate(false);
      setFeedback("Reset to default.");
      toast({ title: "Reset Complete", description: "Template restored to original system wording.", tone: "info" });
      fetchTemplates();
    } catch {
      setFeedback("Failed to reset template.");
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleOpenTrace = async (logId) => {
    try {
      setTraceLoading(true);
      const res = await api.get(`/api/whatsapp/logs/${logId}/trace`);
      setInspectingTrace(res.data);
    } catch (err) {
      toast({ title: "Trace Error", description: "Could not load message trace.", tone: "error" });
    } finally {
      setTraceLoading(false);
    }
  };

  const handleRetryLog = async (logId) => {
    try {
      const res = await api.post(`/api/whatsapp/logs/${logId}/retry`);
      toast({
        title: "WhatsApp Message Retried",
        description: `Message successfully redispatched.`,
        details: `Message ID: ${res.data?.message_id || "retried"} • Status: SENT`,
        tone: "success",
        iconType: "whatsapp",
        timeoutMs: 4500
      });
      fetchLogs();
      fetchOverview();
    } catch (err) {
      const detail = err.response?.data?.detail || err.message;
      toast({
        title: "Retry Failed",
        description: detail,
        tone: "error",
        timeoutMs: 4500
      });
    }
  };

  const handleCheckNumber = async () => {
    if (!directPhone.trim()) return;
    setCheckingNumber(true);
    setNumberStatus(null);
    try {
      const res = await api.get(`/api/whatsapp/check-number/${encodeURIComponent(directPhone.trim())}`);
      setNumberStatus(res.data);
      if (!res.data.isRegistered) {
        toast({ title: "Recipient Not Found", description: `+${res.data.phone || directPhone} is not registered on WhatsApp.`, tone: "warning", timeoutMs: 4000 });
      } else {
        toast({ title: "Number Verified", description: `+${res.data.phone} is active on WhatsApp.`, tone: "success", iconType: "whatsapp", timeoutMs: 3500 });
      }
    } catch (err) {
      toast({ title: "Verification Failed", description: err.response?.data?.detail || "Could not verify number.", tone: "error" });
    } finally {
      setCheckingNumber(false);
    }
  };

  const handleSendDirect = async (e) => {
    e.preventDefault();
    if (!directPhone.trim() || !directMessage.trim()) return;

    try {
      setSendingDirect(true);
      const res = await api.post("/api/whatsapp/send-direct", {
        phone: directPhone,
        message: directMessage,
        invoice_no: directInvoice.trim() || undefined,
        repair_no: directRepair.trim() || undefined
      });

      toast({
        title: "WhatsApp Message Dispatched",
        description: `Message delivered to +${res.data?.phone || directPhone}`,
        details: `Message ID: ${res.data?.message_id || "sent"} • Status: ${res.data?.status || "SENT"}`,
        tone: "success",
        iconType: "whatsapp",
        timeoutMs: 5000
      });

      setDirectPhone("");
      setDirectMessage("");
      setDirectInvoice("");
      setDirectRepair("");
      setSelectedCustomerId("");
      setNumberStatus(null);
      fetchOverview();
      if (activeTab === "logs") fetchLogs();
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || "Failed to send message.";
      toast({
        title: "WhatsApp Dispatch Failed",
        description: detail,
        tone: "error",
        timeoutMs: 5000
      });
    } finally {
      setSendingDirect(false);
    }
  };

  const handleRunDiagnostics = async () => {
    try {
      setRunningDiagnostics(true);
      setDiagnosticError("");
      const res = await api.get("/api/whatsapp/diagnostics/run", { timeout: 30000 });
      if (!Array.isArray(res.data?.results) || !res.data.results.length) {
        setDiagnosticError("No diagnostic results were returned. Try again.");
        return;
      }
      setDiagnosticResults({ ...res.data, completedAt: new Date() });
      toast({
        title: "Diagnostic Completed",
        description: `Overall Pipeline Health: ${res.data?.overall_health}`,
        tone: res.data?.overall_health === "HEALTHY" ? "success" : "warning",
        timeoutMs: 4000
      });
    } catch (err) {
      setDiagnosticError(err.code === "ECONNABORTED" || err.code === "ETIMEDOUT"
        ? "The delivery checks timed out. Try again."
        : "Could not run delivery checks. Check the connection and try again.");
      toast({ title: "Diagnostic Failed", description: err.response?.data?.detail || "Could not run diagnostics.", tone: "error" });
    } finally {
      setRunningDiagnostics(false);
    }
  };

  const handleReconnect = async () => {
    try {
      await api.post("/api/whatsapp/service/reconnect");
      toast({ title: "Re-Initializing Session...", description: "Triggered WhatsApp client restart. A fresh QR code will be generated if unpaired.", tone: "info" });
      setTimeout(fetchOverview, 2500);
    } catch (e) {
      toast({ title: "Reconnect Error", description: "Could not trigger reconnect. Please ensure the background Node.js service is running.", tone: "error" });
    }
  };

  const startDesktopService = async () => {
    setRecoveringService(true);
    try {
      const result = await window.istore.whatsapp.start();
      if (result?.error) throw new Error(result.error);
    } catch {
      toast({ title: "WhatsApp service could not start", description: "Open Diagnostics and check the service status.", tone: "error" });
    } finally {
      await fetchOverview();
      setRecoveringService(false);
    }
  };

  const handleUnlink = async () => {
    if (!window.confirm("Are you sure you want to unlink this WhatsApp device? You will need to scan a new QR code to reconnect.")) return;
    try {
      await api.post("/api/whatsapp/service/logout");
      toast({ title: "Device Unlinked", description: "WhatsApp session cleared. Preparing fresh QR code for new pairing.", tone: "info" });
      setTimeout(fetchOverview, 2000);
    } catch (e) {
      toast({ title: "Unlink Error", description: "Could not unlink device.", tone: "error" });
    }
  };

  const sessionBusy = status === "DISCONNECTED" && overview?.service?.startupIssue === "SESSION_IN_USE";
  const serviceOffline = status === "OFFLINE";
  const pairingRequired = status === "UNPAIRED";
  const canStartDesktop = serviceOffline && typeof window.istore?.whatsapp?.start === "function";
  const recoveryTitle = serviceOffline ? "WhatsApp service is unreachable"
    : sessionBusy ? "WhatsApp session is already in use"
    : pairingRequired ? "Pair your WhatsApp device" : "WhatsApp could not connect";
  const recoveryDetail = serviceOffline
    ? (canStartDesktop ? "Start the local service from E Store." : "Start the WhatsApp service on the computer running the E Store backend, then check again.")
    : sessionBusy ? "Close the other E Store launcher or Chrome process using this WhatsApp session, then retry."
    : pairingRequired ? "Open diagnostics to scan the pairing QR code."
    : "The service is running. Retry the WhatsApp connection or open diagnostics.";

  const currentTemplate = templates.find(t => t.event_type === selectedEventType) || {};

  const templateDirty = Boolean(currentTemplate.event_type &&
    (editedBody !== currentTemplate.template_body || editedActive !== currentTemplate.is_active));
  const templatePreviewLines = editedBody.split("\n");
  const templatePreviewExcerpt = templatePreviewLines.slice(0, 12).join("\n").slice(0, 650);
  const templatePreviewIsLong = templatePreviewExcerpt.length < editedBody.length;
  const showFullTemplatePreview = expandedTemplatePreview === selectedEventType;
  const templateDiffersFromDefault = typeof currentTemplate.default_body === "string" &&
    currentTemplate.template_body !== currentTemplate.default_body;
  const supportedVariables = currentTemplate.variables || [];
  const templateCategories = [...new Set(templates.map((template) => template.category).filter(Boolean))];
  const matchingTemplates = templates.filter((template) =>
    (templateCategory === "all" || template.category === templateCategory) &&
    (template.name || "").toLowerCase().includes(templateSearch.trim().toLowerCase()));

  const formatWhatsappPreview = (text) => {
    if (!text) return "";
    // The shop's own details come from Settings; everything about the customer below is an example.
    // A line that needs only details the shop has not filled in is left out, as the server does.
    const isBlank = (name) => shop[name] === "";
    return text.split("\n")
      .filter((line) => {
        const names = Array.from(line.matchAll(/{{(\w+)}}/g), (match) => match[1]);
        return !names.length || !names.every(isBlank);
      })
      .join("\n")
      .replace(/{{(\w+)}}/g, (placeholder, name) => shop[name] ?? placeholder)
      .replace(/{{customer_name}}/g, "Nexusis Technologies")
      .replace(/{{customer_phone}}/g, "+94 78 557 1342")
      .replace(/{{invoice_number}}/g, "INV-2026-000007")
      .replace(/{{invoice_date}}/g, "2026-08-16 07:27 PM")
      .replace(/{{invoice_total}}/g, "1,500.00")
      .replace(/{{subtotal}}/g, "1,500.00")
      .replace(/{{discount_amount}}/g, "0.00")
      .replace(/{{paid_amount}}/g, "1,500.00")
      .replace(/{{balance_due}}/g, "0.00")
      .replace(/{{payment_method}}/g, "Cash")
      .replace(/{{smart_bill_url}}/g, "https://i-store-customer-portal-one.vercel.app/invoice/INV-2026-000007")
      .replace(/{{job_number}}/g, "REP-2026-889")
      .replace(/{{device_model}}/g, "iPhone 15 Pro Max")
      .replace(/{{reported_issue}}/g, "Display Glass Replacement")
      .replace(/{{repair_status}}/g, "Ready for Pickup")
      .replace(/{{status_note}}/g, "Quality checked & OEM screen fitted")
      .replace(/{{estimated_cost}}/g, "24,500.00")
      .replace(/{{advance_paid}}/g, "5,000.00")
      .replace(/{{repair_tracking_url}}/g, "https://i-store-customer-portal-one.vercel.app/track/REP-2026-889")
      .replace(/{{warranty_period}}/g, "90 Days Replacement")
      .replace(/{{payment_amount}}/g, "1,500.00")
      .replace(/{{refund_amount}}/g, "1,500.00")
      .replace(/{{refund_method}}/g, "Cash")
      .replace(/{{product_name}}/g, "AirPods Pro Gen 2")
      .replace(/{{serial_number}}/g, "H73KD83J99")
      .replace(/{{expiry_date}}/g, "August 16, 2027")
      .replace(/{{transaction_id}}/g, "TX-99812")
      .replace(/{{current_date}}/g, "2026-08-17")
      .replace(/{{current_time}}/g, "01:45 AM")
      .replace(/{{staff_name}}/g, "Manager Sahan")
      .replace(/{{override_reason}}/g, "Special VIP Discount");
  };

  const variableNames = [...new Set(Array.from(editedBody.matchAll(/{{\s*([\w]+)\s*}}/g), (match) => match[1]))];
  const originalVariableNames = new Set(Array.from((currentTemplate.template_body || "").matchAll(/{{\s*([\w]+)\s*}}/g), (match) => match[1]));
  const unknownVariables = variableNames.filter((name) => !supportedVariables.includes(name) && !originalVariableNames.has(name));
  const missingSamples = variableNames.filter((name) => supportedVariables.includes(name) &&
    formatWhatsappPreview(`{{${name}}}`) === `{{${name}}}`);
  const variableGroup = (name) => {
    if (/^customer_/.test(name)) return "Customer";
    if (/^store_/.test(name)) return "Store";
    if (/^(job_|repair_|device_|reported_|status_note|estimated_|advance_)/.test(name)) return "Repair";
    if (/^(warranty_|expiry_|serial_|product_)/.test(name)) return "Warranty";
    if (/^(invoice_|payment_|paid_|subtotal|discount_|balance_|smart_bill|refund_)/.test(name)) return "Invoice and payments";
    return "Other";
  };

  const renderFormattedBubble = (text) => {
    if (!text) return null;
    const resolved = formatWhatsappPreview(text);
    const lines = resolved.split("\n");

    return (
      <div className="space-y-1 text-[13px] text-slate-900 dark:text-slate-100 font-sans leading-relaxed select-text">
        {lines.map((line, idx) => {
          if (!line.trim()) return <div key={idx} className="h-2" />;
          if (line.includes("━━━━")) {
            return <div key={idx} className="border-b border-emerald-500/25 my-2.5" />;
          }

          const parts = [];
          const regex = /(\*[^*]+\*|_[^_]+_|~[^~]+~|`[^`]+`|https?:\/\/[^\s]+)/g;
          let lastIndex = 0;
          let match;

          while ((match = regex.exec(line)) !== null) {
            if (match.index > lastIndex) {
              parts.push(line.substring(lastIndex, match.index));
            }
            const token = match[0];
            if (token.startsWith("*") && token.endsWith("*")) {
              parts.push(<strong key={match.index} className="font-extrabold text-slate-950 dark:text-white">{token.slice(1, -1)}</strong>);
            } else if (token.startsWith("_") && token.endsWith("_")) {
              parts.push(<em key={match.index} className="italic text-emerald-800 dark:text-emerald-100/90">{token.slice(1, -1)}</em>);
            } else if (token.startsWith("~") && token.endsWith("~")) {
              parts.push(<del key={match.index} className="line-through text-slate-500 dark:text-slate-300">{token.slice(1, -1)}</del>);
            } else if (token.startsWith("`") && token.endsWith("`")) {
              parts.push(<code key={match.index} className="bg-slate-200 dark:bg-slate-900/80 px-1.5 py-0.5 rounded font-mono text-xs text-cyan-800 dark:text-cyan-300">{token.slice(1, -1)}</code>);
            } else if (token.startsWith("http")) {
              parts.push(
                <a key={match.index} href={token} target="_blank" rel="noreferrer" className="text-cyan-700 dark:text-cyan-300 underline underline-offset-2 break-all hover:text-cyan-900 dark:hover:text-cyan-200 font-medium">
                  {token}
                </a>
              );
            }
            lastIndex = regex.lastIndex;
          }
          if (lastIndex < line.length) {
            parts.push(line.substring(lastIndex));
          }

          return <div key={idx} className="leading-relaxed">{parts}</div>;
        })}
      </div>
    );
  };

  const matchingQuickReplies = quickReplies.filter((reply) =>
    [reply.shortcut, reply.title, reply.content].some((value) =>
      value?.toLowerCase().includes(quickReplySearch.trim().toLowerCase())));
  const visibleRules = automationRules.filter((rule) => rulesCategoryFilter === "all" || rule.category === rulesCategoryFilter);
  const ruleTriggers = {
    away_message: "Customer messages outside business hours",
    bot_auto_reply: "Customer sends a message",
    customer_welcome: "New customer is added",
    pos_receipt: "Checkout completes",
    payment_receipt: "Payment is recorded",
    payment_reminder: "A balance becomes overdue",
  };
  const matchingRules = visibleRules.filter((rule) =>
    (ruleStatus === "all" || Boolean(rule.is_enabled) === (ruleStatus === "enabled")) &&
    [rule.name, rule.description, rule.category, rule.event_type, ruleTriggers[rule.event_type]]
      .some((value) => value?.toLowerCase().includes(ruleSearch.trim().toLowerCase())));
  const ruleColumns = "xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_9rem_5rem_5rem]";
  const openRuleDetails = async (rule, template) => {
    ruleActivityRequest.current?.abort();
    const controller = new AbortController();
    ruleActivityRequest.current = controller;
    setRuleDetails({ rule, template, state: "loading" });
    try {
      const { data } = await api.get("/api/whatsapp/logs", {
        params: { event_type: rule.event_type, limit: 1 },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setRuleDetails({ rule, template, state: "ready", latest: data.logs?.[0] });
    } catch {
      if (!controller.signal.aborted) setRuleDetails({ rule, template, state: "error" });
    }
  };

  const metrics = overview?.metrics || {};

  const showRecovery = (serviceOffline || status === "DISCONNECTED" || pairingRequired) && dismissedWhatsAppStatus !== status;

  return (
    <div className="min-w-0 space-y-4 pb-4 pr-1">

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!showRecovery && <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={status} loading={loadingStatus} />
          <Button size="sm" variant="secondary" onClick={fetchOverview} disabled={loadingOverview}>
            <RefreshCw size={14} className={loadingOverview ? "animate-spin" : ""} /> Refresh connection
          </Button>
        </div>}
      </div>

      {/* ── Microservice Offline Notification Banner ────────────────────────── */}
      {portalBridge && portalBridge.state !== "online" && portalBridge.state !== "disabled" && dismissedPortalBridgeState !== portalBridge.state && (
        <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">Customer portal OTPs are unavailable: {portalBridge.state === "cloud_unreachable" ? "the cloud connection is unavailable and will retry automatically." : "WhatsApp needs to reconnect or be paired."} Open Diagnostics &amp; QR Pair below. Bills already synced remain available to signed-in customers.</span>
          <button
            type="button"
            onClick={() => setDismissedPortalBridgeState(portalBridge.state)}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-amber-800 transition hover:bg-amber-200/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:text-amber-200 dark:hover:bg-amber-500/20"
            aria-label="Dismiss customer portal warning"
            title="Dismiss"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {showRecovery && (
        <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-xl px-4 py-3 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs shadow-sm">
          <div className="flex items-start gap-3 text-amber-900 dark:text-amber-300">
            <AlertCircle size={18} className="shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div>
              <span className="font-bold">{recoveryTitle}</span>
              <p className="text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                {recoveryDetail}
              </p>
              {lastHealthCheck && <p className="mt-1">Last checked {lastHealthCheck.toLocaleTimeString()}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setActiveTab("diagnostics")}
              className="bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-500/20 dark:hover:bg-amber-500/30 dark:text-amber-200 border border-amber-300 dark:border-amber-500/30 px-3 py-1.5 rounded-xl font-bold transition"
            >
              {pairingRequired ? "Pair WhatsApp" : "Open diagnostics"}
            </button>
            <button
              onClick={canStartDesktop ? startDesktopService : status === "DISCONNECTED" ? handleReconnect : fetchOverview}
              disabled={loadingOverview || recoveringService}
              className="bg-white hover:bg-slate-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10 px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5"
            >
              <RefreshCw size={12} className={loadingOverview ? "animate-spin" : ""} /> {canStartDesktop ? "Start WhatsApp Service" : status === "DISCONNECTED" ? "Retry connection" : "Check now"}
            </button>
            <button
              type="button"
              onClick={() => setDismissedWhatsAppStatus(status)}
              className="grid h-8 w-8 place-items-center rounded-xl border border-amber-300 text-amber-800 transition hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-amber-500/30 dark:text-amber-200 dark:hover:bg-amber-500/20"
              aria-label="Dismiss WhatsApp service warning"
              title="Dismiss"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* ── TAB 1: HUB OVERVIEW ────────────────────────────────────────────── */}
      {activeTab === "overview" && !overview?.metrics && (
        <div role="status" className="rounded-xl border border-token-border-subtle p-5 text-sm text-token-text-secondary">
          {loadingOverview ? "Loading delivery activity…" : "Delivery activity is unavailable. Use Refresh to try again."}
        </div>
      )}
      {activeTab === "overview" && overview?.metrics && (
        <div className="space-y-4 animate-in fade-in duration-150">
          {/* KPI Metrics */}
          <div className="whatsapp-overview-kpis grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard title="Sent today" tone="brand" value={metrics.sent_today || 0} hint="Outbound messages" />
            <KpiCard title="Delivered today" tone="success" value={metrics.delivered_today || 0}
              hint={metrics.sent_today && metrics.delivery_rate_pct != null ? metrics.delivery_rate_pct + "% delivery rate" : "Confirmed deliveries"} />
            <KpiCard title="Read today" tone="info" value={metrics.read_today || 0} hint="Seen by customers" />
            <button type="button" disabled={!metrics.failed_today} aria-label="Review failed messages in Outbox"
              className="rounded-xl text-left focus-visible:ring-2 focus-visible:ring-indigo-500 enabled:hover:ring-2 enabled:hover:ring-rose-400"
              onClick={() => { setLogRuleEvent(""); setLogStatusFilter("FAILED"); setLogToday(true); setLogCategoryFilter("all"); setLogSearch(""); setActiveTab("logs"); }}>
              <KpiCard className="h-full" title="Failed today" tone={metrics.failed_today > 0 ? "danger" : "neutral"} value={metrics.failed_today || 0}
              hint={metrics.failed_today > 0 ? "Requires review" : "No errors"} />
            </button>
            <KpiCard title="Queued messages" tone="warning" value={metrics.active_queue_count ?? overview?.service?.queueSize ?? 0} hint="In the delivery queue" />
          </div>

            <div className="min-w-0 bg-white dark:bg-slate-900/70 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Delivery Activity</h3>
              <Button size="sm" variant="secondary" onClick={() => { setLogRuleEvent(""); setLogStatusFilter("ALL"); setLogToday(false); setLogCategoryFilter("all"); setLogSearch(""); setActiveTab("logs"); }}>View history</Button>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-white/5 rounded-xl p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 size={14} /> Last successful send
                  </div>
                  {overview?.last_activity?.last_success_at ? (
                    <div>
                      <p className="text-xs text-slate-900 dark:text-white font-mono font-semibold">
                        +{overview.last_activity.last_success_recipient}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatDateTime(overview.last_activity.last_success_at)}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 italic">No dispatches recorded.</p>
                  )}
                </div>

                <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-white/5 rounded-xl p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-rose-600 dark:text-rose-400">
                    <AlertTriangle size={14} /> Last failed send
                  </div>
                  {overview?.last_activity?.last_failed_at ? (
                    <div>
                      <p className="text-xs text-slate-900 dark:text-white font-mono font-semibold">
                        +{overview.last_activity.last_failed_recipient}
                      </p>
                      <p className="text-xs text-token-text-secondary break-words" title={overview.last_activity.last_failed_reason}>
                        {overview.last_activity.last_failed_reason}
                      </p>
                      <p className="text-xs text-token-text-secondary">{formatDateTime(overview.last_activity.last_failed_at)}</p>
                    </div>
                  ) : (
                    <p className="text-xs text-emerald-600 dark:text-emerald-400/80 font-semibold">No failures recorded.</p>
                  )}
                </div>
              </div>


            </div>
        </div>
      )}

      {/* ── TAB 0: LIVE CHATS & INBOX ──────────────────────────────────────── */}
      {activeTab === "inbox" && (
        <div className="grid h-[min(700px,calc(100dvh-14rem))] min-h-[420px] grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-12 gap-4 items-stretch animate-in fade-in duration-150">
          {/* Left Panel: Conversation Threads */}
          <div className={`${mobileConversation ? "hidden lg:flex" : "flex"} lg:col-span-4 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 min-h-0 min-w-0 rounded-xl flex-col overflow-hidden shadow-sm`}>
            {/* Header / Search */}
            <div className="p-4 border-b border-slate-200 dark:border-white/10 space-y-3 bg-slate-50 dark:bg-slate-950/40">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MessageSquare size={16} className="text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Inbox</h3>
                </div>
                <span className="text-[10px] font-mono bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full font-bold">
                  {chats.length} Threads
                </span>
              </div>
              <div className="relative">
                <Search size={13} className="absolute left-3 top-2.5 text-slate-500 dark:text-slate-400" />
                <input
                  type="text"
                  placeholder="Search customer, phone, text..."
                  value={chatSearch}
                  onChange={e => setChatSearch(e.target.value)}
                  className="w-full bg-white dark:bg-slate-950/80 border border-slate-200 dark:border-white/10 rounded-xl pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-emerald-500 transition shadow-sm"
                />
                {chatSearch && (
                  <button
                    onClick={() => setChatSearch("")}
                    className="absolute right-2.5 top-2 text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 text-xs"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* Conversation Thread List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5 pr-0.5 wa-custom-scroll">
              {loadingChats && chats.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <Loader2 size={24} className="animate-spin text-emerald-500 mx-auto" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">Loading conversation threads...</p>
                </div>
              ) : chats.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex items-center justify-center mx-auto text-slate-500 dark:text-slate-400">
                    <MessageSquare size={22} />
                  </div>
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No Conversations Found</p>
                  <p className="text-[11px] text-slate-500 max-w-[200px] mx-auto">
                    When customers message your connected WhatsApp number, their chat threads will appear here in real-time.
                  </p>
                </div>
              ) : (
                chats.map(chat => {
                  const isSelected = selectedChatPhone === chat.phone;
                  const lastMsg = chat.last_message || {};
                  const isLastInbound = lastMsg.direction === "inbound";
                  const isLastBot = lastMsg.trigger_type === "bot_auto";

                  const nameParts = (chat.customer_name || "Customer").split(" ");
                  const initials = nameParts.length > 1
                    ? `${nameParts[0][0]}${nameParts[1][0]}`.toUpperCase()
                    : nameParts[0].slice(0, 2).toUpperCase();

                  return (
                    <button
                      key={chat.phone}
                      aria-pressed={isSelected}
                      onClick={() => { setSelectedChatPhone(chat.phone); setMobileConversation(true); }}
                      className={`w-full border-l-4 text-left p-3.5 flex items-start gap-3 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-500 ${
                        isSelected
                          ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500 text-slate-900 dark:text-white"
                          : "border-transparent hover:bg-slate-50 dark:hover:bg-white/5 text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      {profilePics[chat.phone] ? (
                        <img
                          src={profilePics[chat.phone]}
                          alt={chat.customer_name || "Customer"}
                          className="w-10 h-10 rounded-xl object-cover shrink-0 shadow-sm border border-emerald-500/30"
                          onError={(e) => { e.target.style.display = "none"; }}
                        />
                      ) : (
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-black shrink-0 shadow-sm ${
                          isSelected
                            ? "bg-gradient-to-tr from-emerald-600 to-teal-500 text-white font-extrabold"
                            : "bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-emerald-700 dark:text-emerald-300"
                        }`}>
                          {initials}
                        </div>
                      )}

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {chat.customer_name || "Customer"}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono shrink-0">
                            {formatDateTime(lastMsg.created_at || chat.updated_at).split(",")[1] || "Today"}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mb-1">
                          {chat.display_phone || `+${chat.phone}`}
                        </p>

                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {isLastInbound ? (
                            <span className="text-cyan-600 dark:text-cyan-400 shrink-0 font-bold">Customer:</span>
                          ) : isLastBot ? (
                            <span className="text-amber-600 dark:text-amber-400 shrink-0 font-bold flex items-center gap-1">
                              <Bot size={11} /> Bot:
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400 shrink-0 font-bold">Staff:</span>
                          )}
                          <span className="truncate text-slate-700 dark:text-slate-300">
                            {lastMsg.body || "No messages"}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel: Chat Window & Reply */}
          <div className={`${mobileConversation ? "flex" : "hidden lg:flex"} lg:col-span-8 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 min-h-0 min-w-0 rounded-xl flex-col overflow-hidden shadow-sm`}>
            <Button size="sm" variant="secondary" className="m-2 self-start lg:hidden" onClick={() => setMobileConversation(false)}>Back to inbox</Button>
            {selectedChatPhone ? (
              <>
                <div className="p-4 bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    {profilePics[selectedChatPhone] ? (
                      <img
                        src={profilePics[selectedChatPhone]}
                        alt={chatData.customer?.name || "Customer"}
                        className="w-11 h-11 rounded-2xl object-cover shadow-sm border border-emerald-500/40 shrink-0"
                        onError={(e) => { e.target.style.display = "none"; }}
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center font-black text-xs shadow-sm shrink-0">
                        {((chatData.customer?.name || "Customer").slice(0, 2)).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-black text-slate-900 dark:text-white">
                          {chatData.customer?.name || "Customer"}
                        </h3>
                        <span className="text-[10px] font-mono bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.2 rounded-full font-bold">
                          +{selectedChatPhone}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {chatData.customer?.invoices_count > 0 && (
                          <span className="text-cyan-700 dark:text-cyan-300">
                            <FileText size={12} aria-hidden="true" /> {chatData.customer.invoices_count} Invoices
                          </span>
                        )}
                        {chatData.customer?.repairs_count > 0 && (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                            <Wrench size={12} aria-hidden="true" /> {chatData.customer.repairs_count} Active Repairs
                          </span>
                        )}
                        {status === "CONNECTED" ? (
                          <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-bold">
                            <CheckCircle2 size={11} /> Bot active
                          </span>
                        ) : status === "UNPAIRED" ? (
                          <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1 font-bold">
                            <AlertCircle size={11} /> Device Unpaired (Read-Only History)
                          </span>
                        ) : (
                          <span className="text-rose-600 dark:text-rose-400 flex items-center gap-1 font-bold">
                            <XCircle size={11} /> Service Offline (Read-Only History)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {status !== "CONNECTED" && (
                      <button
                        onClick={() => setActiveTab("diagnostics")}
                        className="text-[11px] bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-3 py-1.5 rounded-xl shadow-xs transition flex items-center gap-1"
                      >
                        <QrCode size={12} /> Link Device
                      </button>
                    )}
                    <Button
                      onClick={() => fetchChatMessages(selectedChatPhone)}
                      variant="outline"
                      size="sm"
                      className="border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5 text-slate-700 dark:text-slate-300 rounded-xl px-3"
                      aria-label="Refresh conversation" title="Refresh conversation"
                    >
                      <RefreshCw size={12} className={loadingChatMessages ? "animate-spin text-cyan-500" : ""} />
                    </Button>
                  </div>
                </div>

                {/* Unpaired/Offline Notice Banner */}
                {status !== "CONNECTED" && (
                  <div className="px-4 py-2.5 bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200/80 dark:border-amber-500/20 flex items-center justify-between text-xs text-amber-900 dark:text-amber-200">
                    <span className="flex items-center gap-2 font-medium">
                      <AlertCircle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                      Viewing saved ERP conversation history. Re-link your WhatsApp phone to send live messages and resume automated replies.
                    </span>
                    <button
                      onClick={() => setActiveTab("diagnostics")}
                      className="text-[11px] font-bold text-amber-800 dark:text-amber-300 hover:underline shrink-0 ml-2"
                    >
                      Scan QR Code →
                    </button>
                  </div>
                )}

                {/* Message Bubble Thread */}
                <div
                  ref={chatContainerRef}
                  onScroll={handleChatContainerScroll}
                  className="flex-1 p-5 overflow-y-auto space-y-3.5 bg-slate-100/70 dark:bg-[#0b141a] wa-custom-scroll"
                >
                  {loadingChatMessages && chatData.messages.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <Loader2 size={24} className="animate-spin text-emerald-500 mx-auto" />
                      <p className="text-xs text-slate-500 dark:text-slate-400">Loading messages...</p>
                    </div>
                  ) : chatData.messages.length === 0 ? (
                    <div className="p-8 text-center space-y-2 text-slate-500 dark:text-slate-400 text-xs">
                      No message history found for this number. Send the first message below!
                    </div>
                  ) : (
                    chatData.messages.map(msg => {
                      const isInbound = msg.direction === "inbound" || msg.trigger_type === "customer_inbound" || msg.status === "RECEIVED";
                      const isBot = msg.trigger_type === "bot_auto";

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isInbound ? "items-start" : "items-end"}`}
                        >
                          <div
                            className={`w-fit min-w-0 max-w-[min(100%,32rem)] break-words px-3 py-2 rounded-xl shadow-sm text-sm leading-relaxed ${
                              isInbound
                                ? "bg-white text-slate-900 border border-slate-200/80 rounded-tl-sm dark:bg-[#202c33] dark:text-slate-100 dark:border-white/5"
                                : isBot
                                ? "bg-emerald-50 text-emerald-950 border border-emerald-200 rounded-tr-sm dark:bg-[#064e3b] dark:text-slate-100 dark:border-emerald-600/40"
                                : "bg-emerald-100/90 text-emerald-950 border border-emerald-300/80 rounded-tr-sm dark:bg-[#005c4b] dark:text-slate-100 dark:border-[#007a63]"
                            }`}
                          >
                            {!isInbound && (
                              <p className="mb-0.5 text-[11px] font-semibold opacity-75">{isBot ? "Auto-reply" : "Staff"}</p>
                            )}

                            {msg.media_url && (
                              <div className="mb-2 p-2 bg-black/5 dark:bg-black/40 border border-slate-200 dark:border-white/10 rounded-xl flex items-center gap-2 text-xs">
                                <FileText size={16} className="text-cyan-600 dark:text-cyan-400 shrink-0" />
                                <span className="truncate font-mono text-cyan-800 dark:text-cyan-200 text-[11px]">{msg.media_url}</span>
                              </div>
                            )}

                            <FormattedWhatsAppText text={msg.message_body} isDark={false} />

                            <div className="flex items-center justify-end gap-1 text-[10px] text-slate-500 dark:text-white/50 tabular-nums mt-1">
                              <span>{formatDateTime(msg.created_at)}</span>
                              {!isInbound && ["DELIVERED", "READ"].includes(String(msg.status).toUpperCase()) && (
                                <span className="text-emerald-600 dark:text-emerald-300 font-bold" title={msg.status}>
                                  <CheckCheck size={13} aria-label={msg.status || "Status unknown"} />
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatMessagesEndRef} />
                </div>

                {/* Popover for Canned Replies */}
                {showQuickReplyPicker && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-white/10 space-y-2 max-h-56 overflow-y-auto wa-custom-scroll">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-300 flex items-center gap-1">
                        <Zap size={13} className="text-amber-500" /> Quick replies
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowQuickReplyPicker(false)}
                        className="text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-white p-1"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <input aria-label="Search quick replies" placeholder="Search quick replies…" value={quickReplySearch}
                      onChange={(event) => setQuickReplySearch(event.target.value)}
                      className="w-full rounded-lg border border-token-border-subtle bg-surface-ground px-3 py-2 text-sm" />
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQuickReply(null);
                        setQuickReplyForm({ shortcut: "", title: "", content: "", category: "general" });
                        setShowQuickReplyModal(true);
                      }}
                      className="text-xs bg-white dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 font-bold px-2 py-1 rounded-lg border border-slate-200 dark:border-white/10 transition flex items-center gap-1"
                      title="Manage Canned Replies"
                    >
                      <Plus size={12} /> New reply
                    </button>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {matchingQuickReplies.map(qr => (
                        <div key={qr.id} className="relative min-w-0">
                        <button
                          type="button"
                          disabled={qr.missing?.length > 0}
                          onClick={() => handleInsertQuickReply(qr.text || qr.content)}
                          className="w-full h-full min-w-0 text-left p-2.5 pr-20 bg-white dark:bg-slate-950/70 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-white/5 hover:border-emerald-500/30 rounded-xl cursor-pointer disabled:cursor-not-allowed transition space-y-1 group shadow-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-400">{qr.shortcut}</span>
                            <span className="text-[10px] bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded font-mono uppercase">{qr.category}</span>
                          </div>
                          <p className="text-xs font-bold text-slate-800 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-300">{qr.title}</p>
                          {qr.missing?.length > 0
                            ? <p className="text-[11px] text-amber-700 dark:text-amber-300">Add the {qr.missing.join(", ")} in Settings, Store details, Bank Details.</p>
                            : <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{qr.text || qr.content}</p>}
                        </button>
                        <div className="absolute right-1 bottom-1 flex">
                          <button
                            type="button" aria-label={`Edit ${qr.shortcut}`} title="Edit"
                            onClick={() => {
                              setEditingQuickReply(qr);
                              setQuickReplyForm({ shortcut: qr.shortcut, title: qr.title, content: qr.content, category: qr.category });
                              setShowQuickReplyModal(true);
                            }}
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-cyan-700 dark:hover:text-cyan-300"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button" aria-label={`Delete ${qr.shortcut}`} title="Delete"
                            onClick={() => handleDeleteQuickReply(qr.id)}
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-300"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        </div>
                      ))}
                      {matchingQuickReplies.length === 0 && (
                        <p className="text-xs text-slate-500 col-span-2 text-center py-2">{quickReplies.length ? "No matching replies." : "No quick replies configured yet."}</p>
                      )}
                    </div>
                  </div>
                )}

                {/* Attachment Preview Banner */}
                {attachedFile && (
                  <div className="px-4 py-2 bg-slate-100 dark:bg-slate-900/90 border-t border-emerald-300 dark:border-emerald-500/30 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 truncate">
                      {attachedFile.isImage ? (
                        <img src={attachedFile.previewUrl} alt="Preview" className="w-9 h-9 object-cover rounded-lg border border-slate-200 dark:border-white/20" />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                          <FileText size={18} />
                        </div>
                      )}
                      <div className="truncate">
                        <p className="font-bold text-slate-900 dark:text-white truncate max-w-xs">{attachedFile.name}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">{(attachedFile.size / 1024).toFixed(1)} KB • Ready to send</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleRemoveAttachedFile}
                      className="p-1 rounded-lg bg-rose-100 hover:bg-rose-200 dark:bg-rose-500/20 dark:hover:bg-rose-500/30 text-rose-700 dark:text-rose-300 transition"
                      title="Remove attachment"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                <input
                  type="file"
                  ref={chatFileInputRef}
                  onChange={handleFileSelect}
                  accept="image/*,.pdf,.doc,.docx,.txt"
                  className="hidden"
                />

                {/* Live Message Input */}
                <form
                  onSubmit={handleSendChatMessage}
                  className="p-3 bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-white/10 flex items-end gap-2"
                >
                  <button
                    type="button"
                    onClick={() => chatFileInputRef.current?.click()}
                    className={`p-3 rounded-xl border transition flex items-center justify-center shrink-0 cursor-pointer ${
                      attachedFile
                        ? "bg-emerald-500/20 border-emerald-500 text-emerald-600 dark:text-emerald-300"
                        : "bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    }`}
                    title="Attach Image or PDF Document"
                  >
                    <Paperclip size={18} />
                  </button>

                  <Button type="button" size="sm" variant="secondary" title="Quick replies"
                    aria-label="Quick replies" aria-expanded={showQuickReplyPicker}
                    onClick={() => setShowQuickReplyPicker((open) => !open)} className="h-11 shrink-0">
                    <Zap size={16} /><span className="hidden xl:inline">Quick replies</span>
                  </Button>

                  <div className="min-w-0 flex-1">
                    <textarea
                      rows={Math.max(1, Math.min(4, chatInputText.split("\n").length))}
                      aria-label="Write a message"
                      value={chatInputText}
                      onChange={e => setChatInputText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === "/" && !chatInputText) {
                          e.preventDefault();
                          setShowQuickReplyPicker(true);
                        }
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleSendChatMessage();
                        }
                      }}
                      placeholder={
                        status !== "CONNECTED"
                          ? "Device not paired. Re-link WhatsApp in Diagnostics & QR Pair tab to send live replies..."
                          : attachedFile
                          ? `Add caption for ${attachedFile.name}...`
                          : `Write a message…`
                      }
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-emerald-500 transition resize-none leading-relaxed shadow-inner"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={sendingChatMsg || (!chatInputText.trim() && !attachedFile) || status !== "CONNECTED"}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold h-11 px-3 sm:px-4 rounded-xl flex items-center justify-center gap-2 shadow-sm cursor-pointer shrink-0 transition"
                  >
                    {sendingChatMsg ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <>
                        <Send size={15} />
                        <span>Send</span>
                      </>
                    )}
                  </Button>
                </form>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-4">
                <div className="w-16 h-16 rounded-3xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shadow-sm">
                  <MessageSquare size={32} />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h3 className="text-base font-black text-slate-900 dark:text-white">Select a WhatsApp Conversation</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Choose a conversation thread from the left list to view the message history or reply in real-time.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB: MARKETING CAMPAIGNS & BROADCAST WIZARD ───────────────────── */}
      {activeTab === "campaigns" && (
        <div className="space-y-4 animate-in fade-in duration-150">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            {/* Left: Campaign Builder */}
            <div className="lg:col-span-2 space-y-5 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 shadow-sm">
              <h4 className="text-sm font-bold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                <Target size={16} className="text-emerald-600 dark:text-emerald-400" /> Campaigns
              </h4>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Campaign title *
                  </label>
                  <input
                    type="text"
                    value={campaignName}
                    onChange={e => setCampaignName(e.target.value)}
                    placeholder="e.g. Summer Tech Clearance Sale 2026"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-white outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Audience segment
                    </label>
                    <Select minWidth={0} aria-label="Customer segment"
                      value={campaignSegment}
                      onChange={e => setCampaignSegment(e.target.value)}
                    >
                      <option value="all">All Registered Customers ({customers?.length || 0})</option>
                      <option value="vip">VIP High Spenders (LKR 50k+ or 100+ pts)</option>
                      <option value="with_balance">Customers with Pending Dues</option>
                      <option value="recent">Recent 20 Customers (Test Batch)</option>
                    </Select>
                  </div>

                  <details className="rounded-lg border border-token-border-subtle p-3">
                    <summary className="cursor-pointer text-sm font-medium">Advanced settings</summary>
                    <label className="block text-sm font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Send interval
                    </label>
                    <Select minWidth={0} aria-label="Message delay"
                      value={campaignDelaySec}
                      onChange={e => setCampaignDelaySec(Number(e.target.value))}
                    >
                      <option value={3}>3 Seconds / message (Standard)</option>
                      <option value={4}>4 Seconds / message (Recommended)</option>
                      <option value={6}>6 Seconds / message</option>
                      <option value={10}>10 Seconds / message</option>
                    </Select>
                  </details>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-sm font-semibold text-slate-600 dark:text-slate-400">
                      Message *
                    </label>
                    <div className="flex items-center gap-1">
                      {["{customer_name}", "{store_name}"].map(v => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setCampaignMessage(prev => prev + " " + v)}
                          className="text-[10px] bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded font-mono border border-slate-200 dark:border-white/10"
                        >
                          + {v}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={campaignMessage}
                    onChange={e => setCampaignMessage(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-xs text-slate-900 dark:text-white outline-none focus:border-emerald-500 leading-relaxed"
                  />
                </div>

                {unresolvedCampaignVariables && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Resolve unknown message variables before sending.</p>}
                <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-token-border-subtle bg-white py-3 dark:bg-slate-900">
                  <span className="text-sm text-token-text-secondary">{campaignAudience.eligible.length} eligible recipients</span>
                  <Button disabled={!canReviewCampaign} onClick={() => setReviewCampaign(true)}>Review campaign</Button>
                </div>
                {reviewCampaign && (
                  <section aria-label="Campaign review" className="space-y-3 rounded-xl border border-indigo-300 bg-indigo-50 p-4 dark:border-indigo-700 dark:bg-indigo-950/50">
                    <h4 className="font-semibold">Review {campaignName}</h4>
                    <p className="text-sm">One message every {campaignDelaySec} seconds · About {Math.max(0, campaignAudience.eligible.length - 1) * campaignDelaySec} seconds of spacing, plus send time</p>
                    <p className="whitespace-pre-wrap break-words text-sm">{campaignPreview}</p>
                    {status !== "CONNECTED" && <p className="text-sm">Connect WhatsApp before sending.</p>}
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => setReviewCampaign(false)}>Back to editing</Button>
                      <Button disabled={!canReviewCampaign || status !== "CONNECTED"} onClick={handleStartCampaign}>Send to {campaignAudience.eligible.length} recipients</Button>
                    </div>
                  </section>
                )}
              </div>
            </div>

            <div className="min-w-0 space-y-4">
              <section className="space-y-3 rounded-xl border border-token-border-subtle bg-white p-4 dark:bg-slate-900">
                <h4 className="font-semibold">Audience</h4>
                <p className="text-sm">{targetAudience.length} selected · {campaignAudience.eligible.length} eligible</p>
                <p className="text-xs text-token-text-secondary">{campaignAudience.excluded.consent} without opt-in · {campaignAudience.excluded.invalid} invalid numbers · {campaignAudience.excluded.duplicate} duplicates</p>
                <details>
                  <summary className="cursor-pointer text-sm font-medium">View eligible recipients</summary>
                  <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto text-sm">
                    {campaignAudience.eligible.map((customer) => (
                      <li key={customer.campaignPhone}>{customer.name || customer.campaignPhone} · +{customer.campaignPhone}</li>
                    ))}
                  </ul>
                </details>
              </section>
              <section className="space-y-2 rounded-xl border border-token-border-subtle bg-white p-4 dark:bg-slate-900">
                <h4 className="font-semibold">Message preview</h4>
                <p className="whitespace-pre-wrap break-words rounded-lg bg-emerald-50 p-3 text-sm dark:bg-emerald-950/50">{campaignPreview || "Write a message to see its preview."}</p>
              </section>

              {/* Live Dispatch Stream */}
              <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-2xl p-5 shadow-sm space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Activity size={14} className="text-cyan-600 dark:text-cyan-400" /> Campaign delivery
                </h4>

                <div className="max-h-[160px] overflow-y-auto space-y-1.5 custom-scrollbar text-[11px]">
                  {campaignProgress.total > 0 && (
                    <p role="status" className="py-1 text-sm">{campaignProgress.sent} sent · {campaignProgress.failed} failed · {campaignProgress.total - campaignProgress.sent - campaignProgress.failed} remaining</p>
                  )}
                  {campaignLogs.map((log, idx) => (
                    <div key={idx} className="flex items-center justify-between py-1 px-2 rounded-lg bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-white/5 font-mono">
                      <span className="text-slate-500 text-[10px]">{log.time}</span>
                      <span className="truncate max-w-[120px] text-slate-700 dark:text-slate-300 font-sans font-bold">{log.name}</span>
                      <span className={log.status === "SENT" ? "text-emerald-600 font-bold" : "text-rose-500 font-bold"}>
                        {log.status}
                      </span>
                    </div>
                  ))}
                  {campaignLogs.length === 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-4">No active broadcast running.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {activeTab === "knowledge_base" && (
        <div className="space-y-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 shadow-sm flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen size={20} className="text-emerald-600 dark:text-emerald-400" /> Knowledge base
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Manage the store policies used to answer customer questions.
              </p>
            </div>

            <Button
              onClick={() => {
                setEditingKbArticle(null);
                setKbForm({
                  title: "",
                  category: "Warranty Policy",
                  content: "",
                  keywords: "",
                  priority: 10,
                  is_active: true
                });
                setShowKbModal(true);
              }}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl px-4 flex items-center gap-2 shadow-sm"
            >
              <Plus size={14} /> Add Policy Article
            </Button>
          </div>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            {/* Left 2 Columns: Policy Management Table */}
            <div className="lg:col-span-2 space-y-4">
              <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-2xl p-4 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search policies by title or keyword..."
                      value={kbSearch}
                      onChange={e => setKbSearch(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <Select fullWidth={false} minWidth={0} aria-label="Knowledge base category"
                    value={kbCategoryFilter}
                    onChange={e => setKbCategoryFilter(e.target.value)}
                  >
                    <option value="All">All Categories</option>
                    {kbCategories.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </Select>
                </div>

                {loadingKb ? (
                  <div className="py-12 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 gap-2">
                    <Loader2 size={24} className="animate-spin text-emerald-500" />
                    <span className="text-xs">Loading knowledge base articles...</span>
                  </div>
                ) : kbArticles.length === 0 ? (
                  <div className="py-12 text-center text-slate-500 text-xs">
                    No knowledge base articles found matching your criteria.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {kbArticles.map(article => (
                      <div
                        key={article.id}
                        className="bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10 hover:border-emerald-500/40 rounded-xl p-4 transition-all duration-200 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-400 text-[10px] font-bold px-2 py-0.5 rounded-md">
                                {article.category}
                              </span>
                              <span className="text-slate-900 dark:text-white font-bold text-sm">{article.title}</span>
                              <span className="text-slate-500 dark:text-slate-400 text-[10px] font-mono">v{article.version}</span>
                              {!article.is_active && (
                                <span className="bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-400 text-[10px] font-bold px-1.5 py-0.5 rounded">
                                  INACTIVE
                                </span>
                              )}
                            </div>
                            {article.keywords && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 font-mono">
                                <Tag size={11} className="text-slate-500 dark:text-slate-400" /> {article.keywords}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => {
                                setEditingKbArticle(article);
                                setKbForm({
                                  title: article.title,
                                  category: article.category,
                                  content: article.content,
                                  keywords: article.keywords,
                                  priority: article.priority,
                                  is_active: article.is_active
                                });
                                setShowKbModal(true);
                              }}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/10 rounded-lg transition-colors"
                              title="Edit Policy"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              onClick={() => handleDeleteKbArticle(article.id)}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg transition-colors"
                              title="Delete Policy"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="bg-white dark:bg-black/30 border border-slate-200 dark:border-white/5 rounded-lg p-3 text-xs text-slate-700 dark:text-slate-300 font-sans leading-relaxed whitespace-pre-wrap max-h-40 overflow-y-auto wa-custom-scroll">
                          {article.content}
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-white/5">
                          <span>Priority: {article.priority}</span>
                          <span>Last updated: {formatDateTime(article.updated_at)} by {article.updated_by}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: AI Test Box */}
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-2xl p-5 shadow-sm space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-white/10">
                  <Sparkles size={16} className="text-cyan-600 dark:text-cyan-400" />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">Test a question</h4>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Enter a sample customer question to verify that Gemini grounds its answer strictly on your active store policies without sending anything to WhatsApp.
                </p>

                <div className="space-y-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Sample Customer Question</label>
                  <textarea
                    rows={3}
                    placeholder="e.g. Can I return a charger after opening the packaging?"
                    value={kbPreviewQuestion}
                    onChange={e => setKbPreviewQuestion(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-xs text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-cyan-500 resize-none font-sans"
                  />
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    <span className="text-slate-500 dark:text-slate-400">Try:</span>
                    {[
                      "Can I return opened items?",
                      "Do you have screen warranty?",
                      "What payment methods do you accept?",
                      "What are your Sunday hours?"
                    ].map(sample => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => setKbPreviewQuestion(sample)}
                        className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>

                <Button
                  onClick={handlePreviewKbAnswer}
                  disabled={loadingKbPreview || !kbPreviewQuestion.trim()}
                  className="w-full bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs py-2.5 rounded-xl shadow-sm flex items-center justify-center gap-2"
                >
                  {loadingKbPreview ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  Run AI Preview Test
                </Button>

                {kbPreviewResult && (
                  <div className="bg-slate-50 dark:bg-slate-950 border border-cyan-300 dark:border-cyan-500/30 rounded-xl p-4 space-y-3 animate-in fade-in">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-cyan-700 dark:text-cyan-400 font-bold flex items-center gap-1.5">
                        <CheckCircle2 size={13} /> Grounded Preview Answer
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">
                        Matched: {kbPreviewResult.grounded_count} Policy Docs
                      </span>
                    </div>

                    <div className="bg-white dark:bg-black/40 border border-slate-200 dark:border-white/5 rounded-lg p-3 text-xs text-slate-800 dark:text-slate-200 font-sans leading-relaxed whitespace-pre-wrap">
                      <FormattedWhatsAppText text={kbPreviewResult.ai_preview_answer} isDark={false} />
                    </div>

                    <p className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 italic">
                      <ShieldCheck size={12} aria-hidden="true" />
                      <span>Simulated preview only. No message was sent to WhatsApp.</span>
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB: AUTOMATED FOLLOW-UP ENGINE ───────────────────────────────── */}
      {activeTab === "follow_ups" && (
        <div className="space-y-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 shadow-sm flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                <UserCheck size={20} className="text-emerald-600 dark:text-emerald-400" /> Follow-ups
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Follow-ups respect quiet hours and stop when a customer replies, buys, reserves, or opts out.
              </p>
            </div>

            <Button
              onClick={handleTriggerFollowUpWorker}
              disabled={triggeringWorker}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl px-4 flex items-center gap-2 shadow-sm"
            >
              {triggeringWorker ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              Process follow-ups
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <KpiCard title="Scheduled" tone="warning" value={followUpMetrics.scheduled_count} hint="Queued for delivery" />
            <KpiCard title="Dispatched" tone="success" value={followUpMetrics.sent_count} hint="Sent to WhatsApp" />
            <KpiCard title="Cancelled" tone="neutral" value={followUpMetrics.cancelled_count} hint="Customer replied or ordered" />
            <KpiCard title="Opt-outs" tone="info" value={followUpMetrics.opt_outs_count} hint="Muted numbers (STOP)" />
          </div>

          <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-2xl p-6 shadow-sm space-y-4">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <SlidersHorizontal size={16} className="text-emerald-600 dark:text-emerald-400" /> Active Follow-Up Automation Triggers
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {followUpRules.map(rule => (
                <div
                  key={rule.id}
                  className="bg-slate-50/70 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-4 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-900 dark:text-white font-bold text-xs">{rule.name}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${rule.is_enabled ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30" : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30"}`}>
                        {rule.is_enabled ? "ENABLED" : "DISABLED"}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                      <div className="flex items-center gap-1.5"><Clock size={12} aria-hidden="true" /> Delay: <strong className="text-slate-900 dark:text-white">{rule.delay_hours} Hours</strong> after silence</div>
                      <div className="flex items-center gap-1.5"><RotateCcw size={12} aria-hidden="true" /> Max Follow-Ups: <strong className="text-slate-900 dark:text-white">{rule.max_follow_ups} Messages</strong></div>
                      <div className="flex items-center gap-1.5"><Moon size={12} aria-hidden="true" /> Quiet Hours: <strong className="text-slate-900 dark:text-white">{rule.quiet_hours_start} → {rule.quiet_hours_end}</strong></div>
                    </div>

                    <div className="bg-white dark:bg-black/40 border border-slate-200 dark:border-white/5 rounded-lg p-2.5 text-[11px] text-slate-700 dark:text-slate-300 font-sans line-clamp-3">
                      {rule.template_body}
                    </div>
                  </div>

                  <Button
                    onClick={() => {
                      setEditingFollowUpRule(rule);
                      setFollowUpForm({
                        delay_hours: rule.delay_hours,
                        max_follow_ups: rule.max_follow_ups,
                        quiet_hours_start: rule.quiet_hours_start,
                        quiet_hours_end: rule.quiet_hours_end,
                        template_body: rule.template_body,
                        is_enabled: rule.is_enabled
                      });
                      setShowFollowUpRuleModal(true);
                    }}
                    className="w-full bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-white/10 dark:hover:bg-white/20 dark:text-white font-bold text-xs py-2 rounded-xl flex items-center justify-center gap-1.5"
                  >
                    <Edit3 size={13} /> Configure Rule
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── TAB: AUTOMATION RULES ────────────────────────────────────────── */}
      {activeTab === "automation" && (
        <div className="space-y-4 animate-in fade-in duration-150">
          <div className="sticky top-0 z-20 space-y-3 rounded-xl bg-white p-3 shadow-sm dark:bg-slate-900">
          <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-lg p-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                <SlidersHorizontal size={20} className="text-emerald-600 dark:text-emerald-400" /> Automation rules
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {visibleRules.filter((rule) => rule.is_enabled).length} enabled of {visibleRules.length}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
            <details className="relative">
              <summary className="cursor-pointer rounded-lg border border-token-border-subtle px-3 py-2 text-sm font-medium">Category actions</summary>
              <div className="absolute right-0 top-full z-20 mt-2 flex w-max max-w-[75vw] flex-col gap-2 rounded-xl border border-token-border-subtle bg-white p-2 shadow-lg dark:bg-slate-900">
                {[true, false].map((enabled) => {
                  const affected = visibleRules.filter((rule) => Boolean(rule.is_enabled) !== enabled).length;
                  if (!affected) return null;
                  const label = `${enabled ? "Enable" : "Mute"} ${rulesCategoryFilter === "all" && affected === visibleRules.length ? "all " : ""}${affected} ${rulesCategoryFilter === "all" ? "" : rulesCategoryFilter + " "}rules`;
                  return (
                    <Button key={String(enabled)} size="sm" variant="secondary" disabled={loadingRules || !affected}
                      onClick={() => {
                        if (window.confirm(`${label}?`)) void handleBulkToggleRules(rulesCategoryFilter, enabled);
                      }}>{label}</Button>
                  );
                })}
              </div>
            </details>
            <Button size="sm" variant="secondary" onClick={fetchAutomationRules}
              disabled={loadingRules} aria-label="Refresh rules">
              <RefreshCw size={14} className={loadingRules ? "animate-spin" : ""} /> Refresh rules
            </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input aria-label="Search rules" placeholder="Search rules…" value={ruleSearch}
              onChange={(event) => setRuleSearch(event.target.value)}
              className="min-w-0 rounded-lg border border-token-border-subtle bg-surface-ground px-3 py-2 text-sm" />
            <Select aria-label="Rule category" fullWidth={false} value={rulesCategoryFilter} onChange={(event) => setRulesCategoryFilter(event.target.value)}>
              <option value="all">All Rules</option>
              <option value="sales">Sales &amp; POS</option>
              <option value="repairs">Repairs</option>
              <option value="warranty">Warranty</option>
              <option value="payments">Payments</option>
              <option value="security">Security &amp; Alerts</option>
              <option value="customer">Customers</option>
              <option value="inventory">Inventory</option>
              <option value="chatbot">Chatbot &amp; Away</option>
            </Select>
            <Select aria-label="Rule status" fullWidth={false} value={ruleStatus} onChange={(event) => setRuleStatus(event.target.value)}>
              <option value="all">All states</option>
              <option value="enabled">Enabled</option>
              <option value="muted">Muted</option>
            </Select>
            <span className="text-xs text-token-text-secondary">{matchingRules.length} matching · Bulk actions apply to the selected category</span>
            <div className="flex items-center gap-1 sm:ml-auto" aria-label="Rule display">
              {["list", "cards"].map((mode) => (
                <Button key={mode} size="sm" variant={ruleView === mode ? undefined : "secondary"}
                  aria-pressed={ruleView === mode} onClick={() => setRuleView(mode)}>{mode === "list" ? "List" : "Cards"}</Button>
              ))}
            </div>
          </div>
          </div>

          {matchingRules.length === 0 && <p role="status" className="rounded-xl border border-token-border-subtle p-4 text-sm text-token-text-secondary">{loadingRules ? "Loading rules…" : "No matching rules"}</p>}
          <div className={ruleView === "cards"
            ? "grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
            : "divide-y divide-slate-200 overflow-hidden rounded-xl border border-token-border-subtle bg-white dark:divide-white/10 dark:bg-slate-900"}>
            {ruleView === "list" && matchingRules.length > 0 && (
              <div className={`hidden gap-3 bg-slate-100 px-3 py-2 text-xs font-semibold text-token-text-secondary dark:bg-white/5 xl:grid ${ruleColumns}`}>
                <span>Rule</span><span>Trigger</span><span>Template</span><span>Enabled</span><span>Details</span>
              </div>
            )}
            {matchingRules.map(rule => {
                const template = templates.find((item) => item.event_type === rule.event_type);
                const trigger = ruleTriggers[rule.event_type];
                const isToggling = togglingRuleKey === rule.event_type;
                return (
                  <div
                    key={rule.id || rule.event_type}
                    className={ruleView === "cards" ? "rounded-xl border border-token-border-subtle bg-white p-4 shadow-sm dark:bg-slate-900" : "px-3 py-2"}
                  >
                    <div className={ruleView === "cards" ? "space-y-2.5" : `grid items-center gap-3 ${ruleColumns}`}>
                      <div className={ruleView === "cards" ? "flex items-start justify-between gap-2" : "contents"}>
                        <div className="min-w-0 space-y-1">
                          <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400">
                            {rule.category}
                          </span>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">{rule.name}</h4>
                        </div>
                      <button
                        type="button"
                        role="switch" aria-checked={Boolean(rule.is_enabled)} aria-label={rule.name}
                        disabled={isToggling || loadingRules}
                        onClick={() => handleToggleRule(rule.event_type, !rule.is_enabled)}
                        className={`relative ${ruleView === "list" ? "xl:order-4" : ""} inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          rule.is_enabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                            rule.is_enabled ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                      </div>

                      <p className="text-xs leading-relaxed text-token-text-secondary">{trigger || rule.description || "Automatic message"}</p>
                      {template ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <button type="button" className="text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300" onClick={() => {
                            if (handleSelectTemplate(template)) setActiveTab("templates");
                          }}>View template</button>
                          {!template.is_active && <span className="rounded-md bg-amber-100 px-2 py-1 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">Template disabled</span>}
                        </div>
                      ) : (
                        <span className="text-xs text-token-text-secondary">
                          {["away_message", "bot_auto_reply"].includes(rule.event_type) ? "Built-in reply" : "No template listed"}
                        </span>
                      )}
                      <Button size="sm" variant="secondary" className={ruleView === "list" ? "justify-self-start xl:order-5" : ""}
                        onClick={() => openRuleDetails(rule, template)}>Details</Button>
                    </div>


                  </div>
                );
              })}
          </div>
          <Drawer anchor="right" open={Boolean(ruleDetails)} onClose={() => {
            ruleActivityRequest.current?.abort();
            setRuleDetails(null);
          }} PaperProps={{ className: "w-full max-w-md !bg-white !text-slate-900 dark:!bg-slate-900 dark:!text-white", "aria-label": "Rule details" }}>
            {ruleDetails && (
              <div className="space-y-4 p-5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg font-semibold">{ruleDetails.rule.name}</h3>
                  <Button size="sm" variant="secondary" aria-label="Close rule details" onClick={() => {
                    ruleActivityRequest.current?.abort();
                    setRuleDetails(null);
                  }}><X size={16} /></Button>
                </div>
                <p className="text-sm text-token-text-secondary">{ruleDetails.rule.description}</p>
                <p className="text-xs text-token-text-secondary">Event ID · <code>{ruleDetails.rule.event_type}</code></p>
                <section className="space-y-2 rounded-xl border border-token-border-subtle p-3">
                  <h4 className="font-semibold">Latest recorded delivery</h4>
                  {ruleDetails.latest ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <MsgStatusBadge status={ruleDetails.latest.status} />
                      <span>{formatDateTime(ruleDetails.latest.created_at)}</span>
                    </div>
                  ) : <p role="status" className="text-sm text-token-text-secondary">{{
                    loading: "Checking delivery history…",
                    error: "Could not load delivery history.",
                    ready: "No recorded activity.",
                  }[ruleDetails.state]}</p>}
                  <Button size="sm" variant="secondary" onClick={() => {
                    setLogStatusFilter("ALL"); setLogToday(false); setLogCategoryFilter("all"); setLogSearch("");
                    setLogRuleEvent(ruleDetails.rule.event_type);
                    ruleActivityRequest.current?.abort();
                    setRuleDetails(null);
                    setActiveTab("logs");
                  }}>View in Outbox</Button>
                </section>
                {ruleDetails.template && <details className="rounded-xl border border-token-border-subtle p-3">
                  <summary className="cursor-pointer font-medium">Preview with sample data</summary>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm">{ruleDetails.template.template_body
                    ?.replace(/{{customer_name}}/g, "Sample Customer").replace(/{{store_name}}/g, "E Store")}</p>
                </details>}
              </div>
            )}
          </Drawer>
        </div>
      )}

      {/* ── TAB: BOT BUILDER & AWAY RULES ─────────────────────────────────── */}
      {activeTab === "bot_builder" && (
        <div className="space-y-4 animate-in fade-in duration-150">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Away Auto-Responder */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Moon size={18} className="text-indigo-600 dark:text-indigo-400" /> Away message
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Automatically reply when customers message outside store working hours.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {awaySettings.enabled ? "ACTIVE" : "OFF"}
                  </span>
                  <button
                    type="button" role="switch" aria-label="Away reply" aria-checked={Boolean(awaySettings.enabled)}
                    onClick={() => setAwaySettings(prev => ({ ...prev, enabled: !prev.enabled }))}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                      awaySettings.enabled ? "bg-indigo-600" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                        awaySettings.enabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Sun size={14} className="text-amber-500" /> Opens at
                  </label>
                  <input
                    type="time" aria-label="Opens at"
                    value={awaySettings.start_time || "09:00"}
                    onChange={e => setAwaySettings(prev => ({ ...prev, start_time: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Moon size={14} className="text-indigo-600 dark:text-indigo-400" /> Closes at
                  </label>
                  <input
                    type="time" aria-label="Closes at"
                    value={awaySettings.end_time || "20:00"}
                    onChange={e => setAwaySettings(prev => ({ ...prev, end_time: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Calendar size={14} className="text-cyan-600 dark:text-cyan-400" /> Business days
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 0, label: "Mon" },
                    { id: 1, label: "Tue" },
                    { id: 2, label: "Wed" },
                    { id: 3, label: "Thu" },
                    { id: 4, label: "Fri" },
                    { id: 5, label: "Sat" },
                    { id: 6, label: "Sun" },
                  ].map(day => {
                    const daysArr = (awaySettings.active_days || "0,1,2,3,4,5,6").split(",").map(Number);
                    const isSelected = daysArr.includes(day.id);
                    return (
                      <button
                        key={day.id}
                        type="button" aria-pressed={isSelected}
                        onClick={() => {
                          const nextDays = isSelected
                            ? daysArr.filter(d => d !== day.id)
                            : [...daysArr, day.id].sort();
                          setAwaySettings(prev => ({ ...prev, active_days: nextDays.join(",") }));
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                          isSelected
                            ? "bg-indigo-600 text-white shadow-xs"
                            : "bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-white/5 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Away reply</label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">Supports *bold*, _italic_, placeholders</span>
                </div>
                <textarea
                  rows={6} aria-label="Away reply text"
                  value={awaySettings.text}
                  onChange={e => setAwaySettings(prev => ({ ...prev, text: e.target.value }))}
                  placeholder="Enter message to send when customer writes outside business hours..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-xs text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-indigo-500 font-sans leading-relaxed resize-y"
                />
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  onClick={handleSaveAwaySettings}
                  disabled={savingAwaySettings}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs px-5 py-2 rounded-xl flex items-center gap-1.5 shadow-sm"
                >
                  {savingAwaySettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Save away settings
                </Button>
              </div>
            </div>

            {/* Sandbox Simulator */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm flex flex-col justify-between">
              <div className="space-y-4">
                <div className="space-y-1 pb-3 border-b border-slate-200 dark:border-white/10">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sparkles size={18} className="text-amber-500" /> Bot simulator
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Preview replies locally before using them with customers.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Customer message</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label="Customer message" value={simulatedBotInput}
                      onChange={e => { setSimulatedBotInput(e.target.value); setSimulatedBotReply(null); }}
                      onKeyDown={e => e.key === "Enter" && handleSimulateBot()}
                      placeholder="e.g. 'store hours', 'repairs', 'bank', '1'"
                      className="min-w-0 flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-amber-500"
                    />
                    <Button
                      onClick={handleSimulateBot}
                      disabled={simulatingBot || !simulatedBotInput.trim()}
                      className="bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs px-4 py-2.5 rounded-xl flex items-center gap-1.5 shrink-0 shadow-sm"
                    >
                      {simulatingBot ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                      Test
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {[["Latest bill", "1"], ["Repair status", "2"], ["Warranty", "3"], ["Store info", "4"]].map(([label, query]) => (
                    <Button key={query} size="sm" variant="secondary" disabled={simulatingBot} onClick={() => {
                      setSimulatedBotInput(query);
                      setSimulatedBotReply(null);
                    }}>{label}</Button>
                  ))}
                </div>

                <div aria-live="polite" aria-busy={simulatingBot} className="space-y-2">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Simulated Bot Reply</span>
                  {simulatingBot ? <p className="text-sm text-token-text-secondary">Checking reply…</p> : simulatedBotReply ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1">
                          <CheckCircle2 size={12} /> Matched Rule: {simulatedBotReply.rule}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/5 px-2 py-0.5 rounded text-[10px] uppercase">
                          {simulatedBotReply.matchType}
                        </span>
                      </div>
                      <div className="bg-slate-100 dark:bg-[#0b141a] p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-500/30 shadow-xs max-w-full">
                        <div className="bg-emerald-100 text-emerald-950 dark:bg-[#005c4b] dark:text-white p-3.5 rounded-2xl rounded-tr-sm text-xs space-y-1">
                          <FormattedWhatsAppText text={simulatedBotReply.text} isDark={false} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-slate-50 dark:bg-slate-950/60 border border-dashed border-slate-200 dark:border-white/10 rounded-2xl p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
                      <Bot size={24} className="mx-auto text-slate-500 dark:text-slate-400" />
                      <p>Choose a sample or type a message, then select Test.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 2: SMART MESSENGER ─────────────────────────────────────────── */}
      {activeTab === "messenger" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start animate-in fade-in duration-150">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm">
            <div>
              <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                <Send size={18} className="text-emerald-600 dark:text-emerald-400" /> Compose message
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Choose a recipient, write a message, and review it before sending.
              </p>
            </div>

            <form onSubmit={handleSendDirect} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Search Customer (Optional):
                </label>
                <CustomerSelect
                  size="md"
                  className="w-full"
                  value={selectedCustomerId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setSelectedCustomerId(cid);
                    if (!cid) return;
                    const c = customers.find((cust) => String(cust.id) === String(cid));
                    if (c) {
                      setDirectPhone(c.phone || c.whatsapp_number || "");
                      setNumberStatus(null);
                    }
                  }}
                  customers={customers}
                  placeholder="-- Select / Search Customer (Optional) --"
                  searchPlaceholder="Search customer by name or phone..."
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Recipient Phone Number:
                </label>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    aria-label="Recipient phone number"
                    placeholder="e.g. 0764158980 or 94764158980"
                    value={directPhone}
                    onChange={e => { setDirectPhone(e.target.value); setNumberStatus(null); }}
                    className="flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:border-emerald-500 focus:outline-none font-mono"
                    required
                  />
                  <button
                    type="button"
                    onClick={handleCheckNumber}
                    disabled={!directPhone.trim() || checkingNumber || status !== "CONNECTED"}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 disabled:opacity-40 transition font-bold"
                  >
                    {checkingNumber ? <Loader2 size={13} className="animate-spin" /> : <PhoneCall size={13} />}
                    Verify number
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Message Content:</label>
                <textarea
                  aria-label="Message"
                  rows={6}
                  placeholder="Type your WhatsApp message..."
                  value={directMessage}
                  onChange={e => setDirectMessage(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:border-emerald-500 focus:outline-none leading-relaxed font-sans"
                  required
                />
              </div>

              {status !== "CONNECTED" && <p role="status" className="text-sm text-token-text-secondary">Connect WhatsApp in Diagnostics to send this message.</p>}
              <Button
                type="submit"
                disabled={sendingDirect || status !== "CONNECTED"}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 flex items-center justify-center gap-2 rounded-xl transition shadow-sm cursor-pointer"
              >
                {sendingDirect
                  ? <><Loader2 size={16} className="animate-spin" /> Sending…</>
                  : <><Send size={16} /> Send message</>}
              </Button>
            </form>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-white/10 rounded-2xl p-5 shadow-sm">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                <Sparkles size={14} className="text-emerald-600 dark:text-emerald-400" /> Message preview
              </p>
              <div className="bg-slate-100 dark:bg-[#0b141a] rounded-2xl p-4 border border-slate-200 dark:border-[#1f2c34] min-h-[180px] flex justify-end">
                <div className="bg-emerald-100 text-slate-900 dark:bg-[#005c4b] dark:text-slate-100 p-3.5 rounded-xl max-w-sm shadow-xs text-xs whitespace-pre-wrap font-sans relative leading-relaxed">
                  {directMessage ? formatWhatsappPreview(directMessage) : <span className="text-slate-500 dark:text-slate-400 italic">Preview will appear here as you type...</span>}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB: TEMPLATES & VARIABLES ────────────────────────────────────── */}
      {activeTab === "templates" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start xl:items-stretch [@media(min-width:1280px)_and_(min-height:850px)]:h-[clamp(34rem,calc(100dvh-15rem),52rem)] animate-in fade-in duration-150">
          <div className={`${mobileTemplateOpen ? "hidden lg:flex" : "flex"} lg:col-span-3 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 min-h-0 min-w-0 rounded-xl p-4 sm:p-5 flex-col space-y-4 shadow-sm`}>
            <div className="space-y-3.5 pb-4 ">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-xs">
                    <SlidersHorizontal size={17} />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Templates</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">{matchingTemplates.length} of {templates.length} templates</p>
                  </div>
                </div>
              </div>

              <div className="relative pt-1">
                <Search size={14} className="absolute left-3.5 top-3.5 text-slate-500 dark:text-slate-400" />
                <input
                  type="search"
                  aria-label="Search templates"
                  placeholder="Search templates…"
                  value={templateSearch}
                  onChange={e => setTemplateSearch(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-white/10 rounded-xl h-10 pl-9 pr-3.5 text-sm text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <Select className="h-10" aria-label="Template category" value={templateCategory} onChange={(event) => setTemplateCategory(event.target.value)}>
              <option value="all">All categories</option>
              {templateCategories.map((category) => <option key={category} value={category}>{category}</option>)}
            </Select>
            <div ref={templateListRef} className="min-h-0 flex-1 space-y-2 max-h-[580px] overflow-y-auto pr-2 wa-custom-scroll [@media(min-width:1280px)_and_(min-height:850px)]:max-h-none">
              {matchingTemplates.length === 0 && (
                <p role="status" className="px-2 py-3 text-sm text-token-text-secondary">
                  {templates.length ? "No matching templates" : "No templates available"}
                </p>
              )}
              {matchingTemplates.map(tmpl => (
                  <button
                    key={tmpl.event_type}
                    ref={selectedEventType === tmpl.event_type ? selectedTemplateRowRef : null}
                    type="button" aria-pressed={selectedEventType === tmpl.event_type}
                    onClick={() => handleSelectTemplate(tmpl)}
                    className={`w-full text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
                      selectedEventType === tmpl.event_type
                        ? "bg-indigo-50 dark:bg-indigo-950 border-indigo-500 text-slate-900 dark:text-white shadow-sm"
                        : "bg-slate-50 dark:bg-slate-950/40 border-slate-200 dark:border-white/5 text-slate-700 dark:text-slate-300 hover:bg-slate-100"
                    }`}
                  >
                    <p className="break-words text-sm font-semibold leading-snug">{tmpl.name}</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-[9px] px-2 py-0.5 rounded shrink-0 bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300 uppercase font-mono">{tmpl.category || "General"}</span>
                      <span className={`text-xs ${tmpl.is_active ? "text-emerald-700 dark:text-emerald-300" : "text-token-text-secondary"}`}>{tmpl.is_active ? "Active" : "Inactive"}</span>
                    </div>
                  </button>
                ))}
            </div>
          </div>

          <div className={`${mobileTemplateOpen ? "" : "hidden lg:block"} min-h-0 min-w-0 lg:col-span-9`}>
            <Button size="sm" variant="secondary" className="mb-3 lg:hidden" onClick={() => setMobileTemplateOpen(false)}>Back to templates</Button>
            <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm xl:flex xl:h-full xl:min-h-0 xl:flex-col">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-white/10 pb-4">
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white">{currentTemplate.name || "Template Editor"}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{currentTemplate.description}</p>
                  <p role="status" className="mt-1 text-xs text-token-text-secondary">{templateDirty ? "Unsaved changes" : feedback || (currentTemplate.event_type ? "Saved" : "")}</p>
                  {templateDiffersFromDefault && (
                    <button type="button" className="mt-1 text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-300"
                      onClick={() => setShowDefaultTemplate(true)}>Compare with default</button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
              {currentTemplate.event_type && (
                <details className="relative text-sm text-token-text-secondary">
                  <summary className="cursor-pointer rounded-lg border border-token-border-subtle px-3 py-2">Template actions</summary>
                  <div className="absolute right-0 top-full z-30 mt-2 grid w-max max-w-[75vw] gap-2 rounded-xl border border-token-border-subtle bg-white p-2 shadow-lg dark:bg-slate-900">
                    <Button size="sm" variant="secondary" disabled={savingTemplate || currentTemplate.default_body == null} onClick={() => setShowDefaultTemplate(true)}>Restore default</Button>
                    {currentTemplate.default_body == null && <p className="max-w-52 text-xs">System default unavailable from the server.</p>}
                    {automationRules.some((rule) => rule.event_type === selectedEventType) &&
                      <Button size="sm" variant="secondary" onClick={() => {
                        setRuleSearch(selectedEventType); setRuleStatus("all"); setRulesCategoryFilter("all"); setActiveTab("automation");
                      }}>View related rule</Button>}
                  </div>
                </details>
              )}
                <Button
                  onClick={handleSaveTemplate}
                  disabled={savingTemplate || !templateDirty || !editedBody.trim() || unknownVariables.length > 0}
                  size="sm"
                  variant={templateDirty && editedBody.trim() && !unknownVariables.length ? undefined : "secondary"}
                >
                  {savingTemplate ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Save template
                </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 xl:hidden">
                {["edit", "preview"].map((mode) => (
                  <Button key={mode} size="sm" className="xl:hidden" variant={templateMode === mode ? undefined : "secondary"}
                    aria-pressed={templateMode === mode} onClick={() => setTemplateMode(mode)}>{mode === "edit" ? "Edit" : "Preview"}</Button>
                ))}
              </div>
              <div className="grid items-start gap-4 xl:min-h-0 xl:flex-1 xl:items-stretch xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
                <div className={`${templateMode === "edit" ? "flex flex-col" : "hidden xl:flex xl:flex-col"} min-h-0 min-w-0 space-y-3 rounded-xl border border-token-border-subtle bg-slate-50 p-4 dark:bg-slate-950`}>
                  <div className="flex min-h-9 items-center">
                    <h4 className="text-sm font-semibold">Message editor</h4>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => handleFormatWrap("*")}>Bold</Button>
                  <Button size="sm" variant="secondary" onClick={() => handleFormatWrap("_")}>Italic</Button>
                {supportedVariables.length > 0 && (
                  <Select aria-label="Insert variable" fullWidth={false} value="" onChange={(event) => handleInsertVariable(event.target.value)}>
                    <option value="" disabled>Insert variable</option>
                    {[...new Set(supportedVariables.map(variableGroup))].map((group) => (
                      <optgroup key={group} label={group}>
                        {supportedVariables.filter((name) => variableGroup(name) === group).map((name) =>
                          <option key={name} value={name}>{name}</option>)}
                      </optgroup>
                    ))}
                  </Select>
                )}
                </div>
                <textarea
                ref={templateTextareaRef}
                rows={10}
                value={editedBody}
                onChange={e => setEditedBody(e.target.value)}
                className={`min-h-48 max-h-96 min-w-0 w-full resize-y [@media(min-width:1280px)_and_(min-height:850px)]:min-h-0 [@media(min-width:1280px)_and_(min-height:850px)]:max-h-none [@media(min-width:1280px)_and_(min-height:850px)]:flex-1 [@media(min-width:1280px)_and_(min-height:850px)]:resize-none [field-sizing:content] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-2xl p-4 text-sm text-slate-900 dark:text-slate-100 font-mono leading-relaxed focus:border-emerald-500 focus:outline-none`}
                placeholder="Type template text..."
                aria-label="Template message"
              />
              {unknownVariables.length > 0 && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Unknown variables: {unknownVariables.join(", ")}</p>}
                </div>
                <div className={`${templateMode === "preview" ? "flex flex-col" : "hidden xl:flex xl:flex-col"} min-h-0 min-w-0 break-words space-y-3 rounded-xl border border-token-border-subtle bg-slate-50 p-4 dark:bg-slate-950`}>
                  <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-semibold">Message preview</h4>
                    <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200">Sample data</span>
                    </div>
                    {templatePreviewIsLong && (
                      <Button size="sm" variant="secondary" onClick={() => setExpandedTemplatePreview(selectedEventType)}>
                        Open full preview
                      </Button>
                    )}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto">
                  <div className="max-w-md rounded-xl rounded-tr-sm border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/50">
                    {renderFormattedBubble(templatePreviewExcerpt) || <p className="text-sm">No message text.</p>}
                    {templatePreviewIsLong && <p aria-hidden="true" className="mt-1 text-sm text-token-text-secondary">…</p>}
                  </div>
                  {missingSamples.length > 0 && <p className="text-xs text-token-text-secondary">No sample values: {missingSamples.join(", ")}</p>}
                  </div>
                </div>
              </div>


            </div>
          </div>
          <Drawer anchor="right" open={showFullTemplatePreview} onClose={() => setExpandedTemplatePreview(null)}
            PaperProps={{ className: "w-full max-w-lg !bg-white !text-slate-900 dark:!bg-slate-900 dark:!text-white", "aria-label": "Full message preview" }}>
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-token-border-subtle bg-white p-4 dark:bg-slate-900">
              <div>
                <h3 className="text-base font-semibold">Full message preview</h3>
                <p className="text-xs text-token-text-secondary">{currentTemplate.name} · Sample data</p>
              </div>
              <Button size="sm" variant="secondary" aria-label="Close full preview" onClick={() => setExpandedTemplatePreview(null)}><X size={16} /></Button>
            </div>
            <div className="min-w-0 p-4">
              <div className="max-w-md break-words rounded-xl rounded-tr-sm border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/50">
                {renderFormattedBubble(editedBody) || <p className="text-sm">No message text.</p>}
              </div>
            </div>
          </Drawer>
          <Drawer anchor="right" open={showDefaultTemplate} onClose={() => { if (!savingTemplate) setShowDefaultTemplate(false); }}
            PaperProps={{ className: "w-full max-w-2xl !bg-white !text-slate-900 dark:!bg-slate-900 dark:!text-white", "aria-label": "Compare default template" }}>
            <div className="space-y-4 p-5">
              <h3 className="text-lg font-semibold">Restore default template</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {[["Current draft", editedBody], ["System default", currentTemplate.default_body]].map(([label, body]) => (
                  <section key={label} className="min-w-0 space-y-2 rounded-xl border border-token-border-subtle p-3">
                    <h4 className="text-sm font-semibold">{label}</h4>
                    <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words text-xs">{body}</pre>
                  </section>
                ))}
              </div>
              <p role="status" className="text-sm text-token-text-secondary">{feedback}</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" disabled={savingTemplate} onClick={() => setShowDefaultTemplate(false)}>Cancel</Button>
                <Button disabled={savingTemplate || currentTemplate.default_body == null} onClick={handleResetTemplate}>Restore default</Button>
              </div>
            </div>
          </Drawer>
        </div>
      )}

      {/* ── TAB: AUDIT TRAIL & LOGS ────────────────────────────────────────── */}
      {activeTab === "logs" && (
        <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm animate-in fade-in duration-150">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                <Clock size={18} className="text-emerald-600 dark:text-emerald-400" /> Outbox
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Select a message to see its delivery details.</p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full sm:w-64">
                <Search size={14} className="absolute left-3 top-3 text-slate-500 dark:text-slate-400" />
                <input
                  type="text"
                  aria-label="Search messages"
                  placeholder="Search messages…"
                  value={logSearch}
                  onChange={e => setLogSearch(e.target.value)}
                  className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl h-10 w-full pl-8 pr-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <Select aria-label="Delivery status" className="h-10" fullWidth={false} value={logStatusFilter} onChange={(event) => setLogStatusFilter(event.target.value)}>
                <option value="ALL">All statuses</option>
                <option value="QUEUED">Queued</option>
                <option value="SENT">Sent</option>
                <option value="DELIVERED">Delivered</option>
                <option value="READ">Read</option>
                <option value="FAILED">Failed</option>
              </Select>
              <Select aria-label="Message date" className="h-10" fullWidth={false} value={logToday ? "today" : "all"} onChange={(event) => setLogToday(event.target.value === "today")}>
                <option value="all">All dates</option>
                <option value="today">Today (UTC)</option>
              </Select>
              <button
                onClick={fetchLogs}
                aria-label="Refresh Outbox"
                className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:bg-slate-200"
              >
                <RefreshCw size={14} className={loadingLogs ? "animate-spin" : ""} />
              </button>
            </div>
          </div>

          {logRuleEvent && <Button size="sm" variant="secondary" onClick={() => setLogRuleEvent("")}>Clear rule filter · {logRuleEvent}</Button>}
          <div tabIndex={0} role="region" aria-label="Delivery history table" className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-white/10 dark:bg-slate-950/40">
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="bg-slate-100 dark:bg-black/40 text-slate-600 dark:text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-white/10">
                <tr>
                  <th className="px-3 py-2.5">Time</th>
                  <th className="px-3 py-2.5">Recipient</th>
                  <th className="px-3 py-2.5">Event</th>
                  <th className="px-3 py-2.5">Message</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                {logs.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-8 text-center text-token-text-secondary">
                    {loadingLogs ? "Loading messages…" : "No messages match these filters."}
                  </td></tr>
                )}
                {logs.map((log, index) => {
                  const created = new Date(log.created_at);
                  const date = created.toDateString();
                  const yesterday = new Date();
                  yesterday.setDate(yesterday.getDate() - 1);
                  const dayLabel = date === new Date().toDateString() ? "Today"
                    : date === yesterday.toDateString() ? "Yesterday" : created.toLocaleDateString();
                  const error = log.error_detail?.trim();
                  const offline = /^\[OFFLINE\]/i.test(error ?? "");
                  const preview = log.invoice_no ? `Invoice #${log.invoice_no}`
                    : (log.message_body ?? "").replace(/[_─━]{3,}|[*~`]/g, " ").replace(/\s+/g, " ").trim();
                  return <React.Fragment key={log.id}>
                    {(index === 0 || new Date(logs[index - 1].created_at).toDateString() !== date) && (
                      <tr className="bg-slate-100/70 dark:bg-white/5">
                        <th colSpan={6} className="px-3 py-2 text-xs font-semibold text-token-text-secondary">{dayLabel}</th>
                      </tr>
                    )}

                  <tr
                    onClick={() => handleOpenTrace(log.id)}
                    className="hover:bg-slate-100/80 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {created.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-slate-900 dark:text-white">{log.customer_name || `+${log.phone_number}`}</p>
                      {log.customer_name && <p className="text-[11px] text-token-text-secondary">+{log.phone_number}</p>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-bold text-slate-800 dark:text-slate-200">
                      {log.template_name || log.event_type}
                    </td>
                    <td className="px-3 py-2.5 max-w-xs truncate font-sans text-xs">
                      {preview || "—"}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <MsgStatusBadge status={log.status} />
                      {log.status === "FAILED" && (
                        <p title={error} className="mt-1 max-w-52 whitespace-normal break-words text-xs text-token-text-secondary">
                          {offline ? "Service was offline" : error || "Failure reason unavailable"}
                        </p>
                      )}
                      {log.retry_count > 0 && <p className="mt-1 text-xs text-token-text-secondary">{log.retry_count} retries</p>}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                      <button
                        onClick={() => handleOpenTrace(log.id)}
                        className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-200 dark:border-white/10 transition inline-flex items-center gap-1"
                      >
                        <Eye size={12} /> {log.status === "FAILED" && !offline ? "Review delivery" : "Details"}
                      </button>
                    </td>
                  </tr>
                  </React.Fragment>;
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB: DIAGNOSTICS & QR PAIRING ─────────────────────────────────── */}
      {activeTab === "diagnostics" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start animate-in fade-in duration-150">
          <div className="order-2 lg:col-span-7 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck size={18} className="text-emerald-600 dark:text-emerald-400" /> Delivery diagnostics
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Check the connection and message delivery setup.</p>
              </div>
              <Button
                onClick={handleRunDiagnostics}
                disabled={runningDiagnostics}
                size="sm"
              >
                {runningDiagnostics ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                {runningDiagnostics ? "Running checks…" : "Run diagnostics"}
              </Button>
            </div>

            {runningDiagnostics ? (
              <p role="status" className="flex items-center gap-2 rounded-lg border border-token-border-subtle p-3 text-sm">
                <Loader2 size={16} className="animate-spin" /> Running delivery checks…
              </p>
            ) : diagnosticError ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 p-3 dark:border-rose-800">
                <p role="alert" className="text-sm text-rose-800 dark:text-rose-200">{diagnosticError}</p>
                <Button size="sm" variant="secondary" onClick={handleRunDiagnostics}>Try again</Button>
              </div>
            ) : diagnosticResults ? (
              <div className="space-y-3">
                <p role="status" className="text-sm font-semibold">
                  {diagnosticResults.results.length > 0 && diagnosticResults.results.every((result) => result.status === "PASS")
                    ? "Delivery checks passed"
                    : `${diagnosticResults.results.filter((result) => result.status === "PASS").length} passed · ${diagnosticResults.results.filter((result) => result.status !== "PASS").length} need attention`}
                </p>
                <p className="text-xs text-token-text-secondary">Completed {diagnosticResults.completedAt?.toLocaleString()}</p>
                <div className="divide-y divide-slate-200 dark:divide-white/5 border border-slate-200 dark:border-white/10 rounded-xl bg-slate-50 dark:bg-slate-950/40">
                  {diagnosticResults.results.map((r, i) => (
                    <div key={i} className="p-3 flex items-start justify-between gap-3 text-xs">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white">{r.step}</span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{r.detail}</p>
                      </div>
                      <span className={`px-2 py-0.5 rounded font-extrabold text-[10px] uppercase ${
                        r.status === "PASS"
                          ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-400 border border-emerald-200"
                          : ["WARN", "WARNING"].includes(r.status)
                          ? "bg-amber-50 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
                          : "bg-rose-50 text-rose-800 dark:bg-rose-500/20 dark:text-rose-400 border border-rose-200"
                      }`}>
                        {({ PASS: "Passed", FAIL: "Failed", WARN: "Warning", WARNING: "Warning" })[r.status] || r.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="bg-slate-50 dark:bg-slate-950/40 border border-dashed border-slate-200 dark:border-white/10 rounded-xl p-4 text-sm text-token-text-secondary space-y-1">
                <p className="font-bold text-slate-700 dark:text-slate-300">Not run yet</p>
                <p>Click "Run diagnostics" to verify connection readiness.</p>
              </div>
            )}
          </div>

          <div className="order-1 lg:col-span-5 bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-white/10 rounded-xl p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
              <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white flex items-center gap-2">
                <QrCode size={18} className="text-emerald-600 dark:text-emerald-400" /> Connection and pairing
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Link or manage the WhatsApp account used by E Store.</p>
            </div>
              {status === "CONNECTED" && (
                <details className="relative shrink-0">
                  <summary className="cursor-pointer rounded-lg border border-token-border-subtle px-3 py-2 text-sm font-medium">Manage device</summary>
                  <div className="absolute right-0 top-full z-20 mt-2 flex w-max max-w-[75vw] flex-col gap-2 rounded-xl border border-token-border-subtle bg-white p-2 shadow-lg dark:bg-slate-900">
                    <Button size="sm" variant="secondary" onClick={handleReconnect}>Reconnect</Button>
                    <Button size="sm" variant="secondary" onClick={handleUnlink}
                      className="!text-rose-700 dark:!text-rose-700 dark:text-rose-300">Unlink device</Button>
                  </div>
                </details>
              )}
            </div>

            {status === "CONNECTED" ? (
              <div className="space-y-3">
                <div className="flex items-start gap-3 rounded-xl border border-token-border-subtle bg-surface-ground p-3">
                  <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-300" />
                  <div className="min-w-0 space-y-1">
                    <h4 className="font-semibold text-slate-900 dark:text-white">Device linked</h4>
                    {(connectedUser?.pushname || connectedUser?.wid) && (
                      <p className="break-words text-sm text-token-text-secondary">
                        {connectedUser.pushname}{connectedUser.wid && ` · •••• ${String(connectedUser.wid).slice(-4)}`}
                      </p>
                    )}
                    {lastHealthCheck && <p className="text-xs text-token-text-secondary">Last checked {lastHealthCheck.toLocaleTimeString()}</p>}
                  </div>
                </div>

              </div>
            ) : status === "UNPAIRED" && qrCodeUrl ? (
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-4 space-y-4 text-center">
                <div className="bg-white p-2 rounded-2xl inline-block shadow-sm border border-slate-200">
                  <img
                    src={qrCodeUrl}
                    alt="WhatsApp QR Code"
                    className="w-52 h-52 mx-auto rounded-xl object-contain"
                  />
                </div>
                <div className="text-left bg-white dark:bg-black/40 p-3.5 rounded-xl border border-slate-200 dark:border-white/5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                  <p className="font-bold text-emerald-700 dark:text-emerald-400">How to Pair:</p>
                  <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-400 text-[11px]">
                    <li>Open WhatsApp on your mobile phone.</li>
                    <li>Tap <strong>Settings / Linked Devices</strong>.</li>
                    <li>Tap <strong>Link a Device</strong> and point your camera at this QR code.</li>
                  </ol>
                </div>
                <Button
                  onClick={handleReconnect}
                  variant="outline"
                  className="w-full border-slate-200 text-slate-700 dark:border-white/10 dark:text-slate-300 text-xs py-2 rounded-xl flex items-center justify-center gap-1.5"
                >
                  <RefreshCw size={13} /> Refresh QR Code
                </Button>
              </div>
            ) : status === "INITIALIZING" ? (
              <p role="status" className="flex items-center gap-2 rounded-2xl border border-slate-200 p-4 text-sm dark:border-white/10">
                <Loader2 size={16} className="animate-spin" /> Connecting to WhatsApp...
              </p>
            ) : status === "DISCONNECTED" || status === "UNPAIRED" ? (
              <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-6 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                  <AlertCircle size={24} />
                </div>
                <h4 className="text-base font-bold text-amber-800 dark:text-amber-300">{recoveryTitle}</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">{recoveryDetail}</p>
                <Button
                  onClick={handleReconnect}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-1.5 mx-auto shadow-sm"
                >
                  <QrCode size={14} /> {pairingRequired ? "Generate pairing QR" : "Retry connection"}
                </Button>
              </div>
            ) : (
              <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-2xl p-6 text-center text-xs space-y-3">
                <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
                  <XCircle size={20} />
                </div>
                <div>
                  <p className="font-bold text-sm text-rose-800 dark:text-rose-300">{recoveryTitle}</p>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">
                    {canStartDesktop ? recoveryDetail : "For local browser testing, restart E Store with start_browser_test.cmd, which starts WhatsApp alongside the backend."}
                  </p>
                </div>
                <Button
                  onClick={canStartDesktop ? startDesktopService : fetchOverview}
                  disabled={loadingOverview || recoveringService}
                  className="bg-rose-600 hover:bg-rose-500 text-white text-xs px-4 py-2 rounded-xl font-bold flex items-center justify-center gap-1.5 mx-auto"
                >
                  <RefreshCw size={13} /> {canStartDesktop ? "Start WhatsApp Service" : "Check service status"}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MODALS (TRACE, KB, BOT RULE, QUICK REPLY, FOLLOW UP) ─────────────── */}
      {inspectingTrace && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm grid place-items-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/15 rounded-3xl w-full max-w-xl p-6 text-slate-900 dark:text-slate-100 shadow-2xl space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Activity size={18} className="text-emerald-600 dark:text-emerald-400" /> Pipeline Trace
              </h3>
              <button onClick={() => setInspectingTrace(null)} className="text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-white">
                <X size={20} />
              </button>
            </div>
            <div className="space-y-2">
              {(inspectingTrace.trace || []).map((step, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/5">
                  <span className="font-bold">{step.step}</span>
                  <span className="text-slate-500">{step.status}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <Button onClick={() => setInspectingTrace(null)} className="bg-slate-200 text-slate-800 dark:bg-white/10 dark:text-white px-4 text-xs">
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {showQuickReplyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm grid place-items-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/15 rounded-3xl w-full max-w-lg p-6 text-slate-900 dark:text-slate-100 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Zap size={18} className="text-amber-500" /> Canned Reply
              </h3>
              <button onClick={() => setShowQuickReplyModal(false)} className="text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-white">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleSaveQuickReply} className="space-y-3">
              <input
                type="text"
                required
                placeholder="/shortcut"
                value={quickReplyForm.shortcut}
                onChange={e => setQuickReplyForm(prev => ({ ...prev, shortcut: e.target.value }))}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
              <input
                type="text"
                required
                placeholder="Title"
                value={quickReplyForm.title}
                onChange={e => setQuickReplyForm(prev => ({ ...prev, title: e.target.value }))}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <textarea
                rows={4}
                required
                placeholder="Content"
                value={quickReplyForm.content}
                onChange={e => setQuickReplyForm(prev => ({ ...prev, content: e.target.value }))}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-xs text-slate-900 dark:text-white"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Details from Settings fill in by themselves: {["store_name", "store_phone", "store_address", "store_hours", "store_map", "bank_name", "bank_branch", "bank_account_name", "bank_account_number"].map((name) => `{{${name}}}`).join(", ")}
              </p>
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={() => setShowQuickReplyModal(false)} variant="outline" className="border-slate-200 dark:border-white/10 text-xs">
                  Cancel
                </Button>
                <Button type="submit" disabled={savingQuickReply} className="bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs">
                  Save
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showKbModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm grid place-items-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-3xl w-full max-w-xl p-6 text-slate-900 dark:text-slate-100 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen size={18} className="text-emerald-600 dark:text-emerald-400" /> Policy Article
              </h3>
              <button onClick={() => setShowKbModal(false)} className="text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-white">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleSaveKbArticle} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Policy Title"
                value={kbForm.title}
                onChange={e => setKbForm(prev => ({ ...prev, title: e.target.value }))}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-white"
              />
              <textarea
                rows={6}
                required
                placeholder="Policy Content..."
                value={kbForm.content}
                onChange={e => setKbForm(prev => ({ ...prev, content: e.target.value }))}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3.5 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={() => setShowKbModal(false)} variant="outline" className="border-slate-200 dark:border-white/10 text-xs">
                  Cancel
                </Button>
                <Button type="submit" disabled={savingKb} className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs">
                  Save Policy
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showFollowUpRuleModal && editingFollowUpRule && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm grid place-items-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-3xl w-full max-w-xl p-6 text-slate-900 dark:text-slate-100 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <UserCheck size={18} className="text-emerald-600 dark:text-emerald-400" /> Configure Follow-Up
              </h3>
              <button onClick={() => setShowFollowUpRuleModal(false)} className="text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-white">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleSaveFollowUpRule} className="space-y-3">
              <textarea
                rows={4}
                required
                value={followUpForm.template_body}
                onChange={e => setFollowUpForm(prev => ({ ...prev, template_body: e.target.value }))}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={() => setShowFollowUpRuleModal(false)} variant="outline" className="border-slate-200 dark:border-white/10 text-xs">
                  Cancel
                </Button>
                <Button type="submit" disabled={savingFollowUpRule} className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs">
                  Save Rule
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
