import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { MobileCard, MobileField } from "../components/MobileCard.js";
import RefreshButton from "../components/RefreshButton.js";
import ResponsiveFilterPanel from "../components/ResponsiveFilterPanel.js";
import { useToast } from "../components/Toast.js";
import { useIsMobile } from "../components/useIsMobile.js";
import { formatCheckinLogTime } from "./helpers/checkinLogTime.js";
import { tr } from "../i18n.js";

type LogFilter = "all" | "success" | "failed" | "skipped";

type FailureReason = {
  code: string;
  category: string;
  title: string;
  actionHint: string;
  detailHint: string;
};

type CheckinQueueAccount = {
  id: number;
  username?: string | null;
  siteName?: string | null;
};

type CheckinQueueStatus = {
  mode?: "cron" | "interval" | "spread";
  active?: boolean;
  stoppedToday?: boolean;
  running?: boolean;
  waiting?: boolean;
  intervalMinutes?: number;
  nextRunAt?: string | null;
  currentAccount?: CheckinQueueAccount | null;
  lastAccount?: CheckinQueueAccount | null;
  eligibleCount?: number;
  completedCount?: number;
  pendingCount?: number;
  progressPercent?: number;
};

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function formatDateTimeInputValue(value: Date) {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}T${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
}

function getTodayTimeRangeInput(now = new Date()): {
  from: string;
  to: string;
} {
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const end = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    0,
    0,
  );
  return {
    from: formatDateTimeInputValue(start),
    to: formatDateTimeInputValue(end),
  };
}

function parseLocalDateTimeInput(value: string): Date | null {
  const text = value.trim();
  if (!text) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function formatQueueAccount(account?: CheckinQueueAccount | null): string {
  if (!account) return "-";
  const username = String(account.username || "").trim() || `账号 #${account.id}`;
  const siteName = String(account.siteName || "").trim();
  return siteName ? `${username} @ ${siteName}` : username;
}

function clampProgressPercent(value: unknown): number {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.round(percent)));
}

