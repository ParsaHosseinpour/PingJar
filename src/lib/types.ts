export type MonitorStatus = 'unknown' | 'up' | 'degraded' | 'down' | 'paused';
export type AlertChannelType = 'discord' | 'slack' | 'webhook';

export interface StatusPageRecord {
  user_id: string;
  slug: string;
  title: string;
  description: string;
  is_enabled: boolean;
  updated_at: string;
}

export interface MonitorRecord {
  id: string;
  user_id: string;
  name: string;
  url: string;
  expected_status: number;
  expected_keyword: string | null;
  timeout_ms: number;
  is_paused: boolean;
  is_public: boolean;
  show_url_publicly: boolean;
  current_status: MonitorStatus;
  consecutive_failures: number;
  ssl_expires_at: string | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string | null;
  last_checked_at: string | null;
  last_changed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MonitorCheckRecord {
  id: number;
  monitor_id: string;
  checked_at: string;
  is_up: boolean;
  status_code: number | null;
  latency_ms: number | null;
  error: string | null;
  attempts: number;
}

export interface MonitorDailyRollupRecord {
  monitor_id: string;
  day: string;
  total_checks: number;
  up_checks: number;
  latency_sum_ms: number;
  latency_count: number;
  max_latency_ms: number | null;
}

export interface IncidentRecord {
  id: number;
  monitor_id: string;
  opened_at: string;
  resolved_at: string | null;
  initial_status_code: number | null;
  initial_error: string | null;
  last_error: string | null;
  summary: string;
  alert_status: 'none' | 'sent' | 'failed';
}

export interface AlertChannelRecord {
  id: number;
  user_id: string;
  name: string;
  channel_type: AlertChannelType;
  webhook_url: string;
  is_enabled: boolean;
  last_tested_at: string | null;
  last_error: string | null;
  created_at: string;
}
