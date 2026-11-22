'use client';

import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseBrowserClient } from '@/core/supabase/client';

interface UseSecondMonitorRealtimeParams {
  enabled: boolean;
  activeTab: 'discover' | 'chat' | 'lobby' | 'profile';
  selectedMatchId: string | null;
  onNewMessage: (matchId: string) => void;
  onLobbiesChanged: () => void;
}

/**
 * Visibility-aware Supabase Realtime subscription for the 2nd Monitor workspace.
 * Protects Free Tier concurrent connection limits (200 max) by ONLY subscribing
 * when `document.visibilityState === 'visible'` and disconnecting immediately
 * when the browser tab is hidden or unmounted.
 */
export function useSecondMonitorRealtime({
  enabled,
  activeTab,
  selectedMatchId,
  onNewMessage,
  onLobbiesChanged,
}: UseSecondMonitorRealtimeParams): { isRealtimeConnected: boolean } {
  const [isVisible, setIsVisible] = useState<boolean>(() =>
    typeof document === 'undefined'
      ? true
      : document.visibilityState === 'visible',
  );
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setIsVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!enabled || !isVisible) {
      setIsRealtimeConnected(false);
      return;
    }

    const client = getSupabaseBrowserClient();
    if (!client) {
      setIsRealtimeConnected(false);
      return;
    }

    let cancelled = false;
    const channels: RealtimeChannel[] = [];

    void client.auth.getUser().then(({ data: { user } }) => {
      if (cancelled || !user) {
        setIsRealtimeConnected(false);
        return;
      }

      // Subscribe to E2EE messages inserts (Chat tab or background unread badge while tab is visible)
      if (activeTab === 'chat' || selectedMatchId) {
        const msgChannel = client
          .channel(`nexus-chat-${user.id}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
            },
            (payload) => {
              const row = payload.new as Record<string, unknown> | undefined;
              const matchId = row?.match_id ? String(row.match_id) : '';
              if (matchId) {
                onNewMessage(matchId);
              }
            },
          )
          .subscribe((status) => {
            if (!cancelled && status === 'SUBSCRIBED') {
              setIsRealtimeConnected(true);
            }
          });
        channels.push(msgChannel);
      }

      // Subscribe to ephemeral "Duo Agora" lobbies when Lobby tab is visible
      if (activeTab === 'lobby') {
        const lobbyChannel = client
          .channel(`nexus-lobbies-${user.id}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'duo_lobbies',
            },
            () => {
              onLobbiesChanged();
            },
          )
          .subscribe((status) => {
            if (!cancelled && status === 'SUBSCRIBED') {
              setIsRealtimeConnected(true);
            }
          });
        channels.push(lobbyChannel);
      }
    });

    return () => {
      cancelled = true;
      setIsRealtimeConnected(false);
      for (const channel of channels) {
        void client.removeChannel(channel);
      }
    };
  }, [enabled, isVisible, activeTab, selectedMatchId, onNewMessage, onLobbiesChanged]);

  return { isRealtimeConnected };
}
