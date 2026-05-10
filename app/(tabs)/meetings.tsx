import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { listMeetings } from '../../src/features/meetings';
import type { Meeting } from '../../src/types';

function statusColor(status: Meeting['status']): string {
  switch (status) {
    case 'ready':
      return '#16a34a';
    case 'processing':
      return '#d97706';
    case 'uploading':
      return '#2563eb';
    case 'error':
      return '#dc2626';
  }
}

function MeetingRow({ meeting, onPress }: { meeting: Meeting; onPress: () => void }) {
  return (
    <Pressable style={styles.row} onPress={onPress}>
      <View style={styles.rowContent}>
        <Text style={styles.rowTitle}>{meeting.title}</Text>
        <Text style={styles.rowDate}>{new Date(meeting.created_at).toLocaleString()}</Text>
      </View>
      <View style={[styles.badge, { backgroundColor: statusColor(meeting.status) }]}>
        <Text style={styles.badgeText}>{meeting.status}</Text>
      </View>
    </Pressable>
  );
}

export default function MeetingsScreen() {
  const router = useRouter();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    listMeetings()
      .then(setMeetings)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <View style={styles.center}>
        <Text>Loading…</Text>
      </View>
    );
  }

  return (
    <FlatList
      style={styles.list}
      data={meetings}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <MeetingRow
          meeting={item}
          onPress={() => router.push(`/meeting/${item.id}`)}
        />
      )}
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.empty}>No meetings yet. Tap Record to start.</Text>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
    backgroundColor: '#fff',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    marginTop: 80,
  },
  empty: {
    color: '#9ca3af',
    fontSize: 15,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5e7eb',
  },
  rowContent: {
    flex: 1,
    marginRight: 12,
  },
  rowTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
    marginBottom: 2,
  },
  rowDate: {
    fontSize: 12,
    color: '#6b7280',
  },
  badge: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  badgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
});
