export type LeadStatus =
  | 'PENDING'
  | 'QUALIFIED'
  | 'SCHEDULED'
  | 'SENT'
  | 'EXPIRED'
  | 'ERROR';

export type InteractionType = 'like' | 'comment' | 'story_view' | 'mention';

export interface Lead {
  id: string;
  instagram_pk: number;
  username: string;
  full_name: string | null;
  bio_text: string | null;
  profile_pic_url: string | null;
  followed_at: string;
  interaction_detected_at: string | null;
  scheduled_to_send_at: string | null;
  sent_at: string | null;
  status: LeadStatus;
  interaction_type: InteractionType | null;
  interaction_media_id: string | null;
  detected_city: string | null;
  generated_message: string | null;
  error_message: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export interface LeadInsert {
  instagram_pk: number;
  username: string;
  full_name?: string | null;
  bio_text?: string | null;
  profile_pic_url?: string | null;
  status?: LeadStatus;
}

export interface LeadUpdate {
  status?: LeadStatus;
  interaction_detected_at?: string;
  interaction_type?: InteractionType;
  interaction_media_id?: string;
  scheduled_to_send_at?: string;
  sent_at?: string;
  detected_city?: string | null;
  generated_message?: string | null;
  error_message?: string | null;
  retry_count?: number;
}

export interface ActivityLog {
  id: string;
  action: string;
  lead_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface DailyMetrics {
  id: string;
  date: string;
  new_followers: number;
  interactions_detected: number;
  dms_sent: number;
  dms_failed: number;
  created_at: string;
}

export interface Database {
  public: {
    Tables: {
      leads: {
        Row: Lead;
        Insert: LeadInsert;
        Update: LeadUpdate;
      };
      activity_logs: {
        Row: ActivityLog;
        Insert: Omit<ActivityLog, 'id' | 'created_at'>;
        Update: Partial<Omit<ActivityLog, 'id' | 'created_at'>>;
      };
      daily_metrics: {
        Row: DailyMetrics;
        Insert: Omit<DailyMetrics, 'id' | 'created_at'>;
        Update: Partial<Omit<DailyMetrics, 'id' | 'created_at'>>;
      };
    };
  };
}