export default function CheckinLog() {
  const [logs, setLogs] = useState<any[]>([]);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ all: 0, success: 0, failed: 0, skipped: 0 });
  const loadSequence = useRef(0);
  const pageSize = 50;
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [queueStatus, setQueueStatus] = useState<CheckinQueueStatus | null>(null);
  const [queueStatusLoading, setQueueStatusLoading] = useState(true);
  const [filter, setFilter] = useState<LogFilter>("all");
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const isMobile = useIsMobile();
  const toast = useToast();

  function getStatus(log: any): "success" | "failed" | "skipped" {
    const raw = (log.checkin_logs?.status || log.status || "failed") as string;
    if (raw === "success" || raw === "skipped") return raw;
    return "failed";
  }

  const initialTimeRange = useMemo(() => getTodayTimeRangeInput(), []);
  const [fromInput, setFromInput] = useState(initialTimeRange.from);
  const [toInput, setToInput] = useState(initialTimeRange.to);

  const fromRaw = useMemo(
    () => parseLocalDateTimeInput(fromInput),
    [fromInput],
  );
  const toRaw = useMemo(() => parseLocalDateTimeInput(toInput), [toInput]);
  const fromMs = fromRaw?.getTime() ?? null;
  const toMs = toRaw?.getTime() ?? null;
  const toExclusiveMs = toMs === null ? null : toMs + 60_000;

  const hasInvalidTimeRange = Boolean(
    fromMs !== null && toMs !== null && fromMs >= toMs,
  );

  const filtered = logs;
  const countBy = (target: Exclude<LogFilter, "all">) => counts[target];

  const clearTimeRange = () => {
    setFromInput("");
    setToInput("");
  };

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    if (hasInvalidTimeRange) {
      setLogs([]);
      setTotal(0);
      setCounts({ all: 0, success: 0, failed: 0, skipped: 0 });
      setLoading(false);
      return;
    }
    setLoading(true);
    const params = new URLSearchParams({ paged: "1", limit: String(pageSize), offset: String(page * pageSize), status: filter });
    if (fromMs !== null) params.set("from", new Date(fromMs).toISOString());
    if (toExclusiveMs !== null) params.set("to", new Date(toExclusiveMs).toISOString());
    try {
      const data = await api.getCheckinLogs(params.toString());
      if (sequence !== loadSequence.current) return;
      setLogs(data.logs);
      setTotal(data.total);
      setCounts(data.counts);
      if (page > 0 && data.total <= page * pageSize) setPage(Math.max(0, Math.ceil(data.total / pageSize) - 1));
    } catch (e: any) {
      if (sequence === loadSequence.current) toast.error(e.message || "加载签到记录失败");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [filter, fromMs, toExclusiveMs, hasInvalidTimeRange, page, toast]);

  const refreshQueueStatus = useCallback(async (showLoading = false) => {
    if (showLoading) setQueueStatusLoading(true);
    try {
      const status = await api.getCheckinStatus();
      setQueueStatus(status || null);
      return status as CheckinQueueStatus | null;
    } catch (e: any) {
      toast.error(e.message || "加载错峰签到状态失败");
      return null;
    } finally {
      if (showLoading) setQueueStatusLoading(false);
    }
  }, [toast]);

  useEffect(() => { setPage(0); }, [filter, fromMs, toExclusiveMs]);
  useEffect(() => {
    void load();
    return () => { loadSequence.current += 1; };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    const refresh = async (showLoading = false) => {
      if (showLoading) setQueueStatusLoading(true);
      try {
        const status = await api.getCheckinStatus();
        if (!cancelled) setQueueStatus(status || null);
      } catch (e: any) {
        if (!cancelled && showLoading) toast.error(e.message || "加载错峰签到状态失败");
      } finally {
        if (!cancelled && showLoading) setQueueStatusLoading(false);
      }
    };

    void refresh(true);
    const timer = window.setInterval(() => {
      void refresh(false);
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [toast]);

  const handleTriggerAll = async () => {
    setTriggering(true);
    try {
      const res = await api.triggerSpreadCheckin();
      if (res?.queued) {
        toast.info(res.message || "已开始错峰签到，请稍后查看签到记录");
      } else {
        toast.success(res?.message || "错峰签到已启动");
      }
      await Promise.all([load(), refreshQueueStatus()]);
    } catch (e: any) {
      toast.error(e.message || "触发签到失败");
    } finally {
      setTriggering(false);
    }
  };

  const handleStopSpread = async () => {
    setStopping(true);
    try {
      const res = await api.stopSpreadCheckin();
      toast.success(res?.message || "已停止错峰签到队列");
      await Promise.all([load(), refreshQueueStatus()]);
    } catch (e: any) {
      toast.error(e.message || "停止错峰签到失败");
    } finally {
      setStopping(false);
    }
  };

  const handleRefresh = async () => {
    await Promise.all([load(), refreshQueueStatus(true)]);
  };

  const statusLabel = (status: "success" | "failed" | "skipped") => {
    if (status === "success") return "成功";
    if (status === "skipped") return "跳过";
    return "失败";
  };

  const statusClass = (status: "success" | "failed" | "skipped") => {
    if (status === "success") return "badge-success";
    if (status === "skipped") return "badge-muted";
    return "badge-error";
  };

  const getFailureReason = (log: any): FailureReason | null => {
    const reason = log.failureReason as FailureReason | undefined;
    if (!reason || !reason.code) return null;
    return reason;
  };

  const timeRangeControls = (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 10,
        alignItems: "center",
      }}
    >
      <label className="proxy-logs-time-field">
        <span>开始</span>
        <input
          type="datetime-local"
          value={fromInput}
          max={toInput || undefined}
          onChange={(e) => setFromInput(e.target.value)}
        />
      </label>
      <label className="proxy-logs-time-field">
        <span>结束</span>
        <input
          type="datetime-local"
          value={toInput}
          min={fromInput || undefined}
          onChange={(e) => setToInput(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="btn btn-ghost proxy-logs-filter-reset"
        onClick={clearTimeRange}
      >
        清空筛选
      </button>
    </div>
  );

  const filterTabs = (
    <div className="pill-tabs">
      {[
        { key: "all" as const, label: "全部", count: counts.all },
        { key: "success" as const, label: "成功", count: countBy("success") },
        { key: "failed" as const, label: "失败", count: countBy("failed") },
        { key: "skipped" as const, label: "跳过", count: countBy("skipped") },
      ].map((tab) => (
        <button
          key={tab.key}
          className={`pill-tab ${filter === tab.key ? "active" : ""}`}
          onClick={() => setFilter(tab.key)}
        >
          {tab.label}{" "}
          <span style={{ fontVariantNumeric: "tabular-nums", opacity: 0.7 }}>
            {tab.count}
          </span>
        </button>
      ))}
    </div>
  );

  const queueActive = queueStatus?.active === true;
  const stoppedToday = queueStatus?.stoppedToday === true;
  const spreadConfigured = queueStatus?.mode === "spread";
  const canStopSpread = !stoppedToday && (spreadConfigured || queueActive);
  const progressPercent = clampProgressPercent(queueStatus?.progressPercent);
  const eligibleCount = Number(queueStatus?.eligibleCount || 0);
  const completedCount = Number(queueStatus?.completedCount || 0);
  const pendingCount = Number(queueStatus?.pendingCount || 0);
  const queueBadgeClass = queueActive
    ? (queueStatus?.running ? "badge-info" : "badge-warning")
    : (spreadConfigured && !stoppedToday ? "badge-success" : "badge-muted");
  const queueBadgeLabel = queueActive
    ? (queueStatus?.running ? "签到中" : "等待中")
    : (stoppedToday ? "今日已停止" : spreadConfigured ? "已启用" : "未运行");
  const queueStatusText = queueStatusLoading && !queueStatus
    ? "正在读取错峰签到状态"
    : stoppedToday ? "今日错峰签到已停止，明天 08:00 恢复"
    : queueStatus?.running && queueStatus.currentAccount
      ? `正在签到：${formatQueueAccount(queueStatus.currentAccount)}`
      : queueStatus?.waiting && queueStatus.nextRunAt
        ? `等待下一次执行：${formatCheckinLogTime(queueStatus.nextRunAt)}`
        : spreadConfigured && eligibleCount > 0 && pendingCount === 0
          ? "今日错峰签到已处理完"
        : queueStatus?.lastAccount && completedCount > 0
          ? `上次完成：${formatQueueAccount(queueStatus.lastAccount)}`
          : spreadConfigured
            ? "已启用每日 08:00 错峰签到"
            : "当前没有运行中的错峰签到队列";

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h2 className="page-title">{tr("签到记录")}</h2>
          <p className="page-subtitle">{tr("执行单账号或批量签到，并查看签到日志")}</p>
        </div>
        <div className="page-header-actions">
          <RefreshButton onRefresh={handleRefresh} refreshing={loading} />
          {canStopSpread ? (
            <button
              type="button"
              onClick={handleStopSpread}
              disabled={stopping || triggering}
              className="btn btn-ghost"
            >
              {stopping ? (
                <>
                  <span className="spinner spinner-sm" />
                  停止中...
                </>
              ) : (
                "停止错峰签到"
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleTriggerAll}
            disabled={triggering || stopping || queueActive || stoppedToday}
            className="btn btn-soft-primary"
          >
            {triggering ? (
              <>
                <span className="spinner spinner-sm" />
                启动中...
              </>
            ) : queueActive ? (
              "错峰签到执行中"
            ) : (
              "开始错峰签到"
            )}
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 12, display: "grid", gap: 12 }}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "grid", gap: 4 }}>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>错峰签到进度</div>
            <div style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>
              {queueStatusText}
            </div>
          </div>
          <span className={`badge ${queueBadgeClass}`}>{queueBadgeLabel}</span>
        </div>
        <div
          aria-label="错峰签到完成进度"
          style={{
            height: 8,
            borderRadius: 999,
            background: "color-mix(in srgb, var(--color-border) 70%, var(--color-bg-card))",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${progressPercent}%`,
              height: "100%",
              borderRadius: 999,
              background: "var(--color-primary)",
              transition: "width 180ms ease",
            }}
          />
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
            gap: 10,
            fontSize: 13,
            color: "var(--color-text-secondary)",
          }}
        >
          <div>总账号：<strong>{eligibleCount}</strong></div>
          <div>已处理：<strong>{completedCount}</strong></div>
          <div>待处理：<strong>{pendingCount}</strong></div>
          <div>间隔：<strong>{queueStatus?.intervalMinutes || "-"} 分钟</strong></div>
        </div>
      </div>

      <ResponsiveFilterPanel
        isMobile={isMobile}
        mobileOpen={showFilters}
        onMobileOpen={() => setShowFilters(true)}
        onMobileClose={() => setShowFilters(false)}
        mobileTitle="筛选签到记录"
        mobileContent={(
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {timeRangeControls}
            {hasInvalidTimeRange && (
              <div className="alert alert-error">
                结束时间必须晚于开始时间
              </div>
            )}
            {filterTabs}
          </div>
        )}
        desktopContent={(
          <div className="toolbar" style={{ marginBottom: "12px" }}>
            <div style={{ minWidth: 280 }}>{filterTabs}</div>
            <div
              style={{
                flex: "0 0 auto",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              {timeRangeControls}
            </div>
            {hasInvalidTimeRange && (
              <div className="alert alert-error" style={{ width: "100%" }}>
                结束时间必须晚于开始时间
              </div>
            )}
          </div>
        )}
      />

      <div
        className="card"
        style={{
          overflowX: "auto",
          borderTopLeftRadius: 0,
          borderTopRightRadius: 0,
        }}
      >
        {loading ? (
          <div
            style={{
              padding: 24,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {[...Array(5)].map((_, i) => (
              <div key={i} style={{ display: "flex", gap: 16 }}>
                <div className="skeleton" style={{ width: 120, height: 16 }} />
                <div className="skeleton" style={{ width: 80, height: 16 }} />
                <div className="skeleton" style={{ width: 120, height: 16 }} />
                <div className="skeleton" style={{ width: 70, height: 16 }} />
                <div className="skeleton" style={{ flex: 1, height: 16 }} />
                <div className="skeleton" style={{ width: 60, height: 16 }} />
              </div>
            ))}
          </div>
        ) : isMobile ? (
          <div className="mobile-card-list">
            {filtered.map((log: any) => {
              const status = getStatus(log);
              const reason = getFailureReason(log);
              const isExpanded =
                expandedLogId === (log.checkin_logs?.id || log.id);
              const logId = log.checkin_logs?.id || log.id;
              return (
                <MobileCard
                  key={logId}
                  title={log.accounts?.username || "未知"}
                  headerActions={
                    <span
                      className={`badge ${statusClass(status)}`}
                      style={{ fontSize: 10 }}
                    >
                      {statusLabel(status)}
                    </span>
                  }
                  footerActions={
                    <button
                      type="button"
                      className="btn btn-link"
                      onClick={() =>
                        setExpandedLogId(isExpanded ? null : logId)
                      }
                    >
                      {isExpanded ? "收起" : "详情"}
                    </button>
                  }
                >
                  <MobileField
                    label="时间"
                    value={formatCheckinLogTime(
                      log.checkin_logs?.createdAt || log.createdAt,
                    )}
                  />
                  <MobileField
                    label="站点"
                    value={
                      log.sites?.url ? (
                        <a
                          href={log.sites.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="badge-link"
                        >
                          <span
                            className="badge badge-muted"
                            style={{ fontSize: 11 }}
                          >
                            {log.sites?.name || "-"}
                          </span>
                        </a>
                      ) : (
                        <span
                          className="badge badge-muted"
                          style={{ fontSize: 11 }}
                        >
                          {log.sites?.name || "-"}
                        </span>
                      )
                    }
                  />
                  <MobileField
                    label="分类"
                    value={
                      reason ? (
                        <span
                          className="badge badge-info"
                          data-tooltip={reason.detailHint}
                        >
                          {reason.title}
                        </span>
                      ) : (
                        <span className="badge badge-muted">-</span>
                      )
                    }
                  />
                  <MobileField
                    label="奖励"
                    value={log.checkin_logs?.reward || "-"}
                  />
                  {isExpanded ? (
                    <div className="mobile-card-extra">
                      <MobileField
                        label="信息"
                        stacked
                        value={log.checkin_logs?.message || log.message}
                      />
                      <MobileField
                        label="建议"
                        stacked
                        value={reason?.actionHint || "-"}
                      />
                    </div>
                  ) : null}
                </MobileCard>
              );
            })}
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>账号</th>
                <th>站点</th>
                <th>状态</th>
                <th>分类</th>
                <th>信息</th>
                <th>建议</th>
                <th>奖励</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((log: any) => {
                const status = getStatus(log);
                const reason = getFailureReason(log);
                return (
                  <tr key={log.checkin_logs?.id || log.id}>
                    <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                      {formatCheckinLogTime(
                        log.checkin_logs?.createdAt || log.createdAt,
                      )}
                    </td>
                    <td
                      style={{
                        fontWeight: 600,
                        color: "var(--color-text-primary)",
                      }}
                    >
                      {log.accounts?.username || "未知"}
                    </td>
                    <td>
                      {log.sites?.url ? (
                        <a
                          href={log.sites.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="badge-link"
                        >
                          <span
                            className="badge badge-muted"
                            style={{ fontSize: 11 }}
                          >
                            {log.sites?.name || "-"}
                          </span>
                        </a>
                      ) : (
                        <span
                          className="badge badge-muted"
                          style={{ fontSize: 11 }}
                        >
                          {log.sites?.name || "-"}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${statusClass(status)}`}>
                        {statusLabel(status)}
                      </span>
                    </td>
                    <td>
                      {reason ? (
                        <span
                          className="badge badge-info"
                          data-tooltip={reason.detailHint}
                        >
                          {reason.title}
                        </span>
                      ) : (
                        <span className="badge badge-muted">-</span>
                      )}
                    </td>
                    <td style={{ maxWidth: 360 }}>
                      <span
                        style={{
                          display: "block",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {log.checkin_logs?.message || log.message}
                      </span>
                    </td>
                    <td style={{ maxWidth: 220 }}>
                      <span
                        style={{
                          display: "block",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          color: "var(--color-text-secondary)",
                          fontSize: 12,
                        }}
                        data-tooltip={reason?.detailHint || ""}
                      >
                        {reason?.actionHint || "-"}
                      </span>
                    </td>
                    <td>{log.checkin_logs?.reward || "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: 16 }}>
          <span>共 {total} 条，第 {page + 1} / {Math.max(1, Math.ceil(total / pageSize))} 页</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary" disabled={loading || page === 0} onClick={() => setPage((value) => value - 1)}>上一页</button>
            <button className="btn btn-secondary" disabled={loading || (page + 1) * pageSize >= total} onClick={() => setPage((value) => value + 1)}>下一页</button>
          </div>
        </div>

        {!loading && filtered.length === 0 && (
          <div className="empty-state">
            <svg
              className="empty-state-icon"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1}
                d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <div className="empty-state-title">暂无签到记录</div>
            <div className="empty-state-desc">点击“开始错峰签到”开始执行</div>
          </div>
        )}
      </div>
    </div>
  );
}
