import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, usePathname } from 'expo-router';
import { getMeeting } from '../../src/features/meetings';
import type { Meeting } from '../../src/types';

export default function MeetingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pathname = usePathname();
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    if (__DEV__) console.log('[meeting/[id]] opened with route:', pathname, 'id:', id);
    getMeeting(id)
      .then(setMeeting)
      .finally(() => setLoading(false));
  }, [id, pathname]);

  if (loading) {
    return (
      <View style={styles.center}>
        <Text>Loading…</Text>
      </View>
    );
  }

  if (!meeting) {
    return (
      <View style={styles.center}>
        <Text style={styles.notFound}>Meeting not found.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{meeting.title}</Text>
      <Text style={styles.meta}>{new Date(meeting.created_at).toLocaleString()}</Text>
      <View style={styles.statusRow}>
        <Text style={styles.statusLabel}>Status: </Text>
        <Text style={[styles.statusValue, statusColor(meeting.status)]}>
          {meeting.status}
        </Text>
      </View>

      {meeting.summary !== null && (
        <Section title="Summary" body={meeting.summary} />
      )}

      {meeting.transcript !== null && (
        <Section title="Transcript" body={meeting.transcript} />
      )}

      {meeting.status === 'processing' && (
        <View style={styles.processing}>
          <Text style={styles.processingText}>
            Transcription in progress… you will receive a notification when ready.
          </Text>
        </View>
      )}

      {meeting.error_message !== null && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{meeting.error_message}</Text>
        </View>
      )}

      {/* ── Dev diagnostics ────────────────────────────────────────────────── */}
      {__DEV__ && (
        <View style={styles.devBox}>
          <Text style={styles.devLabel}>DEV — route info</Text>
          <Text style={styles.devRow}>
            <Text style={styles.devKey}>pathname: </Text>
            <Text style={styles.devValue}>{pathname}</Text>
          </Text>
          <Text style={styles.devRow}>
            <Text style={styles.devKey}>meeting_id: </Text>
            <Text style={styles.devValue}>{id ?? '—'}</Text>
          </Text>
          <Text style={styles.devRow}>
            <Text style={styles.devKey}>status: </Text>
            <Text style={styles.devValue}>{meeting.status}</Text>
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

function statusColor(status: Meeting['status']): { color: string } {
  switch (status) {
    case 'ready':
      return { color: '#059669' };
    case 'error':
      return { color: '#dc2626' };
    case 'processing':
      return { color: '#d97706' };
    default:
      return { color: '#6b7280' };
  }
}

function Section({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.sectionBody}>{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  notFound: {
    color: '#9ca3af',
    fontSize: 15,
  },
  scroll: {
    flex: 1,
    backgroundColor: '#fff',
  },
  content: {
    padding: 24,
    paddingBottom: 48,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 4,
  },
  meta: {
    fontSize: 12,
    color: '#9ca3af',
    marginBottom: 12,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 24,
  },
  statusLabel: {
    fontSize: 14,
    color: '#6b7280',
  },
  statusValue: {
    fontSize: 14,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    color: '#6b7280',
    marginBottom: 8,
  },
  sectionBody: {
    fontSize: 15,
    color: '#374151',
    lineHeight: 22,
  },
  processing: {
    backgroundColor: '#fef3c7',
    borderRadius: 8,
    padding: 16,
    marginBottom: 16,
  },
  processingText: {
    color: '#92400e',
    fontSize: 14,
    lineHeight: 20,
  },
  errorBox: {
    backgroundColor: '#fef2f2',
    borderRadius: 8,
    padding: 16,
    borderWidth: 1,
    borderColor: '#fecaca',
    marginBottom: 16,
  },
  errorText: {
    color: '#b91c1c',
    fontSize: 13,
    lineHeight: 19,
  },
  // Dev-only styles
  devBox: {
    marginTop: 24,
    padding: 12,
    backgroundColor: '#f3f4f6',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  devLabel: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    color: '#6b7280',
    marginBottom: 8,
  },
  devRow: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: 'monospace',
    color: '#374151',
  },
  devKey: {
    fontWeight: '700',
    color: '#6b7280',
  },
  devValue: {
    color: '#111827',
  },
});
