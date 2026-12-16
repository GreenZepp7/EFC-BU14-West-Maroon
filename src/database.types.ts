export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      beta_members: {
        Row: {
          user_id: string
          email: string | null
          display_name: string
          role: 'parent' | 'coach' | 'player'
          active: boolean
          created_at: string
        }
        Insert: {
          user_id: string
          email?: string | null
          display_name: string
          role: 'parent' | 'coach' | 'player'
          active?: boolean
          created_at?: string
        }
        Update: {
          user_id?: string
          email?: string | null
          display_name?: string
          role?: 'parent' | 'coach' | 'player'
          active?: boolean
          created_at?: string
        }
        Relationships: []
      }
      beta_messages: {
        Row: {
          id: number
          sender_id: string
          body: string
          created_at: string
        }
        Insert: {
          id?: number
          sender_id: string
          body: string
          created_at?: string
        }
        Update: {
          id?: number
          sender_id?: string
          body?: string
          created_at?: string
        }
        Relationships: [{
          foreignKeyName: 'beta_messages_sender_id_fkey'
          columns: ['sender_id']
          isOneToOne: false
          referencedRelation: 'beta_members'
          referencedColumns: ['user_id']
        }]
      }
      beta_message_likes: {
        Row: {
          message_id: number
          user_id: string
          emoji: string
          created_at: string
        }
        Insert: {
          message_id: number
          user_id: string
          emoji?: string
          created_at?: string
        }
        Update: {
          message_id?: number
          user_id?: string
          emoji?: string
          created_at?: string
        }
        Relationships: [{
          foreignKeyName: 'beta_message_likes_message_id_fkey'
          columns: ['message_id']
          isOneToOne: false
          referencedRelation: 'beta_messages'
          referencedColumns: ['id']
        }, {
          foreignKeyName: 'beta_message_likes_user_id_fkey'
          columns: ['user_id']
          isOneToOne: false
          referencedRelation: 'beta_members'
          referencedColumns: ['user_id']
        }]
      }
      beta_push_subscriptions: {
        Row: {
          user_id: string
          endpoint: string
          p256dh: string
          auth: string
          created_at: string
        }
        Insert: {
          user_id: string
          endpoint: string
          p256dh: string
          auth: string
          created_at?: string
        }
        Update: {
          user_id?: string
          endpoint?: string
          p256dh?: string
          auth?: string
          created_at?: string
        }
        Relationships: []
      }
      ai_assistant_users: {
        Row: {
          client_id: string
          first_seen_at: string
          last_seen_at: string
          request_count: number
        }
        Insert: {
          client_id: string
          first_seen_at?: string
          last_seen_at?: string
          request_count?: number
        }
        Update: {
          client_id?: string
          first_seen_at?: string
          last_seen_at?: string
          request_count?: number
        }
        Relationships: []
      }
      dashboard_daily_visitors: {
        Row: {
          visit_date: string
          visitor_id: string
        }
        Insert: {
          visit_date: string
          visitor_id: string
        }
        Update: {
          visit_date?: string
          visitor_id?: string
        }
        Relationships: []
      }
      game_teams: {
        Row: {
          id: string
          name: string
          invite_code: string
          captain_id: string
          created_at: string
        }
        Insert: {
          id?: string
          name: string
          invite_code: string
          captain_id: string
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          invite_code?: string
          captain_id?: string
          created_at?: string
        }
        Relationships: []
      }
      game_team_members: {
        Row: {
          team_id: string
          user_id: string
          slot: number
          joined_at: string
        }
        Insert: {
          team_id: string
          user_id: string
          slot: number
          joined_at?: string
        }
        Update: {
          team_id?: string
          user_id?: string
          slot?: number
          joined_at?: string
        }
        Relationships: []
      }
      game_matches: {
        Row: {
          id: string
          team_a: string
          team_b: string | null
          status: 'open' | 'active' | 'finished'
          turn_index: number
          score_a: number
          score_b: number
          state: Json | null
          last_event: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          team_a: string
          team_b?: string | null
          status: 'open' | 'active' | 'finished'
          turn_index?: number
          score_a?: number
          score_b?: number
          state?: Json | null
          last_event?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          team_a?: string
          team_b?: string | null
          status?: 'open' | 'active' | 'finished'
          turn_index?: number
          score_a?: number
          score_b?: number
          state?: Json | null
          last_event?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      is_beta_member: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_beta_coach: { Args: Record<PropertyKey, never>; Returns: boolean }
      record_ai_assistant_user: { Args: { p_client_id: string }; Returns: undefined }
      record_dashboard_visit: { Args: { p_visitor_id: string }; Returns: undefined }
      get_dashboard_daily_visitors: {
        Args: { p_days: number }
        Returns: { day: string; distinct_users: number }[]
      }
    }
    Enums: {
      beta_role: 'parent' | 'coach' | 'player'
    }
    CompositeTypes: { [_ in never]: never }
  }
}
